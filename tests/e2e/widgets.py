#!/usr/bin/env python3
"""
Prueba E2E de los widgets nativos de Android de Pliego 0.18.0:
  * Puente simulado PliegoAndroid.updateWidgets / pinWidget: la app copia de
    forma desatendida el JSON de los widgets (Leyendo ahora, Último diario,
    Últimas notas y Mejor valorados) al arrancar y al cambiar la biblioteca, el
    progreso de lectura, el diario, las anotaciones y las valoraciones.
  * El JSON incluye portada opcional, título, autor, progreso y ruta para abrir
    el libro por donde se dejó; entradas del diario en texto plano; notas con
    su libro; y libros valorados con estrellas.
  * Ajustes › Información muestra, solo en la app Android, el bloque «Widgets
    de la pantalla de inicio» con los cuatro widgets, los pasos para añadirlos
    y un botón que pide al sistema colocar cada widget (pinWidget).
  * En la web normal no aparece ese bloque.
Escritorio 1440×900 y móvil 390×844, cero errores de consola.
Genera las capturas 370–371 en `capturas/`.
Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/widgets.py
Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

from playwright.sync_api import Browser, BrowserContext, Page, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / "tests" / "fixtures"
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}
FAROS = "Cuaderno de faros"
FAROS_AUTHOR = "Marta Salgado"

passed: list[str] = []
failures: list[str] = []


def check(condition: bool, message: str) -> None:
    if condition:
        passed.append(message)
        print(f"  ok  {message}")
    else:
        failures.append(message)
        print(f"  FALLO  {message}")


# Puente Android simulado: misma forma que window.PliegoAndroid en el APK y
# registro de lo que la app entrega a los widgets.
FAKE_ANDROID_BRIDGE = """
(() => {
  const state = { updates: [], pins: [] };
  window.PliegoAndroid = {
    version: () => '0.18.0',
    setTheme: () => {},
    saveFile: () => JSON.stringify({ ok: true, name: 'archivo' }),
    openExternal: () => true,
    pickFolder: () => false,
    setKeepScreenOn: () => {},
    updateWidgets(json) {
      try {
        state.updates.push(JSON.parse(json));
      } catch (error) {
        state.updates.push({ parseError: String(error) });
      }
      return true;
    },
    pinWidget(kind) {
      state.pins.push(kind);
      return true;
    },
  };
  window.__widgets = state;
})();
"""


# -------------------------------------------------------------- helpers ---
def settle(page: Page, ms: int = 300) -> None:
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=7000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str) -> Path:
    try:
        page.mouse.move(4, 4)
    except Exception:
        pass
    page.wait_for_timeout(200)
    path = OUT / name
    page.screenshot(path=str(path), full_page=False)
    print(f"  captura  {path}")
    return path


def watch_errors(page: Page, bucket: list[str]) -> None:
    page.on("pageerror", lambda error: bucket.append(f"pageerror: {error}"))

    def on_console(msg: Any) -> None:
        if msg.type == "error":
            bucket.append(f"console.error: {msg.text}")

    page.on("console", on_console)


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


def import_files(page: Page, files: list[str]) -> None:
    buttons = page.locator(".app-header").get_by_role("button", name="Añadir libros")
    for index in range(buttons.count()):
        candidate = buttons.nth(index)
        if candidate.is_visible():
            candidate.click()
            break
    page.wait_for_selector(".dialog, [role=dialog]", timeout=5000)
    page.wait_for_timeout(250)
    page.locator("[role=dialog] input[type=file]").set_input_files([str(FIX / f) for f in files])
    page.wait_for_selector(".import-queue__summary, .import-summary", timeout=30000)
    page.wait_for_timeout(300)


def finish_import(page: Page) -> None:
    page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)


def open_book_from_library(page: Page, title: str) -> None:
    cards = page.locator(".shelf-section--all .book-card")
    for index in range(cards.count()):
        card = cards.nth(index)
        if card.locator(".book-card__title").inner_text().strip() == title:
            card.locator(".book-card__link").click()
            break
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(300)


def go_hash(page: Page, route: str, selector: str) -> None:
    page.evaluate("(r) => { window.location.hash = '#' + r; }", route)
    page.wait_for_selector(selector, timeout=10000)
    page.wait_for_timeout(350)


def open_reader(page: Page) -> None:
    page.locator(".detail__actions--primary button").first.click()
    page.wait_for_selector(".reader", timeout=10000)


def wait_reader(page: Page, timeout: int = 30000) -> None:
    page.wait_for_selector(".reader .reader-top", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    page.frame_locator(".reader__stage iframe").locator("body").wait_for(timeout=timeout)
    page.wait_for_function(
        """() => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            return Boolean(doc && doc.body && (doc.body.innerText || '').trim().length > 40);
        }""",
        timeout=timeout,
    )
    page.wait_for_timeout(500)


def select_epub_text(page: Page, phrase: str) -> bool:
    return bool(
        page.evaluate(
            """(phrase) => {
                const frame = document.querySelector('.reader__stage iframe');
                const doc = frame && frame.contentDocument;
                const win = frame && frame.contentWindow;
                if (!doc || !win || !doc.body) return false;
                const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
                let node;
                while ((node = walker.nextNode())) {
                    const text = node.textContent || '';
                    const index = text.indexOf(phrase);
                    if (index >= 0) {
                        const range = doc.createRange();
                        range.setStart(node, index);
                        range.setEnd(node, index + phrase.length);
                        const selection = win.getSelection();
                        selection.removeAllRanges();
                        selection.addRange(range);
                        doc.dispatchEvent(new Event('selectionchange'));
                        return true;
                    }
                }
                return false;
            }""",
            phrase,
        )
    )


def widget_updates(page: Page) -> list[dict]:
    return page.evaluate("() => window.__widgets.updates.map((item) => ({ ...item }))")


def latest_widgets(page: Page) -> dict:
    return page.evaluate(
        "() => window.__widgets.updates.length ? window.__widgets.updates[window.__widgets.updates.length - 1] : null"
    )


def wait_updates(page: Page, predicate: str, arg: Any = None, timeout: int = 12000) -> bool:
    try:
        page.wait_for_function(
            f"(arg) => {{ const updates = window.__widgets.updates; const latest = updates[updates.length - 1]; return Boolean(latest) && ({predicate}); }}",
            arg=arg,
            timeout=timeout,
        )
        return True
    except Exception:
        return False


def wait_saved(page: Page, timeout: int = 8000) -> str:
    try:
        page.wait_for_function(
            "() => document.querySelector('[data-testid=diary-save-status]')?.getAttribute('data-state') === 'saved'",
            timeout=timeout,
        )
    except Exception:
        pass
    locator = page.locator("[data-testid=diary-save-status]")
    return " ".join(locator.first.inner_text().split()) if locator.count() else ""


def set_rating(page: Page, stars: int) -> None:
    label = "1 estrella" if stars == 1 else f"{stars} estrellas"
    page.locator("[data-testid=book-rating-panel] .star-rating").get_by_role("button", name=label, exact=True).click()
    page.wait_for_timeout(500)


def open_settings_info(page: Page) -> None:
    go_hash(page, "/settings/informacion", ".settings-page, .settings-layout")


# ------------------------------------------------------------- escritorio ---
def test_android_desktop(browser: Browser) -> dict:
    print("\n== Escritorio 1440x900 · App Android simulada ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    context.add_init_script(FAKE_ANDROID_BRIDGE)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=15000)

    # 1. Al arrancar, la app ya copia el estado (vacío) para los widgets.
    check(wait_updates(page, "Array.isArray(latest.nowReading)"), "Al arrancar se llama a PliegoAndroid.updateWidgets")
    first = latest_widgets(page) or {}
    check(
        first.get("version") == 1
        and first.get("nowReading") == []
        and first.get("diary") == []
        and first.get("notes") == []
        and first.get("topRated") == [],
        "El primer JSON trae la versión y las cuatro listas vacías",
    )

    # 2. Biblioteca: importar un libro y valorarlo con cinco estrellas.
    import_files(page, ["cuaderno-de-faros.epub"])
    finish_import(page)
    page.wait_for_selector(".shelf-section--all .book-card", timeout=8000)
    open_book_from_library(page, FAROS)
    set_rating(page, 5)
    check(
        wait_updates(page, "latest.topRated.length === 1 && latest.topRated[0].rating === 5"),
        "Valorar un libro actualiza «Mejor valorados» con sus estrellas",
    )
    top = (latest_widgets(page) or {}).get("topRated", [{}])[0]
    book_id = top.get("id", "")
    check(top.get("title") == FAROS, f"El libro valorado aparece con su título ({top.get('title')})")
    check(top.get("author") == FAROS_AUTHOR, f"El libro valorado aparece con su autor ({top.get('author')})")
    check(top.get("route") == f"/book/{book_id}", f"La ruta de «Mejor valorados» abre la ficha ({top.get('route')})")

    # 3. Estado «Leyendo», lector, nota y avance de páginas.
    page.locator("#reading-status").select_option("reading")
    page.wait_for_timeout(400)
    check(
        wait_updates(page, "latest.nowReading.length === 1 && latest.nowReading[0].id === arg", arg=book_id),
        "Marcar un libro como «Leyendo» lo añade a «Leyendo ahora»",
    )
    open_reader(page)
    wait_reader(page)
    page.frame_locator(".reader__stage iframe").locator("body", has_text="La costa amaneció").wait_for(timeout=15000)
    check(select_epub_text(page, "cristal empañado"), "Se selecciona una frase del EPUB para crear una nota")
    page.wait_for_selector(".reader-selmenu", timeout=5000)
    page.wait_for_timeout(200)
    page.locator(".reader-selmenu").get_by_role("button", name="Añadir nota", exact=True).click()
    page.wait_for_selector(".reader-ann-editor", timeout=5000)
    page.wait_for_timeout(250)
    page.locator("#reader-ann-note").fill("Volver a leer esta descripción del faro.")
    page.locator(".reader-ann-editor").get_by_role("button", name="Guardar nota", exact=True).click()
    page.wait_for_selector(".reader-ann-editor", state="detached", timeout=5000)
    check(
        wait_updates(page, "latest.notes.length === 1 && latest.notes[0].bookTitle === arg", arg=FAROS),
        "Crear una nota actualiza «Últimas notas» con el libro al que pertenece",
    )
    note = (latest_widgets(page) or {}).get("notes", [{}])[0]
    check(
        note.get("text") == "Volver a leer esta descripción del faro.",
        f"La nota llega en texto plano ({note.get('text')})",
    )
    check("cristal empañado" in (note.get("quote") or ""), "La nota conserva la cita seleccionada")
    check(note.get("route") == f"/book/{book_id}", f"La nota abre la ficha del libro ({note.get('route')})")

    # Avanzar unas páginas para que el progreso sea mayor que cero.
    for _ in range(3):
        page.keyboard.press("ArrowRight")
        page.wait_for_timeout(450)
    page.wait_for_timeout(1200)
    check(
        wait_updates(page, "latest.nowReading.length === 1 && latest.nowReading[0].progress > 0", timeout=10000),
        "Pasar páginas actualiza la barra de progreso de «Leyendo ahora»",
    )
    now = (latest_widgets(page) or {}).get("nowReading", [{}])[0]
    check(now.get("title") == FAROS and now.get("author") == FAROS_AUTHOR, "«Leyendo ahora» lleva título y autor")
    check(now.get("route") == f"/read/{book_id}", f"«Leyendo ahora» abre el lector del libro ({now.get('route')})")
    check(
        isinstance(now.get("cover"), str) and now.get("cover", "").startswith("data:image/"),
        "La portada viaja como data URL para que el widget la pinte sin abrir la app",
    )
    progress_inside = now.get("progress")
    page_before = page.locator(".reader-bottom__page").inner_text()
    print(f"  info  progreso={progress_inside}% · página {page_before}")

    # 4. Volver a la ficha y abrir por la ruta del widget: retoma la página.
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro", exact=True).click()
    page.wait_for_selector(".detail__title", timeout=8000)
    settle(page)
    go_hash(page, now.get("route", ""), ".reader")
    wait_reader(page)
    page_after = page.locator(".reader-bottom__page").inner_text()
    check(
        page_after == page_before,
        f"La ruta de «Leyendo ahora» abre el libro por donde se dejó ({page_before} → {page_after})",
    )
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro", exact=True).click()
    page.wait_for_selector(".detail__title", timeout=8000)
    settle(page)

    # 5. Diario: crear una entrada y comprobar el JSON de «Último diario».
    go_hash(page, "/diario", ".diary-page, .empty")
    page.locator("[data-testid=diary-new]").click()
    page.wait_for_selector("[data-testid=diary-title]", timeout=6000)
    page.wait_for_timeout(250)
    page.locator("[data-testid=diary-title]").fill("Mañana en el faro")
    page.locator("[data-testid=diary-content]").click()
    page.wait_for_timeout(250)
    page.keyboard.type("Hoy subí al faro antes del amanecer. El viento soplaba del norte.", delay=8)
    status = wait_saved(page)
    check(status == "Guardado", f"El diario guarda la entrada ({status})")
    check(
        wait_updates(
            page,
            "latest.diary.length === 1 && latest.diary[0].title === 'Mañana en el faro' && latest.diary[0].excerpt.includes('Hoy subí')",
        ),
        "Crear una entrada actualiza «Último diario» con su texto",
    )
    diary = (latest_widgets(page) or {}).get("diary", [{}])[0]
    check(
        "Hoy subí al faro" in diary.get("excerpt", "") and "<" not in diary.get("excerpt", ""),
        f"El diario llega en texto plano ({diary.get('excerpt')})",
    )
    check(diary.get("route") == f"/diario/{diary.get('id')}", f"La entrada abre su página ({diary.get('route')})")
    check(bool(diary.get("date")), "La entrada lleva su fecha")

    # 6. Resumen del último JSON entregado.
    updates = widget_updates(page)
    check(len(updates) >= 5, f"La app sincroniza sola en varios momentos ({len(updates)} entregas)")
    check(all(item.get("version") == 1 for item in updates), "Todas las entregas usan la versión 1 del formato")
    check(
        all(
            set(item.keys()) == {"version", "updatedAt", "nowReading", "diary", "notes", "topRated"}
            for item in updates
            if "parseError" not in item
        ),
        "El JSON entregado tiene siempre la misma forma",
    )
    latest = latest_widgets(page) or {}
    check(
        len(latest.get("nowReading", [])) == 1
        and len(latest.get("diary", [])) == 1
        and len(latest.get("notes", [])) == 1
        and len(latest.get("topRated", [])) == 1,
        "El último JSON reúne los cuatro widgets con sus datos",
    )

    # 7. Ajustes › Información: bloque solo Android, botones y pinWidget.
    open_settings_info(page)
    block = page.locator("[data-testid=android-widgets]")
    check(block.count() == 1, "Ajustes › Información muestra el bloque de widgets en la app Android")
    block.scroll_into_view_if_needed()
    page.wait_for_timeout(350)
    names = page.evaluate(
        "() => Array.from(document.querySelectorAll('[data-testid=android-widgets] .android-widgets__name')).map((el) => el.textContent.trim())"
    )
    check(
        names == ["Leyendo ahora", "Último diario", "Últimas notas", "Mejor valorados"],
        f"El bloque explica los cuatro widgets ({names})",
    )
    buttons = page.locator("[data-testid=android-widgets] button[data-widget-kind]")
    check(buttons.count() == 4, "Hay un botón «Añadir al escritorio» por widget")
    check(
        "Cómo añadirlos a mano" in block.inner_text() and "Mantén pulsado" in block.inner_text(),
        "El bloque explica cómo colocarlos a mano desde el escritorio",
    )
    check(
        "no necesitan conexión ni abrir Pliego" in block.inner_text(),
        "El bloque aclara que los widgets leen una copia local sin abrir la app",
    )
    shot(page, "370-ajustes-widgets.png")
    pins: list[str] = []
    for kind in ["nowReading", "diary", "notes", "topRated"]:
        page.locator(f"[data-testid=android-widgets] button[data-widget-kind='{kind}']").click()
        page.wait_for_timeout(250)
        pins = page.evaluate("() => window.__widgets.pins.slice()")
        settle(page)
    check(pins == ["nowReading", "diary", "notes", "topRated"], f"Cada botón pide al sistema colocar su widget ({pins})")
    toasts = page.locator(".toast")
    check(toasts.count() == 0, "Los avisos de los botones se cierran solos")
    check(len(errors) == 0, f"Sin errores de consola en escritorio ({errors[:2]})")
    context.close()
    return latest


# ----------------------------------------------------------------- móvil ---
def test_android_mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 · App Android simulada ==")
    context = browser.new_context(viewport=MOBILE, device_scale_factor=1, locale="es-ES", is_mobile=True)
    context.add_init_script(FAKE_ANDROID_BRIDGE)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    page.evaluate("() => { window.location.hash = '#/settings/informacion'; }")
    page.wait_for_selector("[data-testid=android-widgets]", timeout=10000)
    block = page.locator("[data-testid=android-widgets]")
    block.scroll_into_view_if_needed()
    page.wait_for_timeout(400)
    overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
    check(overflow <= 1, f"El bloque de widgets no desborda en móvil ({overflow}px)")
    box = block.bounding_box()
    check(
        box is not None and box["width"] <= MOBILE["width"] and box["x"] >= 0,
        "El bloque de widgets cabe en la pantalla del móvil",
    )
    buttons = page.locator("[data-testid=android-widgets] button[data-widget-kind]")
    check(buttons.count() == 4, "En móvil también aparecen los cuatro botones")
    shot(page, "371-movil-ajustes-widgets.png")
    check(len(errors) == 0, f"Sin errores de consola en móvil ({errors[:2]})")
    context.close()


# ------------------------------------------------------------------- web ---
def test_web(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 · Web normal (sin app Android) ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    check(page.evaluate("() => typeof window.PliegoAndroid") == "undefined", "En la web no existe el puente Android")
    open_settings_info(page)
    check(
        page.locator("[data-testid=android-widgets]").count() == 0,
        "En la web no aparece el bloque de widgets de Android",
    )
    check(
        page.get_by_text("Widgets de la pantalla de inicio", exact=True).count() == 0,
        "La web no menciona los widgets de Android en Ajustes",
    )
    check(len(errors) == 0, f"Sin errores de consola en web ({errors[:2]})")
    context.close()


def main() -> int:
    chromium = os.environ.get("FOLIO_CHROMIUM") or ("/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=chromium, headless=True, args=["--no-sandbox"])
        try:
            test_web(browser)
            test_android_desktop(browser)
            test_android_mobile(browser)
        finally:
            browser.close()
    print(f"\nResultado: {len(passed)} comprobaciones correctas, {len(failures)} fallos")
    if failures:
        for failure in failures:
            print(f"  - {failure}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
