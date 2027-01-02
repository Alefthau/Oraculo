#!/usr/bin/env python3
"""
Prueba E2E de «Añadir una carpeta» en el APK de Android (Pliego 0.18.1): la
corrección del fallo por el que, tras elegir una carpeta y sus subcarpetas, el
diálogo se cerraba sin añadir nada.

Se recorre la compilación de producción servida bajo /Oraculo/ con Chromium y
se simula el puente del APK con la misma forma que tiene de verdad tras la
corrección:

  * `PliegoAndroid.pickFolder()` abre el selector del sistema y MainActivity
    recorre el árbol en segundo plano; avisa del avance llamando a
    `window.__pliegoFolderProgress(json)` y entrega al final un JSON pequeño
    `{name, token, writable, total, books, folders}` en
    `window.__pliegoFolderResult(json)`.
  * `PliegoAndroid.listFolderPage(token, offset, count)` devuelve la lista de
    archivos por páginas (80 por página), de modo que una carpeta con cientos
    o miles de archivos no desborda el puente.
  * La URL local `/__pliego_folder/<token>/<índice>` sirve los bytes de cada
    archivo (aquí se intercepta fetch y se sirven los EPUB, TXT y PDF reales).

Comprueba: la barra de progreso con el contador en vivo («N carpetas · M
archivos revisados · K libros encontrados»), la paginación de la lista, la
fase de preparación de archivos, «Importando X de Y · nombre», el resumen con
los libros encontrados y añadidos, el caso de error del puente y el de una
carpeta sin libros con formatos admitidos, además del móvil 390x844.

Genera las capturas 375–379 en `capturas/`.
Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/folder_import.py
Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import base64
import json
import os
import sys
from pathlib import Path
from typing import Any

from playwright.sync_api import Browser, Page, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / "tests" / "fixtures"
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}
FOLDER_NAME = "Mi biblioteca"
TOTAL_ENTRIES = 245
FOLDERS = 9

passed: list[str] = []
failures: list[str] = []


def check(condition: bool, message: str) -> None:
    if condition:
        passed.append(message)
        print(f"  ok  {message}")
    else:
        failures.append(message)
        print(f"  FALLO  {message}")


# ------------------------------------------------------------------ helpers ---
def settle(page: Page, ms: int = 300) -> None:
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=8000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str) -> Path:
    page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
    page.wait_for_timeout(350)
    path = OUT / name
    page.screenshot(path=str(path), full_page=False)
    print(f"  captura  {path}")
    return path


def watch_errors(page: Page, bucket: list[str]) -> None:
    page.on("pageerror", lambda error: bucket.append(f"pageerror: {error}"))
    page.on(
        "console",
        lambda msg: bucket.append(f"console.error: {msg.text}") if msg.type == "error" else None,
    )


def clear_all_local_data(page: Page) -> None:
    page.evaluate(
        """async () => {
            try { localStorage.clear(); sessionStorage.clear(); } catch (e) {}
            const databases = (await indexedDB.databases?.()) || [{ name: 'folio' }];
            await Promise.all(
                databases
                    .filter((d) => d && d.name)
                    .map(
                        (d) =>
                            new Promise((resolve) => {
                                const request = indexedDB.deleteDatabase(d.name);
                                request.onsuccess = () => resolve(true);
                                request.onerror = () => resolve(true);
                                request.onblocked = () => resolve(true);
                            }),
                    ),
            );
        }"""
    )


def text_of(page: Page, selector: str) -> str:
    locator = page.locator(selector)
    if locator.count() == 0:
        return ""
    return " ".join((locator.first.inner_text() or "").split())


def overflow_x(page: Page) -> float:
    return page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")


# ------------------------------------------------------------- puente simulado ---
BRIDGE_SCRIPT = """
(() => {
  const seed = __SEED__;
  const fillerCount = __FILLER__;
  const decode = (b64) => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  };
  const bytes = {};
  const books = [];
  for (const item of seed) {
    bytes[item.index] = decode(item.b64);
    books.push({ path: item.path, name: item.name, url: '/__pliego_folder/tok/' + item.index, size: item.size, mime: item.mime });
  }
  const filler = [];
  for (let i = 0; i < fillerCount; i += 1) {
    const n = String(i + 1).padStart(4, '0');
    filler.push({
      path: 'fotos/album-' + ((i % 5) + 1) + '/foto-' + n + '.jpg',
      name: 'foto-' + n + '.jpg',
      url: '/__pliego_folder/tok/' + (seed.length + i),
      size: 2048,
      mime: 'image/jpeg',
    });
  }
  const state = { scenario: 'big', picks: 0, pages: [], progress: [] };
  window.__folderSim = state;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const match = /__pliego_folder\\/tok\\/(\\d+)/.exec(url);
    if (match) {
      const data = bytes[Number(match[1])];
      if (!data) return new Response('', { status: 404 });
      return new Response(data, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
    }
    return realFetch(input, init);
  };
  const pageFor = (offset, count) => {
    if (state.scenario === 'empty') {
      const only = filler.slice(0, 5);
      return { ok: true, total: only.length, offset, entries: only.slice(offset, offset + count) };
    }
    const all = books.concat(filler);
    return { ok: true, total: all.length, offset, entries: all.slice(offset, offset + count) };
  };
  const progress = (payload) => {
    state.progress.push(payload);
    if (window.__pliegoFolderProgress) window.__pliegoFolderProgress(JSON.stringify(payload));
  };
  window.PliegoAndroid = {
    version: () => '0.18.1',
    setTheme: () => {},
    saveFile: () => JSON.stringify({ ok: true, name: 'archivo' }),
    openExternal: () => true,
    setKeepScreenOn: () => {},
    updateWidgets: () => true,
    pinWidget: () => true,
    pickFolder() {
      state.picks += 1;
      const scenario = state.scenario;
      setTimeout(() => {
        if (scenario === 'error') {
          if (window.__pliegoFolderResult) {
            window.__pliegoFolderResult(JSON.stringify({ error: 'No se pudo leer la carpeta elegida. Inténtalo de nuevo.' }));
          }
          return;
        }
        if (scenario === 'empty') {
          progress({ folders: 2, files: 5, books: 0, path: 'fotos/album-1/foto-0001.jpg', done: false });
          setTimeout(() => {
            progress({ folders: 2, files: 5, books: 0, done: true });
            setTimeout(() => {
              if (window.__pliegoFolderResult) {
                window.__pliegoFolderResult(JSON.stringify({ name: 'Solo fotos', token: 'tok', writable: true, total: 5, books: 0, folders: 2 }));
              }
            }, 40);
          }, 700);
          return;
        }
        progress({ folders: 3, files: 210, books: 2, path: 'sub/el-nombre-del-viento.epub', done: false });
        setTimeout(() => {
          progress({ folders: 7, files: 235, books: 3, path: 'sub/mas/notas-de-taller.txt', done: false });
        }, 750);
        setTimeout(() => {
          progress({ folders: __FOLDERS__, files: __TOTAL__, books: __BOOKS__, done: true });
          setTimeout(() => {
            if (window.__pliegoFolderResult) {
              window.__pliegoFolderResult(
                JSON.stringify({ name: __NAME__, token: 'tok', writable: true, total: __TOTAL__, books: __BOOKS__, folders: __FOLDERS__ }),
              );
            }
          }, 40);
        }, 1650);
      }, 120);
      return true;
    },
    listFolderPage(token, offset, count) {
      state.pages.push({ token, offset, count });
      return JSON.stringify(pageFor(offset, count));
    },
  };
  // Registra cada texto que muestra el bloque de progreso para poder afirmar
  // que la fase «Importando X de Y» llegó a pintarse aunque dure poco.
  const log = [];
  window.__folderUiLog = log;
  const record = () => {
    const el = document.querySelector('[data-testid=folder-progress]');
    if (!el) return;
    const phase = el.getAttribute('data-phase');
    const text = (el.innerText || '').replace(/\\s+/g, ' ').trim();
    const last = log[log.length - 1];
    if (!last || last.phase !== phase || last.text !== text) log.push({ phase, text });
  };
  new MutationObserver(record).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-phase'] });
})();
"""


def bridge_script() -> str:
    books = [
        {"index": 0, "path": "cuaderno-de-faros.epub", "name": "cuaderno-de-faros.epub", "mime": "application/epub+zip", "fixture": "cuaderno-de-faros.epub"},
        {"index": 1, "path": "sub/el-nombre-del-viento.epub", "name": "el-nombre-del-viento.epub", "mime": "application/epub+zip", "fixture": "el-nombre-del-viento.epub"},
        {"index": 2, "path": "sub/mas/notas-de-taller.txt", "name": "notas-de-taller.txt", "mime": "text/plain", "fixture": "notas-de-taller.txt"},
        {"index": 3, "path": "sub/mas/danado.pdf", "name": "danado.pdf", "mime": "application/pdf", "fixture": "danado.pdf"},
    ]
    seed: list[dict[str, Any]] = []
    for book in books:
        data = (FIX / book["fixture"]).read_bytes()
        seed.append(
            {
                "index": book["index"],
                "path": book["path"],
                "name": book["name"],
                "mime": book["mime"],
                "size": len(data),
                "b64": base64.b64encode(data).decode("ascii"),
            }
        )
    script = BRIDGE_SCRIPT.replace("__SEED__", json.dumps(seed))
    script = script.replace("__FILLER__", str(TOTAL_ENTRIES - len(seed)))
    script = script.replace("__TOTAL__", str(TOTAL_ENTRIES))
    script = script.replace("__FOLDERS__", str(FOLDERS))
    script = script.replace("__BOOKS__", str(len(seed)))
    script = script.replace("__NAME__", json.dumps(FOLDER_NAME))
    return script


def open_add_books(page: Page) -> None:
    buttons = page.locator(".app-header").get_by_role("button", name="Añadir libros")
    for index in range(buttons.count()):
        candidate = buttons.nth(index)
        if candidate.is_visible():
            candidate.click()
            break
    page.wait_for_selector("[role=dialog]", timeout=5000)
    page.wait_for_timeout(250)


def pick_folder_in_dialog(page: Page) -> None:
    button = page.locator("[role=dialog]").get_by_role("button", name="Añadir una carpeta")
    button.click()


# ------------------------------------------------------------------ escritorio ---
def test_desktop(browser: Browser) -> None:
    print("\n== Android simulado (APK) 1440x900 · Añadir una carpeta ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    context.add_init_script(bridge_script())
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)

    open_add_books(page)
    check("Añadir una carpeta" in text_of(page, "[role=dialog]"), "El diálogo «Añadir libros» ofrece «Añadir una carpeta»")
    pick_folder_in_dialog(page)

    # 1. Recorrido en segundo plano: barra indeterminada y contador en vivo.
    page.wait_for_selector("[data-testid=folder-progress][data-phase=scanning]", timeout=5000)
    page.wait_for_function(
        "() => (document.querySelector('[data-testid=folder-scan-counts]')?.textContent || '').includes('210 archivos revisados')",
        timeout=6000,
    )
    scan = text_of(page, "[data-testid=folder-progress]")
    check("Buscando libros en la carpeta y subcarpetas…" in scan, f"La fase de recorrido explica que busca en la carpeta y subcarpetas ({scan[:70]})")
    check("3 carpetas · 210 archivos revisados · 2 libros encontrados" in scan, f"El contador avanza en vivo: carpetas, archivos revisados y libros encontrados ({scan})")
    check("sub/el-nombre-del-viento.epub" in scan, "El progreso muestra la ruta del archivo que está revisando")
    check(page.locator(".folder-import__bar.is-indeterminate").count() == 1, "Durante el recorrido se ve la barra de progreso animada")
    shot(page, "375-carpeta-progreso.png")
    page.wait_for_function(
        "() => (document.querySelector('[data-testid=folder-scan-counts]')?.textContent || '').includes('7 carpetas')",
        timeout=6000,
    )
    check("7 carpetas · 235 archivos revisados · 3 libros encontrados" in text_of(page, "[data-testid=folder-progress]"), "El contador sigue creciendo mientras recorre las subcarpetas")

    # 2. Lista paginada y descarga: barra determinada «Preparando archivos…».
    page.wait_for_selector("[data-testid=folder-summary]", timeout=30000)
    page.wait_for_timeout(300)
    sim = page.evaluate("() => ({ pages: window.__folderSim.pages, progress: window.__folderSim.progress.length })")
    offsets = [item["offset"] for item in sim["pages"]]
    check(offsets == [0, 80, 160, 240], f"La lista de 245 archivos se pide por páginas de 80 ({offsets})")
    check(all(item["count"] == 80 and item["token"] == "tok" for item in sim["pages"]), "Cada página pide 80 entradas con el token de la carpeta")
    log = page.evaluate("() => window.__folderUiLog")
    fetching = [entry for entry in log if entry["phase"] == "fetching"]
    check(len(fetching) > 0 and "Preparando archivos de la carpeta…" in fetching[0]["text"], f"La descarga de archivos tiene su propia fase con barra ({fetching[0]['text'] if fetching else 'sin fase'})")
    importing = [entry["text"] for entry in log if entry["phase"] == "importing"]
    check(any(text.startswith("Importando 1 de 4 ·") for text in importing), f"La fase de importación dice «Importando 1 de 4 · nombre» ({importing[:1]})")
    check(any("Importando 4 de 4 ·" in text for text in importing), "La fase de importación avanza hasta el último libro")
    check(any("4 libros encontrados" in text for text in importing), f"La fase de importación recuerda cuántos libros encontró ({importing[:1]})")
    check(any("1 con error" in text for text in importing), "La fase de importación cuenta los errores al momento")

    # 3. Resumen: libros encontrados y añadidos.
    summary = text_of(page, "[data-testid=folder-summary]")
    check("Mi biblioteca" in summary, f"El resumen identifica la carpeta elegida ({summary[:80]})")
    check("245 archivos encontrados" in summary, f"El resumen dice cuántos archivos había en total ({summary[:140]})")
    check("9 carpetas (incluidas subcarpetas)" in summary, "El resumen indica cuántas carpetas y subcarpetas se recorrieron")
    books_found = text_of(page, "[data-testid=folder-books-found]")
    check("4 libros encontrados en la carpeta y subcarpetas; 3 añadidos." in books_found, f"El resumen dice cuántos libros había y cuántos se añadieron ({books_found})")
    stats = page.evaluate(
        """() => Object.fromEntries(Array.from(document.querySelectorAll('[data-testid=folder-summary] .folder-import__stat')).map((el) => [el.getAttribute('data-kind'), Number(el.querySelector('.folder-import__stat-count').textContent)]))"""
    )
    check(stats == {"imported": 3, "duplicates": 0, "unsupported": 241, "errors": 1}, f"El resumen separa añadidos, duplicados, no admitidos y errores ({stats})")
    shot(page, "376-carpeta-resumen.png")

    # 4. Los libros quedan de verdad en la biblioteca.
    page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)
    titles = page.evaluate(
        """() => Array.from(document.querySelectorAll('.shelf-section--all .book-card .book-card__title')).map((el) => el.textContent.trim())"""
    )
    check("Cuaderno de faros" in titles, f"El libro de la raíz de la carpeta se añadió a la biblioteca ({titles})")
    check("El nombre del viento" in titles, f"El libro de una subcarpeta se añadió a la biblioteca ({titles})")
    check("Notas de taller" in titles, f"El TXT de una subcarpeta más profunda se añadió a la biblioteca ({titles})")
    check(len(titles) == 3, f"Quedan exactamente los tres libros válidos ({titles})")

    # 5. Error del puente: se muestra el motivo y no se cierra el diálogo.
    open_add_books(page)
    page.evaluate("() => { window.__folderSim.scenario = 'error'; }")
    pick_folder_in_dialog(page)
    page.wait_for_selector("[data-testid=folder-error]", timeout=8000)
    page.wait_for_timeout(250)
    error_text = text_of(page, "[data-testid=folder-error]")
    check("No se pudo leer la carpeta elegida. Inténtalo de nuevo." in error_text, f"Si el puente devuelve un error, se explica en el diálogo ({error_text})")
    check(page.locator("[role=dialog]").count() == 1, "El diálogo sigue abierto tras el error para volver a intentarlo")
    check(page.locator("[data-testid=folder-summary]").count() == 0, "Un error no pinta un resumen falso")
    shot(page, "377-carpeta-error.png")

    # 6. Carpeta sin libros: se dice cuántos archivos hay y qué formatos se admiten.
    page.evaluate("() => { window.__folderSim.scenario = 'empty'; }")
    pick_folder_in_dialog(page)
    page.wait_for_selector("[data-testid=folder-summary]", timeout=15000)
    page.wait_for_timeout(250)
    empty_summary = text_of(page, "[data-testid=folder-summary]")
    empty_books = text_of(page, "[data-testid=folder-books-found]")
    check("Solo fotos" in empty_summary and "5 archivos encontrados" in empty_summary, f"El resumen nombra la carpeta sin libros y sus cinco archivos ({empty_summary[:90]})")
    check("No se encontraron libros en la carpeta ni en sus subcarpetas (5 archivos revisados)." in empty_books, f"Se dice claramente que no hay libros y cuántos archivos se revisaron ({empty_books})")
    check("Formatos admitidos: EPUB, PDF, TXT, MD, FB2, CBZ, CBR, DOCX y RTF." in empty_books, "El resumen recuerda los formatos que Pliego admite")
    stats = page.evaluate(
        """() => Object.fromEntries(Array.from(document.querySelectorAll('[data-testid=folder-summary] .folder-import__stat')).map((el) => [el.getAttribute('data-kind'), Number(el.querySelector('.folder-import__stat-count').textContent)]))"""
    )
    check(stats["imported"] == 0 and stats["unsupported"] == 5, f"La carpeta sin libros cuenta sus archivos como no admitidos ({stats})")
    check(page.locator("[role=dialog]").get_by_role("button", name="Añadir una carpeta").is_enabled(), "Tras el resumen se puede elegir otra carpeta")
    settle(page)

    unexpected = [item for item in errors if "favicon" not in item]
    check(len(unexpected) == 0, f"Sin errores de consola con el puente Android simulado ({unexpected[:3]})")
    context.close()


# ------------------------------------------------------------------- móvil ---
def test_mobile(browser: Browser) -> None:
    print("\n== Android simulado · móvil 390x844 · Herramientas › Añadir una carpeta ==")
    context = browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True, locale="es-ES")
    context.add_init_script(bridge_script())
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)

    page.goto(BASE_URL + "#/herramientas", wait_until="networkidle")
    page.wait_for_selector("[data-testid=tools-screen]", timeout=10000)
    page.locator("[data-testid=tool-folder] button").click()
    page.wait_for_selector("[data-testid=folder-input]", timeout=5000)
    page.wait_for_timeout(300)
    check(overflow_x(page) <= 1, f"El diálogo de carpeta no se desborda en móvil ({overflow_x(page)} px)")
    page.locator("[role=dialog]").get_by_role("button", name="Elegir carpeta").click()

    page.wait_for_selector("[data-testid=folder-progress][data-phase=scanning]", timeout=5000)
    page.wait_for_function(
        "() => (document.querySelector('[data-testid=folder-scan-counts]')?.textContent || '').includes('210 archivos revisados')",
        timeout=6000,
    )
    check(overflow_x(page) <= 1, f"La barra de progreso del recorrido cabe en móvil ({overflow_x(page)} px)")
    scan = text_of(page, "[data-testid=folder-progress]")
    check("3 carpetas · 210 archivos revisados · 2 libros encontrados" in scan, f"En móvil el contador también avanza en vivo ({scan[:100]})")
    shot(page, "378-movil-carpeta-progreso.png")

    page.wait_for_selector("[data-testid=folder-summary]", timeout=30000)
    page.wait_for_timeout(300)
    check(overflow_x(page) <= 1, f"El resumen de la carpeta cabe en móvil ({overflow_x(page)} px)")
    check("4 libros encontrados en la carpeta y subcarpetas; 3 añadidos." in text_of(page, "[data-testid=folder-books-found]"), "En móvil el resumen dice cuántos libros había y cuántos se añadieron")
    page.evaluate("() => document.querySelector('[data-testid=folder-books-found]')?.scrollIntoView({ block: 'center' })")
    page.wait_for_timeout(250)
    shot(page, "379-movil-carpeta-resumen.png")

    log = page.evaluate("() => window.__folderUiLog")
    importing = [entry["text"] for entry in log if entry["phase"] == "importing"]
    check(any(text.startswith("Importando 1 de 4 ·") for text in importing), f"En móvil también se ve «Importando X de Y · nombre» ({importing[:1]})")
    unexpected = [item for item in errors if "favicon" not in item]
    check(len(unexpected) == 0, f"Sin errores de consola en móvil ({unexpected[:2]})")
    context.close()


# --------------------------------------------------------------------- web ---
def test_web(browser: Browser) -> None:
    print("\n== Web normal (sin puente) 1440x900 ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    open_add_books(page)
    pick_folder_in_dialog(page)
    page.wait_for_timeout(400)
    dialog_text = text_of(page, "[role=dialog]")
    check(page.locator("[data-testid=folder-progress]").count() == 0, "En la web, «Añadir una carpeta» abre el selector de carpetas del navegador sin barra nativa")
    check("Añadir una carpeta" in dialog_text, "El diálogo de «Añadir libros» sigue ofreciendo la carpeta en la web")
    page.keyboard.press("Escape")
    unexpected = [item for item in errors if "favicon" not in item]
    check(len(unexpected) == 0, f"Sin errores de consola en la web ({unexpected[:2]})")
    context.close()


def main() -> int:
    chromium = os.environ.get("FOLIO_CHROMIUM") or ("/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=chromium, headless=True)
        try:
            test_desktop(browser)
            test_mobile(browser)
            test_web(browser)
        finally:
            browser.close()
    print(f"\nResultado: {len(passed)} comprobaciones correctas, {len(failures)} fallos")
    if failures:
        for failure in failures:
            print(f"  FALLO  {failure}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
