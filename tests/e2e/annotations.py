#!/usr/bin/env python3
"""
Prueba E2E de resaltados, subrayados y notas de Pliego (Fase 6).
Importa los EPUB y PDF de `tests/fixtures/` por la interfaz real de «Añadir libros»
y recorre los lectores con Chromium (Playwright para Python):
  * EPUB: selección de texto → menú flotante con colores, subrayar, nota y copiar;
    creación con teclado (Tab + Intro), editor de nota, persistencia tras recargar,
    clic sobre una marca para editarla, panel «Notas y anotaciones» (grupos,
    filtros, búsqueda, ir, editar, eliminar) y marcadores que siguen aparte;
  * Ficha: sección «Notas y anotaciones», exportación a Markdown y salto con ?ann=;
  * PDF: selección sobre la capa de texto, resaltado, nota de página, persistencia,
    edición y borrado desde el panel, clic sobre la marca y salto desde la ficha;
  * Móvil 390x844: menú y editor dentro de pantalla, objetivos táctiles de 44 px,
    panel sin desbordamiento horizontal y PDF anotable; escritorio 1440x900;
  * sin errores de consola.
Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/annotations.py
Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

from playwright.sync_api import Browser, Page, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / "tests" / "fixtures"
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}

passed: list[str] = []
failures: list[str] = []


def check(condition: bool, message: str) -> None:
    if condition:
        passed.append(message)
        print(f"  ok  {message}")
    else:
        failures.append(message)
        print(f"  FALLO  {message}")


def settle(page: Page, ms: int = 350) -> None:
    """Espera a que los avisos flotantes se retiren y la interfaz se asiente."""
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=7000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str) -> Path:
    page.wait_for_timeout(200)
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
            try { localStorage.clear(); } catch (e) {}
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


# ------------------------------------------------------------- utilidades ---

def import_files(page: Page, files: list[str]) -> None:
    """Abre «Añadir libros», elige archivos y espera al resumen de importación."""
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


def go_to_library(page: Page) -> None:
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card, .library-empty", timeout=10000)
    page.wait_for_timeout(400)


def open_reader(page: Page) -> None:
    page.locator(".detail__actions--primary button").first.click()
    page.wait_for_selector(".reader", timeout=10000)


def back_to_detail(page: Page) -> None:
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro", exact=True).click()
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(350)


# ------------------------------------------------------------------ EPUB ---

def wait_reader(page: Page, timeout: int = 30000) -> None:
    page.wait_for_selector(".reader .reader-top", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    page.frame_locator(".reader__stage iframe").locator("body").wait_for(timeout=timeout)
    page.wait_for_timeout(600)


def select_epub_text(page: Page, phrase: str) -> bool:
    """Selecciona una frase dentro del iframe de EPUB.js como lo haría el lector."""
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


def wait_epub_menu(page: Page) -> None:
    page.wait_for_selector(".reader-selmenu", timeout=5000)
    page.wait_for_timeout(200)


def menu_labels(page: Page) -> list[str]:
    return page.evaluate(
        "() => Array.from(document.querySelectorAll('.reader-selmenu button')).map((b) => b.getAttribute('aria-label'))"
    )


def epub_marks(page: Page) -> dict[str, int]:
    return page.evaluate(
        """() => {
            const count = (sel) => document.querySelectorAll(sel).length;
            return {
                highlightYellow: count('.pliego-ann-hl-yellow'),
                highlightBlue: count('.pliego-ann-hl-blue'),
                highlightPink: count('.pliego-ann-hl-pink'),
                underlineYellow: count('.pliego-ann-ul-yellow'),
                noteGreen: count('.pliego-ann-note-green'),
                noteYellow: count('.pliego-ann-note-yellow'),
                any: count('.pliego-annotation'),
            };
        }"""
    )


def wait_epub_mark(page: Page, selector: str, count: int = 1, timeout: int = 6000) -> bool:
    try:
        page.wait_for_function(
            "([sel, n]) => document.querySelectorAll(sel).length === n", arg=[selector, count], timeout=timeout
        )
        return True
    except Exception:
        return False


# ------------------------------------------------------------------- PDF ---

def wait_pdf_ready(page: Page, timeout: int = 30000) -> None:
    page.wait_for_selector(".reader.pdf-reader", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    page.wait_for_function(
        """() => Array.from(document.querySelectorAll('.pdf-page canvas')).some((c) => c.width > 0 && c.height > 0)""",
        timeout=timeout,
    )
    page.wait_for_timeout(600)


def select_pdf_text(page: Page, number: int = 1, min_length: int = 4) -> str:
    """Selecciona un fragmento de la capa de texto de una página, como al arrastrar."""
    return page.evaluate(
        """([n, minLength]) => {
            const pageEl = document.querySelector(`.pdf-page[data-page-number="${n}"]`);
            if (!pageEl) return '';
            const spans = Array.from(pageEl.querySelectorAll('.textLayer span'));
            const span = spans.find(
                (s) => s.getAttribute('role') !== 'img' && (s.textContent || '').trim().length >= minLength,
            );
            if (!span) return '';
            const range = document.createRange();
            range.selectNodeContents(span);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            document.dispatchEvent(new Event('selectionchange'));
            return (span.textContent || '').trim();
        }""",
        [number, min_length],
    )


def wait_pdf_menu(page: Page) -> None:
    page.wait_for_selector(".reader-selmenu", timeout=5000)
    page.wait_for_timeout(250)


# ----------------------------------------------------------------- panel ---

def open_panel(page: Page, button: str) -> None:
    page.locator(".reader-top").get_by_role("button", name=button, exact=True).click()
    page.wait_for_selector(".reader-sheet__panel", timeout=5000)
    page.wait_for_timeout(300)


def close_panel(page: Page) -> None:
    page.locator(".reader-sheet").get_by_role("button", name="Cerrar panel").click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    page.wait_for_timeout(250)


def wait_ann_count(page: Page, count: int, timeout: int = 6000) -> bool:
    try:
        page.wait_for_function(
            "(n) => document.querySelectorAll('.reader-ann').length === n", arg=count, timeout=timeout
        )
        return True
    except Exception:
        return False


def export_markdown(page: Page) -> tuple[str, str]:
    with page.expect_download(timeout=10000) as info:
        page.get_by_role("button", name="Exportar a Markdown", exact=True).click()
    download = info.value
    path = download.path()
    text = Path(path).read_text(encoding="utf-8") if path else ""
    return download.suggested_filename, text


# ---------------------------------------------------------------- pruebas ---

def test_desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 · EPUB ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    import_files(page, ["cuaderno-de-faros.epub", "manual-de-taller.pdf"])
    summary = page.locator(".import-queue__summary, .import-summary").inner_text()
    check("2 libros añadidos" in summary, f"Importación de los dos libros de prueba: «{summary.strip()}»")
    finish_import(page)
    page.wait_for_selector(".shelf-section--all .book-card", timeout=8000)
    check(page.locator(".shelf-section--all .book-card").count() == 2, "Los dos libros aparecen en la biblioteca")

    open_book_from_library(page, "Cuaderno de faros")
    open_reader(page)
    wait_reader(page)
    page.frame_locator(".reader__stage iframe").locator("body", has_text="La costa amaneció").wait_for(timeout=15000)

    # 1. Selección → menú flotante con colores, subrayar, nota y copiar.
    check(select_epub_text(page, "niebla espesa"), "Se puede seleccionar texto dentro del capítulo del EPUB")
    wait_epub_menu(page)
    labels = menu_labels(page)
    check(
        labels
        == [
            "Resaltar en amarillo",
            "Resaltar en verde",
            "Resaltar en azul",
            "Resaltar en rosa",
            "Subrayar",
            "Añadir nota",
            "Guardar cita",
            "Copiar texto",
            "Traducir",
        ],
        f"El menú flotante ofrece los cuatro colores, las acciones y «Guardar cita» ({labels})",
    )
    box = page.locator(".reader-selmenu").bounding_box()
    check(
        box is not None and box["x"] >= 0 and box["y"] >= 0 and box["x"] + box["width"] <= DESKTOP["width"],
        f"El menú flotante queda dentro de la ventana ({box})",
    )
    check(
        page.locator(".reader-selmenu").get_attribute("role") == "toolbar",
        "El menú se anuncia como barra de herramientas",
    )
    shot(page, "70-lector-seleccion.png")

    # 2. Teclado: el foco entra en el menú, Tab llega a la primera muestra e Intro resalta.
    focused = page.evaluate(
        "() => { const el = document.activeElement; return Boolean(el && el.closest('.reader-selmenu')); }"
    )
    check(focused, "Al abrirse, el foco entra en el menú de selección")
    page.keyboard.press("Tab")
    page.wait_for_timeout(120)
    first = page.evaluate("() => document.activeElement && document.activeElement.getAttribute('aria-label')")
    check(first == "Resaltar en amarillo", f"Tab lleva el foco a la primera acción ({first})")
    page.keyboard.press("Enter")
    check(wait_epub_mark(page, ".pliego-ann-hl-yellow"), "Con Intro se crea el resaltado amarillo")
    settle(page)
    check(page.locator(".reader-selmenu").count() == 0, "El menú se cierra tras resaltar")
    marks = epub_marks(page)
    check(marks["highlightYellow"] == 1 and marks["any"] == 1, f"El EPUB pinta el resaltado sobre el texto ({marks})")
    shot(page, "71-lector-resaltado.png")

    # 3. Nota de texto con color verde desde el editor.
    check(select_epub_text(page, "cristal empañado"), "Se selecciona otra frase para anotarla")
    wait_epub_menu(page)
    page.locator(".reader-selmenu").get_by_role("button", name="Añadir nota", exact=True).click()
    page.wait_for_selector(".reader-ann-editor", timeout=5000)
    page.wait_for_timeout(250)
    title = page.locator("#reader-ann-editor-title").inner_text().strip()
    check(title == "Añadir nota", f"El editor de nota se abre con su título ({title})")
    quote = page.locator(".reader-ann-editor__quote").inner_text().strip()
    check("cristal empañado" in quote, "El editor muestra la cita seleccionada")
    check(
        page.locator(".reader-ann-editor").get_attribute("role") == "dialog",
        "El editor se anuncia como diálogo",
    )
    shot(page, "72-lector-nota-editor.png")
    page.locator("#reader-ann-note").fill("Volver a leer esta descripción del faro.")
    page.locator(".reader-ann-editor").get_by_role("button", name="Color verde", exact=True).click()
    page.locator(".reader-ann-editor").get_by_role("button", name="Guardar nota", exact=True).click()
    check(wait_epub_mark(page, ".pliego-ann-note-green"), "La nota se guarda y se marca en verde")
    page.wait_for_selector(".reader-ann-editor", state="detached", timeout=5000)
    settle(page)
    check(epub_marks(page)["noteGreen"] == 1, "La nota verde sigue pintada tras cerrar el editor")

    # 4. Escape cierra el menú; subrayado amarillo.
    check(select_epub_text(page, "escalera de caracol"), "Se selecciona una tercera frase")
    wait_epub_menu(page)
    page.keyboard.press("Escape")
    page.wait_for_timeout(250)
    check(page.locator(".reader-selmenu").count() == 0, "Escape cierra el menú de selección")
    check(
        page.locator(".reader-top").evaluate("el => !el.classList.contains('is-hidden')"),
        "Escape con el menú abierto no oculta las barras del lector",
    )
    check(select_epub_text(page, "escalera de caracol"), "Se vuelve a seleccionar la frase tras cerrar el menú")
    wait_epub_menu(page)
    page.locator(".reader-selmenu").get_by_role("button", name="Subrayar", exact=True).click()
    check(wait_epub_mark(page, ".pliego-ann-ul-yellow"), "«Subrayar» crea un subrayado amarillo")
    settle(page)
    check(epub_marks(page)["any"] == 3, f"Hay tres marcas en el capítulo ({epub_marks(page)})")

    # 5. Copiar texto desde el menú (no crea anotación).
    check(select_epub_text(page, "puerto entero"), "Se selecciona texto para copiarlo")
    wait_epub_menu(page)
    page.locator(".reader-selmenu").get_by_role("button", name="Copiar texto", exact=True).click()
    page.wait_for_selector(".toast", timeout=4000)
    toast = page.locator(".toast").first.inner_text()
    check("Texto copiado" in toast, f"«Copiar texto» avisa de la copia («{toast.strip()}»)")
    settle(page)
    check(epub_marks(page)["any"] == 3, "Copiar texto no crea anotaciones")

    # 6. Marcador de lectura: sigue aparte de las anotaciones.
    open_panel(page, "Marcadores")
    page.locator("#reader-bm-title").fill("Niebla")
    page.get_by_role("button", name="Añadir marcador aquí").click()
    page.wait_for_selector(".reader-bm", timeout=5000)
    page.wait_for_timeout(300)
    close_panel(page)
    settle(page)

    # 7. Recargar: las tres marcas se repintan desde IndexedDB.
    page.wait_for_timeout(1200)
    page.reload(wait_until="networkidle")
    wait_reader(page)
    page.frame_locator(".reader__stage iframe").locator("body", has_text="La costa amaneció").wait_for(timeout=15000)
    marks = epub_marks(page)
    check(
        marks["highlightYellow"] == 1 and marks["noteGreen"] == 1 and marks["underlineYellow"] == 1,
        f"Al recargar se repintan el resaltado, la nota y el subrayado ({marks})",
    )

    # 8. Panel «Notas y anotaciones».
    open_panel(page, "Notas y anotaciones")
    check(wait_ann_count(page, 3), "El panel lista las tres anotaciones del libro")
    check(page.locator(".reader-bm").count() == 0, "El marcador no aparece duplicado en las anotaciones")
    group_title = page.locator(".reader-ann-group__title").first.inner_text()
    check("I. La luz del norte" in group_title, f"Las anotaciones se agrupan por capítulo («{group_title.strip()}»)")
    filters = {
        page.locator(".reader-ann-filter").nth(i).inner_text().split("\n")[0].strip(): page.locator(".reader-ann-filter").nth(i).inner_text()
        for i in range(page.locator(".reader-ann-filter").count())
    }
    check(
        "Resaltados" in filters and "1" in filters["Resaltados"] and "Subrayados" in filters and "1" in filters["Subrayados"]
        and "Notas" in filters and "1" in filters["Notas"],
        f"Los filtros muestran un resaltado, un subrayado y una nota ({filters})",
    )
    page.locator(".reader-ann-filter").nth(1).click()
    page.wait_for_timeout(250)
    check(page.locator(".reader-ann").count() == 1 and page.locator(".reader-ann").first.get_attribute("data-type") == "highlight", "El filtro «Resaltados» deja solo el resaltado")
    page.locator(".reader-ann-filter").nth(0).click()
    page.wait_for_timeout(250)
    page.get_by_role("button", name="Filtrar por color verde", exact=True).click()
    page.wait_for_timeout(250)
    check(page.locator(".reader-ann").count() == 1 and page.locator(".reader-ann").first.get_attribute("data-color") == "green", "El filtro de color verde deja solo la nota verde")
    page.get_by_role("button", name="Todos los colores", exact=True).click()
    page.wait_for_timeout(250)
    page.locator("#reader-ann-search").fill("faro")
    page.wait_for_timeout(300)
    check(page.locator(".reader-ann").count() == 1 and "Volver a leer" in page.locator(".reader-ann").first.inner_text(), "La búsqueda interna encuentra la nota por su texto")
    page.get_by_role("button", name="Limpiar búsqueda", exact=True).click()
    page.wait_for_timeout(300)
    check(page.locator(".reader-ann").count() == 3, "Al limpiar la búsqueda vuelven las tres anotaciones")
    shot(page, "73-lector-panel-anotaciones.png")

    # 9. «Ir» cierra el panel y deja el lector en el capítulo de la nota.
    page.locator(".reader-ann", has_text="Volver a leer").get_by_role("button", name="Ir", exact=True).click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    page.wait_for_timeout(500)
    check(page.locator(".reader-ann-editor").count() == 0, "«Ir» no abre el editor: solo lleva a la posición")
    check("I. La luz del norte" in page.locator(".reader-top__chapter").inner_text(), "«Ir» deja el lector en el capítulo de la anotación")

    # 10. Editar desde el panel (nota y color) y eliminar el subrayado.
    open_panel(page, "Notas y anotaciones")
    highlight = page.locator(".reader-ann[data-type='highlight']").first
    highlight.locator("button[aria-label^='Editar']").click()
    page.wait_for_selector(".reader-ann-edit", timeout=4000)
    page.locator(".reader-ann-edit__textarea").fill("Nota añadida desde el panel.")
    page.locator(".reader-ann-edit").get_by_role("button", name="Color azul", exact=True).click()
    page.locator(".reader-ann-edit").get_by_role("button", name="Guardar", exact=True).click()
    page.wait_for_selector(".reader-ann-edit", state="detached", timeout=5000)
    page.wait_for_timeout(400)
    highlight = page.locator(".reader-ann[data-type='highlight']").first
    check(
        highlight.get_attribute("data-color") == "blue" and "Nota añadida desde el panel." in highlight.inner_text(),
        "Editar desde el panel cambia la nota y el color del resaltado",
    )
    settle(page)
    page.locator(".reader-ann[data-type='underline']").first.locator("button[aria-label^='Eliminar']").click()
    check(wait_ann_count(page, 2), "Eliminar el subrayado deja dos anotaciones en el panel")
    settle(page)
    close_panel(page)
    marks = epub_marks(page)
    check(marks["highlightBlue"] == 1 and marks["underlineYellow"] == 0, f"El lector refleja el cambio y el borrado ({marks})")

    # 11. Tocar la marca en el texto abre el editor de esa anotación.
    rect = page.evaluate(
        """() => { const r = document.querySelector('.pliego-ann-hl-blue rect'); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; }"""
    )
    if rect:
        page.mouse.click(rect["x"] + rect["w"] / 2, rect["y"] + rect["h"] / 2)
        page.wait_for_selector(".reader-ann-editor", timeout=4000)
        page.wait_for_timeout(250)
        eyebrow = page.locator(".reader-ann-editor__eyebrow").inner_text()
        note_value = page.locator("#reader-ann-note").input_value()
        check(
            "RESALTADO" in eyebrow.upper() and "AZUL" in eyebrow.upper(),
            f"Tocar la marca abre el editor en modo edición ({eyebrow})",
        )
        check(note_value == "Nota añadida desde el panel.", "El editor carga la nota guardada")
        page.locator(".reader-ann-editor").get_by_role("button", name="Color rosa", exact=True).click()
        page.locator(".reader-ann-editor").get_by_role("button", name="Guardar", exact=True).click()
        check(wait_epub_mark(page, ".pliego-ann-hl-pink"), "Cambiar el color a rosa repinta la marca")
        page.wait_for_selector(".reader-ann-editor", state="detached", timeout=5000)
        settle(page)
    else:
        check(False, "No se encontró el rectángulo de la marca para pulsarla")

    # 12. Ficha: sección de anotaciones, exportación a Markdown y salto al lector.
    back_to_detail(page)
    check(page.locator(".detail-anns").count() == 1, "La ficha incluye la sección «Notas y anotaciones»")
    check(page.locator(".detail-anns__count").inner_text().strip() == "2", "El contador de la ficha muestra 2 anotaciones")
    check(page.locator(".detail-ann").count() == 2, "La ficha lista las dos anotaciones")
    detail_text = page.locator(".detail-anns").inner_text()
    check(
        "Nota añadida desde el panel." in detail_text and "Volver a leer esta descripción del faro." in detail_text,
        "La ficha muestra las notas de cada anotación",
    )
    check("I. La luz del norte" in detail_text, "Cada anotación indica dónde está en el libro")
    check("Tienes 1 marcador de lectura." in page.locator(".detail-anns__bookmarks").inner_text(), "La ficha separa el marcador de lectura de las anotaciones")
    filename, markdown = export_markdown(page)
    check(filename.endswith(".md"), f"La exportación descarga un archivo Markdown ({filename})")
    check("# Notas y anotaciones" in markdown and "Cuaderno de faros" in markdown, "El Markdown lleva título y libro")
    check("## I. La luz del norte" in markdown, "El Markdown agrupa por capítulo")
    check("> niebla espesa" in markdown and "Nota añadida desde el panel." in markdown, "El Markdown incluye la cita y la nota del resaltado")
    check("> cristal empañado" in markdown and "Volver a leer esta descripción del faro." in markdown, "El Markdown incluye la cita y la nota de la nota")
    check("**Exportado:**" in markdown and "**Anotaciones:** 2" in markdown, "El Markdown indica la fecha de exportación y el total")
    page.locator(".detail-anns").scroll_into_view_if_needed()
    page.wait_for_timeout(250)
    shot(page, "74-ficha-anotaciones.png")
    jump = page.locator(".detail-ann__jump").first
    check(jump.count() == 1 and "ann=" in (jump.get_attribute("href") or ""), "Cada anotación enlaza al lector en su posición")
    jump.click()
    wait_reader(page)
    check("ann=" in page.url, f"«Abrir en el lector» navega con el identificador de la anotación ({page.url})")
    check(wait_epub_mark(page, ".pliego-ann-hl-pink"), "El lector abre el libro en el capítulo de la anotación con la marca pintada")
    back_to_detail(page)

    # ------------------------------------------------------------ PDF ---
    print("\n== Escritorio 1440x900 · PDF ==")
    go_to_library(page)
    open_book_from_library(page, "Manual de taller")
    open_reader(page)
    wait_pdf_ready(page)

    selected = select_pdf_text(page, 1, 4)
    check(bool(selected), f"La capa de texto del PDF permite seleccionar ({selected})")
    wait_pdf_menu(page)
    labels = menu_labels(page)
    check("Resaltar en verde" in labels and "Subrayar" in labels and "Añadir nota" in labels, "El menú de selección también funciona sobre el PDF")
    shot(page, "75-pdf-seleccion.png")
    page.locator(".reader-selmenu").get_by_role("button", name="Resaltar en verde", exact=True).click()
    page.wait_for_selector(".pdf-annotation--highlight.pdf-annotation--green", timeout=6000)
    settle(page)
    check(page.locator(".pdf-annotation--highlight.pdf-annotation--green").count() == 1, "El resaltado del PDF se pinta sobre la página")
    check("Resaltado:" in (page.locator(".pdf-annotation").first.get_attribute("aria-label") or ""), "La marca del PDF tiene etiqueta accesible con su tipo y su cita")

    open_panel(page, "Notas y anotaciones")
    check(wait_ann_count(page, 1), "El panel del PDF lista el resaltado recién creado")
    group_title = page.locator(".reader-ann-group__title").first.inner_text()
    check("Página 1" in group_title, f"El resaltado se agrupa por página («{group_title.strip()}»)")
    page.locator("#reader-ann-page-note").fill("Repasar la tabla de la página 1.")
    page.locator(".reader-ann-add").get_by_role("button", name="Color rosa", exact=True).click()
    page.locator(".reader-ann-add").get_by_role("button", name="Añadir nota", exact=True).click()
    check(wait_ann_count(page, 2), "Se añade una nota de página sin seleccionar texto")
    settle(page)
    note_card = page.locator(".reader-ann[data-type='note']").first
    check("Repasar la tabla de la página 1." in note_card.inner_text() and note_card.get_attribute("data-color") == "pink", "La nota de página se guarda con su texto y su color")
    shot(page, "76-pdf-panel-anotaciones.png")
    close_panel(page)
    page.wait_for_selector(".pdf-annotation-note--pink", timeout=5000)
    check(page.locator(".pdf-annotation-note--pink").count() == 1, "La nota de página se marca con un distintivo rosa")
    check(
        "Nota en la página 1" in (page.locator(".pdf-annotation-note").first.get_attribute("aria-label") or ""),
        "El distintivo de nota tiene etiqueta accesible",
    )
    shot(page, "77-pdf-anotaciones.png")

    # Recargar y comprobar persistencia.
    page.wait_for_timeout(900)
    page.reload(wait_until="networkidle")
    wait_pdf_ready(page)
    check(
        page.locator(".pdf-annotation--highlight.pdf-annotation--green").count() == 1
        and page.locator(".pdf-annotation-note--pink").count() == 1,
        "Al recargar el PDF se repintan el resaltado y la nota de página",
    )

    # Editar el resaltado y borrar la nota desde el panel.
    open_panel(page, "Notas y anotaciones")
    check(wait_ann_count(page, 2), "Tras recargar el panel conserva las dos anotaciones")
    highlight = page.locator(".reader-ann[data-type='highlight']").first
    highlight.locator("button[aria-label^='Editar']").click()
    page.wait_for_selector(".reader-ann-edit", timeout=4000)
    page.locator(".reader-ann-edit__textarea").fill("Cita clave del manual.")
    page.locator(".reader-ann-edit").get_by_role("button", name="Guardar", exact=True).click()
    page.wait_for_selector(".reader-ann-edit", state="detached", timeout=5000)
    page.wait_for_timeout(400)
    check("Cita clave del manual." in page.locator(".reader-ann[data-type='highlight']").first.inner_text(), "El resaltado del PDF admite nota desde el panel")
    settle(page)
    page.locator(".reader-ann[data-type='note']").first.locator("button[aria-label^='Eliminar']").click()
    check(wait_ann_count(page, 1), "Eliminar la nota de página deja solo el resaltado")
    settle(page)
    close_panel(page)
    page.wait_for_timeout(300)
    check(page.locator(".pdf-annotation-note").count() == 0 and page.locator(".pdf-annotation").count() == 1, "El lector PDF quita el distintivo de la nota borrada")

    # Tocar la marca abre el editor y permite cambiar el color.
    page.locator(".pdf-annotation").first.click()
    page.wait_for_selector(".reader-ann-editor", timeout=4000)
    page.wait_for_timeout(250)
    check("Cita clave del manual." == page.locator("#reader-ann-note").input_value(), "Tocar la marca del PDF abre su editor con la nota")
    page.locator(".reader-ann-editor").get_by_role("button", name="Color azul", exact=True).click()
    page.locator(".reader-ann-editor").get_by_role("button", name="Guardar", exact=True).click()
    page.wait_for_selector(".reader-ann-editor", state="detached", timeout=5000)
    page.wait_for_selector(".pdf-annotation--highlight.pdf-annotation--blue", timeout=6000)
    check(page.locator(".pdf-annotation--blue").count() == 1, "Cambiar el color a azul repinta la marca del PDF")
    settle(page)

    # Ficha del PDF: exportación y salto con ?ann=.
    back_to_detail(page)
    check(page.locator(".detail-ann").count() == 1 and page.locator(".detail-anns__count").inner_text().strip() == "1", "La ficha del PDF muestra su única anotación")
    check("Página 1" in page.locator(".detail-ann").first.inner_text(), "La anotación del PDF indica su página en la ficha")
    filename, markdown = export_markdown(page)
    check(
        filename.endswith(".md") and "Manual de taller" in markdown and "Cita clave del manual." in markdown and "**Nota:**" in markdown,
        "El Markdown del PDF incluye libro, cita y nota",
    )
    page.locator(".detail-ann__jump").first.click()
    wait_pdf_ready(page)
    check("ann=" in page.url, "«Abrir en el lector» abre el PDF con la anotación indicada")
    try:
        page.wait_for_selector(".pdf-annotation.is-active", timeout=4000)
        active = True
    except Exception:
        active = False
    check(active, "El lector PDF destaca la anotación enlazada desde la ficha")

    check(len(errors) == 0, f"Sin errores de consola en escritorio ({errors[:2]})")
    context.close()


def test_mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 ==")
    context = browser.new_context(
        viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True, locale="es-ES"
    )
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    import_files(page, ["cuaderno-de-faros.epub", "manual-de-taller.pdf"])
    finish_import(page)
    page.wait_for_selector(".shelf-section--all .book-card", timeout=8000)
    check(page.locator(".shelf-section--all .book-card").count() == 2, "En móvil se importan el EPUB y el PDF")

    open_book_from_library(page, "Cuaderno de faros")
    open_reader(page)
    wait_reader(page)
    page.frame_locator(".reader__stage iframe").locator("body", has_text="La costa amaneció").wait_for(timeout=15000)

    check(select_epub_text(page, "niebla espesa"), "En móvil se selecciona texto del EPUB")
    wait_epub_menu(page)
    menu_box = page.locator(".reader-selmenu").bounding_box()
    check(
        menu_box is not None
        and menu_box["x"] >= -1
        and menu_box["y"] >= 0
        and menu_box["x"] + menu_box["width"] <= MOBILE["width"] + 1
        and menu_box["y"] + menu_box["height"] <= MOBILE["height"] + 1,
        f"El menú queda dentro de la pantalla del móvil ({menu_box})",
    )
    targets = page.evaluate(
        """() => Array.from(document.querySelectorAll('.reader-selmenu button')).map((b) => {
            const r = b.getBoundingClientRect();
            return { label: b.getAttribute('aria-label'), w: r.width, h: r.height };
        })"""
    )
    small = [t for t in targets if t["w"] < 44 or t["h"] < 44]
    check(len(targets) == 9 and len(small) == 0, f"Los nueve botones del menú son objetivos táctiles de al menos 44 px ({small})")
    shot(page, "78-movil-seleccion.png")
    page.locator(".reader-selmenu").get_by_role("button", name="Resaltar en amarillo", exact=True).click()
    check(wait_epub_mark(page, ".pliego-ann-hl-yellow"), "En móvil se crea el resaltado amarillo")
    settle(page)

    check(select_epub_text(page, "cristal empañado"), "En móvil se selecciona otra frase")
    wait_epub_menu(page)
    page.locator(".reader-selmenu").get_by_role("button", name="Añadir nota", exact=True).click()
    page.wait_for_selector(".reader-ann-editor", timeout=5000)
    page.wait_for_timeout(300)
    editor_box = page.locator(".reader-ann-editor").bounding_box()
    check(
        editor_box is not None
        and editor_box["x"] >= -1
        and editor_box["x"] + editor_box["width"] <= MOBILE["width"] + 1
        and editor_box["y"] >= 0
        and editor_box["y"] + editor_box["height"] <= MOBILE["height"] + 1,
        f"El editor de nota cabe en la pantalla como hoja inferior ({editor_box})",
    )
    shot(page, "79-movil-nota-editor.png")
    page.locator("#reader-ann-note").fill("Recordar el carácter del faro.")
    page.locator(".reader-ann-editor").get_by_role("button", name="Guardar nota", exact=True).click()
    check(wait_epub_mark(page, ".pliego-ann-note-yellow"), "En móvil se guarda la nota")
    page.wait_for_selector(".reader-ann-editor", state="detached", timeout=5000)
    settle(page)

    open_panel(page, "Notas y anotaciones")
    check(wait_ann_count(page, 2), "El panel móvil lista las dos anotaciones")
    panel = page.locator(".reader-sheet__panel").evaluate("el => el.getBoundingClientRect().toJSON()")
    check(panel["width"] <= MOBILE["width"] + 1 and panel["bottom"] <= MOBILE["height"] + 1, "El panel se abre como hoja inferior en móvil")
    overflow_x = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
    inner_overflow = page.locator(".reader-ann-panel").evaluate("el => el.scrollWidth - el.clientWidth")
    check(overflow_x <= 1 and inner_overflow <= 1, f"El panel de anotaciones no desborda en horizontal ({overflow_x}px / {inner_overflow}px)")
    shot(page, "80-movil-panel-anotaciones.png")
    close_panel(page)
    back_to_detail(page)

    go_to_library(page)
    open_book_from_library(page, "Manual de taller")
    open_reader(page)
    wait_pdf_ready(page)
    selected = select_pdf_text(page, 1, 4)
    check(bool(selected), "En móvil la capa de texto del PDF también permite seleccionar")
    wait_pdf_menu(page)
    menu_box = page.locator(".reader-selmenu").bounding_box()
    check(
        menu_box is not None
        and menu_box["x"] >= -1
        and menu_box["x"] + menu_box["width"] <= MOBILE["width"] + 1
        and menu_box["y"] + menu_box["height"] <= MOBILE["height"] + 1,
        f"El menú del PDF cabe en la pantalla del móvil ({menu_box})",
    )
    page.locator(".reader-selmenu").get_by_role("button", name="Resaltar en amarillo", exact=True).click()
    page.wait_for_selector(".pdf-annotation--highlight.pdf-annotation--yellow", timeout=6000)
    settle(page)
    check(page.locator(".pdf-annotation").count() == 1, "En móvil se crea el resaltado del PDF")
    mark_box = page.locator(".pdf-annotation").first.bounding_box()
    check(
        mark_box is not None and mark_box["x"] >= -1 and mark_box["x"] + mark_box["width"] <= MOBILE["width"] + 1,
        "La marca del PDF queda dentro de la página visible en móvil",
    )
    overflow_x = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
    check(overflow_x <= 1, f"El lector PDF no desborda en horizontal en móvil ({overflow_x}px)")

    check(len(errors) == 0, f"Sin errores de consola en móvil ({errors[:2]})")
    context.close()


def main() -> int:
    print(f"Pliego · E2E de anotaciones · {BASE_URL}")
    for name in ("cuaderno-de-faros.epub", "manual-de-taller.pdf"):
        if not (FIX / name).exists():
            print(f"Falta el archivo de prueba {name}. Ejecuta los generadores de tests/fixtures/.")
            return 2
    executable = os.environ.get("FOLIO_CHROMIUM") or ("/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=executable, args=["--no-sandbox"])
        try:
            test_desktop(browser)
            test_mobile(browser)
        finally:
            browser.close()
    print(f"\nResultado: {len(passed)} comprobaciones correctas, {len(failures)} fallos")
    if failures:
        print("Fallos:")
        for failure in failures:
            print(f"  - {failure}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
