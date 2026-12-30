#!/usr/bin/env python3
"""
Prueba de humo de la app de escritorio de Pliego (Electron, windows/).

Arranca Electron con --remote-debugging-port (bajo xvfb-run en Linux si no hay
DISPLAY), se conecta con Playwright por CDP y comprueba la app real servida
desde app://pliego/:
  * la ventana carga la app y no hay errores de consola;
  * window.PliegoDesktop existe y el contexto es seguro (app:// es estándar y
    seguro: IndexedDB, crypto.subtle, workers);
  * no hay service worker registrado;
  * la biblioteca aparece vacía y se importan EPUB, PDF, TXT, MD, FB2, CBZ, CBR,
    DOCX y RTF con el diálogo «Añadir libros»;
  * se abren el lector EPUB, el lector PDF y el lector de cómic;
  * Ajustes › Información identifica la app de Windows;
  * al cerrar y volver a abrir con la misma carpeta de datos, los libros siguen.

Uso:
    npm run build:desktop            # compila dist/ con base '/' (modo desktop)
    (cd windows && npm ci)           # instala Electron
    python3 tests/e2e/desktop.py
Variables opcionales:
    FOLIO_CAPTURAS        carpeta de capturas (por defecto <proyecto>/capturas)
    FOLIO_DESKTOP_USER_DATA  carpeta de datos de usuario (por defecto temporal)
"""
from __future__ import annotations

import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import Page, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
WINDOWS = ROOT / "windows"
FIX = ROOT / "tests" / "fixtures"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)
LOG = Path(tempfile.gettempdir()) / "pliego-desktop-smoke.log"

passed: list[str] = []
failures: list[str] = []


def check(condition: bool, message: str) -> None:
    if condition:
        passed.append(message)
        print(f"  ok  {message}")
    else:
        failures.append(message)
        print(f"  FALLO  {message}")


def electron_binary() -> Path:
    name = "electron.exe" if sys.platform == "win32" else "electron"
    binary = WINDOWS / "node_modules" / "electron" / "dist" / name
    if not binary.exists():
        raise SystemExit(f"No se encontró Electron en {binary}. Ejecuta «npm ci» en windows/.")
    return binary


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


class DesktopApp:
    def __init__(self, user_data: Path) -> None:
        self.user_data = user_data
        self.port = free_port()
        self.proc: subprocess.Popen[bytes] | None = None

    def start(self) -> None:
        binary = electron_binary()
        args = [str(binary), ".", f"--remote-debugging-port={self.port}", "--no-sandbox"]
        env = {**os.environ, "PLIEGO_USER_DATA": str(self.user_data), "ELECTRON_ENABLE_LOGGING": "1"}
        command = args
        if sys.platform.startswith("linux") and not os.environ.get("DISPLAY"):
            command = [
                "xvfb-run",
                "-a",
                "-s",
                "-screen 0 1440x900x24",
                *args,
            ]
        log = open(LOG, "ab")
        self.proc = subprocess.Popen(
            command,
            cwd=str(WINDOWS),
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        self._wait_for_page()

    def _wait_for_page(self, timeout: float = 45.0) -> str:
        deadline = time.time() + timeout
        url = f"http://127.0.0.1:{self.port}/json/list"
        while time.time() < deadline:
            if self.proc and self.proc.poll() is not None:
                raise RuntimeError(f"Electron se cerró antes de tiempo (código {self.proc.returncode}). Ver {LOG}")
            try:
                with urllib.request.urlopen(url, timeout=1.5) as response:
                    targets = json.loads(response.read().decode("utf-8"))
                for target in targets:
                    if target.get("type") == "page" and target.get("url", "").startswith("app://pliego"):
                        return target["webSocketDebuggerUrl"]
            except Exception:
                pass
            time.sleep(0.4)
        raise RuntimeError(f"Electron no abrió la página app://pliego en {timeout:.0f} s. Ver {LOG}")

    def stop(self) -> None:
        if not self.proc:
            return
        try:
            if self.proc.poll() is None:
                os.killpg(os.getpgid(self.proc.pid), signal.SIGTERM)
                try:
                    self.proc.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    os.killpg(os.getpgid(self.proc.pid), signal.SIGKILL)
                    self.proc.wait(timeout=5)
        except ProcessLookupError:
            pass
        finally:
            self.proc = None
            time.sleep(0.6)


def settle(page: Page, ms: int = 350) -> None:
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=7000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str) -> None:
    settle(page)
    path = OUT / name
    page.screenshot(path=str(path), full_page=False)
    print(f"  captura  {path}")


def watch_errors(page: Page, bucket: list[str]) -> None:
    page.on("pageerror", lambda error: bucket.append(f"pageerror: {error}"))
    page.on(
        "console",
        lambda msg: bucket.append(f"console.error: {msg.text}") if msg.type == "error" else None,
    )


def import_files(page: Page, files: list[str]) -> str:
    buttons = page.locator(".app-header").get_by_role("button", name="Añadir libros")
    for index in range(buttons.count()):
        candidate = buttons.nth(index)
        if candidate.is_visible():
            candidate.click()
            break
    page.wait_for_selector("[role=dialog]", timeout=8000)
    page.wait_for_timeout(250)
    page.locator("[role=dialog] input[type=file]").set_input_files([str(FIX / name) for name in files])
    page.wait_for_selector(".import-queue__summary", timeout=60000)
    page.wait_for_timeout(300)
    return page.locator(".import-queue__summary").inner_text().strip()


def close_dialog(page: Page) -> None:
    page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=6000)
    settle(page)


def open_book(page: Page, title: str) -> None:
    cards = page.locator(".shelf-section--all .book-card")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=15000)
    for index in range(cards.count()):
        card = cards.nth(index)
        if card.locator(".book-card__title").inner_text().strip() == title:
            card.locator(".book-card__link").click()
            break
    else:
        raise AssertionError(f"No se encontró el libro «{title}» en la biblioteca")
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(300)


def click_read(page: Page) -> None:
    page.locator(".detail").get_by_role("button", name="Leer", exact=True).click()


def back_to_library(page: Page) -> None:
    page.evaluate("() => { window.location.hash = '#/'; }")
    page.wait_for_selector(".app-header", timeout=15000)
    page.wait_for_selector(".shelf-section--all .book-card", timeout=15000)
    settle(page)


def run_session(page: Page, errors: list[str], first: bool, user_data: Path) -> None:
    page.wait_for_selector(".library-empty, .book-card", timeout=30000)
    page.wait_for_timeout(500)

    if first:
        print("\n== Arranque y puente de escritorio ==")
        bridge = page.evaluate(
            """() => {
                const b = window.PliegoDesktop;
                return b ? {
                    platform: b.platform,
                    saveFile: typeof b.saveFile,
                    openExternal: typeof b.openExternal,
                    setTheme: typeof b.setTheme,
                    version: typeof b.version,
                    onImportFiles: typeof b.onImportFiles,
                    oauthWindow: typeof b.oauthWindow,
                } : null;
            }"""
        )
        check(isinstance(bridge, dict), "window.PliegoDesktop está disponible")
        if isinstance(bridge, dict):
            for key in ("saveFile", "openExternal", "setTheme", "version", "onImportFiles", "oauthWindow"):
                check(bridge.get(key) == "function", f"PliegoDesktop.{key} es una función")
        oauth_guard = page.evaluate(
            """async () => {
                const b = window.PliegoDesktop;
                if (!b || typeof b.oauthWindow !== 'function') return null;
                const host = await b.oauthWindow({
                    url: 'https://evil.example.test/oauth',
                    redirectPrefix: 'https://alefthau.github.io/Oraculo/',
                    title: 'Prueba',
                });
                const retorno = await b.oauthWindow({
                    url: 'https://accounts.google.com/o/oauth2/v2/auth',
                    redirectPrefix: 'https://evil.example.test/',
                    title: 'Prueba',
                });
                return { host, retorno };
            }"""
        )
        check(isinstance(oauth_guard, dict) and "no está permitido" in (oauth_guard.get("host") or {}).get("error", ""),
              "La ventana OAuth rechaza un dominio de inicio de sesión que no es Google ni Box")
        check(isinstance(oauth_guard, dict) and "no está permitida" in (oauth_guard.get("retorno") or {}).get("error", ""),
              "La ventana OAuth rechaza una dirección de retorno que no es de Pliego")
        check(page.evaluate("() => window.isSecureContext === true"), "app://pliego/ es un contexto seguro")
        check("Electron" in page.evaluate("() => navigator.userAgent"), "El user agent identifica Electron")
        check(page.evaluate("() => typeof indexedDB !== 'undefined' && typeof crypto.subtle === 'object'"), "IndexedDB y crypto.subtle disponibles")
        sw_count = page.evaluate(
            """async () => {
                try {
                    return (await navigator.serviceWorker.getRegistrations()).length;
                } catch (error) {
                    return 0;
                }
            }"""
        )
        check(sw_count == 0, "No hay service worker registrado en escritorio")
        check(page.title().startswith("Pliego"), f"Título de la página: «{page.title()}»")
        check(page.locator(".library-empty").count() == 1, "La biblioteca aparece vacía al empezar")
        shot(page, "200-escritorio-biblioteca-vacia.png")

        print("\n== Importar todos los formatos ==")
        summary = import_files(
            page,
            [
                "cuaderno-de-faros.epub",
                "manual-de-taller.pdf",
                "el-faro-de-hierro.cbz",
                "el-faro-de-hierro.cbr",
                "cartas-del-faro.txt",
                "guia-de-lectura.md",
                "cuentos-de-la-ria.fb2",
                "manual-de-riego.docx",
                "carta-de-navegacion.rtf",
            ],
        )
        check("9 libros añadidos" in summary, f"Resumen de importación: «{summary}»")
        shot(page, "201-escritorio-importar-formatos.png")
        close_dialog(page)
        count = page.locator(".shelf-section--all .book-card").count()
        check(count == 9, f"La biblioteca muestra los 9 libros importados (hay {count})")
        shot(page, "202-escritorio-biblioteca.png")

        print("\n== Lector EPUB ==")
        open_book(page, "Cuaderno de faros")
        click_read(page)
        page.wait_for_selector(".reader .reader-top", timeout=30000)
        page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=30000)
        page.wait_for_timeout(900)
        epub_text = ""
        for frame in page.frames:
            try:
                candidate = frame.locator("body").inner_text(timeout=1500)
            except Exception:
                continue
            if "Cuaderno de faros" in candidate or "La costa amaneció" in candidate:
                epub_text = candidate
                break
        check("Cuaderno de faros" in epub_text, "El EPUB muestra su contenido real")
        shot(page, "203-escritorio-lector-epub.png")
        back_to_library(page)

        print("\n== Lector PDF ==")
        open_book(page, "Manual de taller")
        click_read(page)
        page.wait_for_selector(".reader.pdf-reader", timeout=30000)
        page.wait_for_function(
            "() => Array.from(document.querySelectorAll('.pdf-page canvas')).some((c) => c.width > 0 && c.height > 0)",
            timeout=30000,
        )
        page.wait_for_timeout(600)
        check(page.locator(".pdf-page canvas").count() >= 1, "El lector PDF dibuja la página en un lienzo")
        shot(page, "204-escritorio-lector-pdf.png")
        back_to_library(page)

        print("\n== Lector de cómic ==")
        open_book(page, "El faro de hierro")
        click_read(page)
        page.wait_for_selector(".reader.comic-reader", timeout=30000)
        page.wait_for_function(
            "() => Array.from(document.querySelectorAll('figure.comic-page img.comic-page__img')).some((img) => img.complete && img.naturalWidth > 0)",
            timeout=30000,
        )
        page.wait_for_timeout(600)
        check(page.locator(".reader.comic-reader").count() == 1, "El lector de cómic abre el CBZ")
        shot(page, "205-escritorio-lector-comic.png")
        back_to_library(page)

        print("\n== Ajustes › Información ==")
        page.evaluate("() => { window.location.hash = '#/settings/informacion'; }")
        page.wait_for_selector(".settings-page, .settings-layout", timeout=10000)
        page.wait_for_timeout(500)
        info_text = page.locator("main").inner_text()
        check("App de Windows · GitHub Releases" in info_text, "Información muestra la publicación de Windows")
        check("Integrado en la app: funciona sin conexión" in info_text, "Información indica el modo sin conexión integrado")
        check("Estás usando la app de Windows de Pliego." in info_text, "Información identifica la app de Windows")
        check("Electron" in info_text, "Los créditos mencionan Electron")
        check("Versión\n0.17.0" in info_text or "0.17.0" in info_text, "Información muestra la versión 0.17.0")
        shot(page, "206-escritorio-ajustes-informacion.png")
    else:
        print("\n== Persistencia tras reiniciar ==")
        count = page.locator(".shelf-section--all .book-card").count()
        check(count == 9, f"Tras cerrar y volver a abrir siguen los 9 libros (hay {count})")
        titles = page.locator(".book-card__title").all_inner_texts()
        check("Cuaderno de faros" in titles, "El EPUB importado sigue en la biblioteca")
        check("Manual de taller" in titles, "El PDF importado sigue en la biblioteca")

    check(not errors, f"Sin errores de consola ({len(errors)})")
    for error in errors[:10]:
        print(f"    · {error}")


def main() -> int:
    print("Pliego · prueba de humo de la app de escritorio (Electron)")
    if LOG.exists():
        LOG.unlink()
    if os.environ.get("FOLIO_DESKTOP_USER_DATA"):
        user_data = Path(os.environ["FOLIO_DESKTOP_USER_DATA"]).resolve()
        user_data.mkdir(parents=True, exist_ok=True)
        cleanup = False
    else:
        user_data = Path(tempfile.mkdtemp(prefix="pliego-desktop-"))
        cleanup = True
    try:
        with sync_playwright() as playwright:
            app = DesktopApp(user_data)
            app.start()
            try:
                browser = playwright.chromium.connect_over_cdp(f"http://127.0.0.1:{app.port}")
                context = browser.contexts[0]
                page = context.pages[0]
                errors: list[str] = []
                watch_errors(page, errors)
                run_session(page, errors, True, user_data)
            finally:
                app.stop()
            time.sleep(1.0)
            app = DesktopApp(user_data)
            app.start()
            try:
                browser = playwright.chromium.connect_over_cdp(f"http://127.0.0.1:{app.port}")
                context = browser.contexts[0]
                page = context.pages[0]
                errors = []
                watch_errors(page, errors)
                run_session(page, errors, False, user_data)
            finally:
                app.stop()
    finally:
        if cleanup:
            shutil.rmtree(user_data, ignore_errors=True)
    print(f"\nResultado: {len(passed)} comprobaciones correctas, {len(failures)} fallos")
    if failures:
        for failure in failures:
            print(f"  FALLO  {failure}")
        print(f"Registro de Electron: {LOG}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
