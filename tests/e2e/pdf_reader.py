#!/usr/bin/env python3
"""
Prueba E2E del lector PDF real de Pliego (PDF.js, Fase 5 de la hoja de ruta).
Importa los PDF de `tests/fixtures/` (generados con make_pdfs.py) por la interfaz
real de «Añadir libros» y recorre el lector con Chromium (Playwright para Python):

  * importación real a IndexedDB: PDF con texto, PDF escaneado, PDF protegido y
    PDF dañado (estos dos se detectan y explican en la cola de importación);
  * apertura desde la ficha (Leer), páginas dibujadas en lienzo y capa de texto;
  * navegación: botones, campo de página, deslizador, teclado y rueda;
  * zoom (botones, ajustes, manual), rotación, página individual y continua;
  * índice interno (con subnivel) y salto, enlace interno de la página 1;
  * miniaturas con carga diferida y salto;
  * búsqueda real (sin distinguir mayúsculas ni tildes), contador, resaltados y
    recorrido entre coincidencias; sin coincidencias; PDF escaneado con aviso;
  * marcadores (añadir, listar, saltar, editar, eliminar) y persistencia;
  * progreso guardado y recuperado tras recargar, en ficha y biblioteca;
  * el EPUB sigue abriéndose con su lector;
  * escritorio 1440x900 y móvil 390x844, sin errores de consola.

Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/pdf_reader.py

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

FARO_COUNT = 9  # recuento impreso por make_pdfs.py para manual-de-taller.pdf
BRUJULA_COUNT = 5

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
def open_add_dialog(page: Page) -> None:
    buttons = page.locator(".app-header").get_by_role("button", name="Añadir libros")
    for index in range(buttons.count()):
        candidate = buttons.nth(index)
        if candidate.is_visible():
            candidate.click()
            break
    page.wait_for_selector(".dialog, [role=dialog]", timeout=5000)
    page.wait_for_timeout(250)


def import_files(page: Page, files: list[str]) -> None:
    open_add_dialog(page)
    page.locator("[role=dialog] input[type=file]").set_input_files([str(FIX / f) for f in files])
    page.wait_for_selector(".import-queue__summary, .import-summary", timeout=30000)
    page.wait_for_timeout(400)


def open_book_from_library(page: Page, title: str) -> None:
    cards = page.locator(".shelf-section--all .book-card")
    for index in range(cards.count()):
        card = cards.nth(index)
        if card.locator(".book-card__title").inner_text().strip() == title:
            card.locator(".book-card__link").click()
            break
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(300)


def wait_pdf_ready(page: Page, timeout: int = 30000) -> None:
    page.wait_for_selector(".reader.pdf-reader", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    page.wait_for_function(
        """() => Array.from(document.querySelectorAll('.pdf-page canvas')).some((c) => c.width > 0 && c.height > 0)""",
        timeout=timeout,
    )
    page.wait_for_timeout(400)


def page_input(page: Page) -> str:
    return page.locator("#pdf-page-input").input_value()


def top_position(page: Page) -> str:
    return page.locator(".reader-top__chapter").inner_text().strip()


def wait_page(page: Page, number: int, total: int = 6, timeout: int = 8000) -> None:
    page.wait_for_function(
        """([n, total]) => {
            const input = document.querySelector('#pdf-page-input');
            const top = document.querySelector('.reader-top__chapter');
            return Boolean(input && input.value === String(n) && top && top.textContent.includes(`Página ${n} de ${total}`));
        }""",
        arg=[number, total],
        timeout=timeout,
    )
    page.wait_for_timeout(250)


def zoom_value(page: Page) -> int:
    text = page.locator(".pdf-bottom__zoom-value").inner_text()
    return int("".join(ch for ch in text if ch.isdigit()))
def viewport_tap(page: Page, ratio: float, touch: bool = False) -> None:
    """Toca la ventana de lectura en una posición horizontal relativa (0 = borde izquierdo)."""
    vp = page.locator(".pdf-viewport").bounding_box()
    assert vp is not None
    x = vp["x"] + vp["width"] * ratio
    y = vp["y"] + min(vp["height"] * 0.5, 260)
    if touch:
        page.touchscreen.tap(x, y)
    else:
        page.mouse.click(x, y)


def open_panel(page: Page, button: str) -> None:
    page.locator(".reader-top").get_by_role("button", name=button, exact=True).click()
    page.wait_for_selector(".reader-sheet__panel", timeout=5000)
    page.wait_for_timeout(250)


def close_panel(page: Page) -> None:
    page.locator(".reader-sheet").get_by_role("button", name="Cerrar panel").click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    page.wait_for_timeout(200)


def radio(page: Page, group: str, name: str) -> None:
    page.get_by_role("radiogroup", name=group).get_by_role("radio", name=name, exact=True).click()


def rendered_pages(page: Page) -> list[list[int]]:
    return page.evaluate(
        "() => Array.from(document.querySelectorAll('.pdf-page canvas')).map((c) => [c.width, c.height])"
    )


def page_css_size(page: Page, index: int = 0) -> tuple[float, float]:
    box = page.evaluate(
        """(i) => {
            const el = document.querySelectorAll('.pdf-page')[i];
            if (!el) return null;
            const rect = el.getBoundingClientRect();
            return [rect.width, rect.height];
        }""",
        index,
    )
    return (box[0], box[1]) if box else (0.0, 0.0)


# --------------------------------------------------------------- escritorio ---
def test_desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    # 1. Biblioteca limpia e importación real de PDF (con texto, escaneado, protegido y dañado).
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    check(page.locator(".book-card").count() == 0, "Biblioteca vacía antes de importar (sin datos ficticios)")

    import_files(page, ["manual-de-taller.pdf", "escaneado.pdf", "protegido.pdf", "danado.pdf"])
    summary = page.locator(".import-queue__summary, .import-summary").inner_text()
    check("2 libros añadidos" in summary, f"Resumen de importación: «{summary.strip()}»")
    check("2 archivos con error" in summary, "La cola de importación informa de los dos archivos con error")
    items = [t.strip() for t in page.locator(".import-queue__item").all_inner_texts()]
    joined = "\n".join(items)
    check("Manual de taller" in joined and "Elena Prats" in joined, "El PDF con texto se añade con título y autor de sus metadatos")
    check("Recorte escaneado" in joined, "El PDF escaneado se importa con sus metadatos")
    check(
        "protegido.pdf" in joined and "protegido con contraseña" in joined,
        "El PDF con contraseña se detecta al importar y se explica",
    )
    check(
        "danado.pdf" in joined and "dañado o no es un PDF válido" in joined,
        "El PDF dañado se detecta al importar y se explica",
    )
    shot(page, "40-importar-pdf.png")
    page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)
    page.wait_for_selector(".shelf-section--all .book-card", timeout=8000)
    cards = page.locator(".shelf-section--all .book-card__title").all_inner_texts()
    check(len(cards) == 2, f"Los dos PDF válidos aparecen en la biblioteca ({cards})")
    check("Manual de taller" in cards and "Recorte escaneado" in cards, "La biblioteca muestra los títulos de los PDF")

    # 2. Ficha del PDF y apertura del lector.
    open_book_from_library(page, "Manual de taller")
    check(page.locator(".detail__title").inner_text().strip() == "Manual de taller", "La ficha muestra el título del PDF")
    detail_text = page.locator(".detail").first.inner_text()
    check("Portada tomada del archivo" in detail_text, "La ficha indica que la portada se dibujó de la primera página")
    check("PÁGINAS" in detail_text.upper() and "6" in detail_text, "La ficha muestra el número de páginas del PDF")
    check("PDF" in detail_text, "La ficha etiqueta el formato como PDF")
    shot(page, "41-ficha-pdf.png")
    read_button = page.locator(".detail__actions--primary button").first
    check(read_button.inner_text().strip() == "Leer", "El botón principal de la ficha dice «Leer»")
    read_button.click()
    page.wait_for_selector(".reader", timeout=10000)
    check("#/read/" in page.url, "Leer abre la ruta del lector")
    wait_pdf_ready(page)
    check(page.locator(".app-shell").count() == 0 and page.locator(".side-nav").count() == 0, "El lector ocupa la pantalla sin la barra lateral de la app")
    check(page.locator(".reader-top__title").inner_text().strip() == "Manual de taller", "La barra superior muestra el título del libro")
    check(page.locator(".reader-top").is_visible() and page.locator(".pdf-bottom").is_visible(), "Las barras superior e inferior están visibles al abrir")
    wait_page(page, 1)
    check(top_position(page) == "Página 1 de 6", "La barra superior indica «Página 1 de 6»")
    check(page_input(page) == "1", "El campo de página de la barra inferior muestra 1")
    check(page.locator(".pdf-bottom__page").inner_text().strip().endswith("de 6"), "La barra inferior muestra el total de páginas")
    check(page.locator(".pdf-bottom .reader-bottom__percent").inner_text().strip().endswith("%"), "La barra inferior muestra el porcentaje de avance")

    sizes = rendered_pages(page)
    check(sizes and sizes[0][0] > 0 and sizes[0][1] > 0, f"La primera página se dibuja en un lienzo real ({sizes[0] if sizes else None})")
    check(len(sizes) == 6, f"El modo continuo prepara las 6 páginas del documento ({len(sizes)})")
    canvas_css = page.evaluate(
        """() => {
            const canvas = document.querySelector('.pdf-page canvas');
            const rect = canvas.getBoundingClientRect();
            return [rect.width, rect.height];
        }"""
    )
    check(canvas_css[0] > 300 and canvas_css[1] > 400, f"El lienzo visible tiene tamaño real en pantalla ({canvas_css[0]:.0f}×{canvas_css[1]:.0f})")
    text_layer = page.evaluate("() => { const el = document.querySelector('.pdf-page .textLayer'); return el ? el.textContent : ''; }")
    check("Manual de taller" in text_layer and "Elena Prats" in text_layer, "La capa de texto contiene el texto seleccionable de la página")
    check(page.locator(".pdf-page .textLayer span").count() > 3, "La capa de texto tiene fragmentos reales de PDF.js")
    shot(page, "42-lector-pdf-escritorio.png")

    # 3. Navegación: botones, campo de página, deslizador, teclado.
    page.locator(".pdf-bottom").get_by_role("button", name="Página siguiente").click()
    wait_page(page, 2)
    check(top_position(page) == "Página 2 de 6", "«Página siguiente» avanza a la página 2")
    page.locator(".pdf-bottom").get_by_role("button", name="Página anterior").click()
    wait_page(page, 1)
    check(top_position(page) == "Página 1 de 6", "«Página anterior» vuelve a la página 1")
    page.locator(".pdf-bottom").get_by_role("button", name="Última página").click()
    wait_page(page, 6)
    check(page_input(page) == "6", "«Última página» salta a la página 6")
    page.locator(".pdf-bottom").get_by_role("button", name="Primera página").click()
    wait_page(page, 1)
    page.locator("#pdf-page-input").fill("4")
    page.locator("#pdf-page-input").press("Enter")
    wait_page(page, 4)
    check(top_position(page) == "Página 4 de 6", "Escribir 4 y pulsar Intro salta a la página 4")
    page.locator("#pdf-page-input").fill("99")
    page.locator("#pdf-page-input").press("Enter")
    wait_page(page, 6)
    check(page_input(page) == "6", "Un número mayor que el total se ajusta a la última página")
    page.locator(".pdf-bottom .reader-bottom__range").evaluate(
        """(el) => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            setter.call(el, '2');
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
        }"""
    )
    page.wait_for_timeout(600)
    wait_page(page, 2)
    check(top_position(page) == "Página 2 de 6", "El deslizador de progreso lleva a la página 2")
    page.keyboard.press("ArrowRight")
    wait_page(page, 3)
    check(top_position(page) == "Página 3 de 6", "La flecha derecha pasa a la página siguiente")
    page.keyboard.press("Home")
    wait_page(page, 1)
    check(top_position(page) == "Página 1 de 6", "Inicio vuelve a la primera página")
    page.keyboard.press("End")
    wait_page(page, 6)
    check(top_position(page) == "Página 6 de 6", "Fin salta a la última página")
    page.keyboard.press("ArrowLeft")
    wait_page(page, 5)
    check(top_position(page) == "Página 5 de 6", "La flecha izquierda vuelve a la página anterior")

    # 4. Zoom con los botones de la barra inferior.
    page.keyboard.press("Home")
    wait_page(page, 1)
    zoom0 = zoom_value(page)
    check(zoom0 > 100, f"Al abrir, «Ajustar al ancho» amplía la página para ocupar el ancho ({zoom0} %)")
    page.locator(".pdf-bottom").get_by_role("button", name="Aumentar zoom").click()
    page.wait_for_timeout(450)
    zoom1 = zoom_value(page)
    check(zoom1 == zoom0 + 10, f"Acercar sube el zoom un 10 % ({zoom0} → {zoom1})")
    page.locator(".pdf-bottom").get_by_role("button", name="Reducir zoom").click()
    page.wait_for_timeout(450)
    check(zoom_value(page) == zoom0, "Alejar devuelve el zoom al valor anterior")

    # 5. Ajustes de vista: zoom por modos, manual, rotación, disposición y restablecer.
    open_panel(page, "Ajustes de vista")
    check(page.locator(".reader-sheet__title").inner_text().strip() == "Ajustes de vista", "El panel de ajustes se abre con su título")
    check(page.locator(".reader-field__hint").count() >= 3, "Los ajustes explican cada opción")
    shot(page, "46-ajustes-pdf.png")
    radio(page, "Ajuste de zoom", "Página")
    page.wait_for_timeout(500)
    fit_page_zoom = zoom_value(page)
    fit_w, fit_h = page_css_size(page, 0)
    viewport = page.evaluate(
        "() => { const el = document.querySelector('.pdf-viewport'); return [el.clientWidth, el.clientHeight]; }"
    )
    check(fit_page_zoom < zoom0 and fit_h <= viewport[1], f"«Página» ajusta la página entera a la ventana ({fit_page_zoom} %, alto {fit_h:.0f} ≤ {viewport[1]})")
    radio(page, "Ajuste de zoom", "100 %")
    page.wait_for_timeout(500)
    check(zoom_value(page) == 100, "«100 %» dibuja la página a tamaño original")
    original_w, _ = page_css_size(page, 0)
    check(abs(original_w - 794) < 12, f"A tamaño original la página A4 mide ~794 px de ancho ({original_w:.0f})")
    radio(page, "Ajuste de zoom", "Manual")
    page.wait_for_timeout(400)
    page.get_by_role("dialog", name="Ajustes de vista").get_by_role("button", name="Aumentar zoom", exact=True).click()
    page.wait_for_timeout(450)
    manual_zoom = zoom_value(page)
    check(manual_zoom > 100, f"El zoom manual con «+» aumenta el porcentaje ({manual_zoom} %)")
    page.get_by_role("button", name="+10 %", exact=True).click()
    page.wait_for_timeout(450)
    check(zoom_value(page) == manual_zoom + 10, "El botón «+10 %» de los ajustes también aumenta el zoom")
    page.get_by_role("dialog", name="Ajustes de vista").get_by_role("button", name="Reducir zoom", exact=True).click()
    page.wait_for_timeout(450)
    check(zoom_value(page) == manual_zoom, "El botón «−» de los ajustes reduce el zoom")
    # Rotación: la página girada 90° pasa a ser más ancha que alta.
    before_rotation = page_css_size(page, 0)
    page.get_by_role("button", name="Girar a la derecha", exact=True).click()
    page.wait_for_timeout(700)
    rotated = page_css_size(page, 0)
    check(rotated[0] > rotated[1] and before_rotation[0] < before_rotation[1], f"Girar a la derecha deja la página apaisada ({rotated[0]:.0f}×{rotated[1]:.0f})")
    page.get_by_role("button", name="Girar a la izquierda", exact=True).click()
    page.wait_for_timeout(700)
    back_rotation = page_css_size(page, 0)
    check(back_rotation[0] < back_rotation[1], "Girar a la izquierda devuelve la página a vertical")
    # Disposición: página individual.
    radio(page, "Disposición de las páginas", "Página")
    page.wait_for_timeout(700)
    check(page.locator(".pdf-viewport.pdf-viewport--single").count() == 1, "«Página» activa la vista de página individual")
    check(page.locator(".pdf-slot").count() == 1, "En página individual solo hay una página montada")
    check(page.locator(".pdf-page canvas").count() == 1, "En página individual solo se dibuja la página visible")
    page.get_by_role("button", name="Restablecer ajustes de vista", exact=True).click()
    page.wait_for_timeout(800)
    check(page.locator(".pdf-slot").count() == 6, "Restablecer vuelve a la disposición continua con las 6 páginas")
    check(zoom_value(page) == zoom0, f"Restablecer devuelve el zoom inicial ({zoom_value(page)} %)")
    check(page_css_size(page, 0)[0] < page_css_size(page, 0)[1], "Restablecer quita la rotación")
    close_panel(page)

    # 6. Página individual: pasar con los laterales y con la rueda.
    open_panel(page, "Ajustes de vista")
    radio(page, "Disposición de las páginas", "Página")
    page.wait_for_timeout(600)
    close_panel(page)
    wait_page(page, 1)
    box = page.locator(".pdf-page").first.bounding_box()
    check(box is not None and box["width"] > 0, "La página individual tiene caja visible")
    if box:
        viewport_tap(page, 0.9)
        wait_page(page, 2)
        check(top_position(page) == "Página 2 de 6", "Tocar el lateral derecho en página individual pasa a la 2")
        viewport_tap(page, 0.1)
        wait_page(page, 1)
        check(top_position(page) == "Página 1 de 6", "Tocar el lateral izquierdo vuelve a la página 1")
        viewport_tap(page, 0.5)
        page.wait_for_timeout(450)
        check(page.locator(".reader-top").evaluate("el => el.classList.contains('is-hidden')"), "Tocar el centro oculta las barras")
        viewport_tap(page, 0.5)
        page.wait_for_timeout(450)
        check(page.locator(".reader-top").evaluate("el => !el.classList.contains('is-hidden')"), "Tocar el centro otra vez muestra las barras")
    # Volver a continuo para el resto de la prueba.
    open_panel(page, "Ajustes de vista")
    radio(page, "Disposición de las páginas", "Continuo")
    page.wait_for_timeout(600)
    close_panel(page)
    wait_page(page, 1)

    # 7. Enlaces internos y externos de la portada.
    page.wait_for_function("() => document.querySelectorAll('.pdf-page .pdf-link').length >= 2", timeout=8000)
    links = page.evaluate(
        "() => Array.from(document.querySelectorAll('.pdf-page .pdf-link')).map((el) => el.getAttribute('aria-label'))"
    )
    check("Ir a la página 6" in links, f"La portada detecta el enlace interno del PDF ({links})")
    check(any("example.com/taller" in (label or "") for label in links), "La portada detecta también el enlace externo")
    page.locator('.pdf-page .pdf-link[aria-label="Ir a la página 6"]').first.click()
    wait_page(page, 6)
    check(top_position(page) == "Página 6 de 6", "Pulsar el enlace interno del PDF salta a la página 6")

    # 8. Índice interno y miniaturas.
    page.keyboard.press("Home")
    wait_page(page, 1)
    open_panel(page, "Índice y miniaturas")
    check(page.locator(".reader-sheet__title").inner_text().strip() == "Navegación", "El panel de navegación se abre con su título")
    labels = [t.strip() for t in page.locator(".reader-toc__label").all_inner_texts()]
    check(len(labels) == 7, f"El índice interno tiene las 7 entradas del PDF ({len(labels)})")
    check(
        any(label.startswith("Capítulo 3. Las mareas") for label in labels)
        and any("Nota sobre la brújula" in label for label in labels),
        "El índice incluye el capítulo y el subnivel anidado",
    )
    nested = page.locator(".reader-toc__item", has_text="Nota sobre la brújula").first
    nested_style = nested.evaluate("el => getComputedStyle(el).paddingLeft")
    parent_style = page.locator(".reader-toc__item", has_text="Capítulo 1. La brújula").first.evaluate(
        "el => getComputedStyle(el).paddingLeft"
    )
    check(nested_style != parent_style, f"El subnivel se ve sangrado respecto al capítulo ({parent_style} → {nested_style})")
    active_outline = page.locator(".reader-toc__item.is-active").count()
    check(active_outline >= 1, "El índice marca la entrada activa según la página")
    shot(page, "43-indice-pdf.png")
    page.locator(".reader-toc__item", has_text="Apéndice. Tabla de faros").first.click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_page(page, 6)
    check(top_position(page) == "Página 6 de 6", "Pulsar una entrada del índice salta a su página")
    open_panel(page, "Índice y miniaturas")
    page.get_by_role("radio", name="Miniaturas", exact=True).click()
    page.wait_for_selector(".pdf-thumb", timeout=5000)
    page.wait_for_timeout(900)
    thumbs = page.locator(".pdf-thumb").count()
    check(thumbs == 6, f"La pestaña de miniaturas lista las 6 páginas ({thumbs})")
    rendered_thumbs = page.evaluate(
        "() => Array.from(document.querySelectorAll('.pdf-thumb canvas')).filter((c) => c.width > 0).length"
    )
    check(rendered_thumbs >= 1, f"Las miniaturas se dibujan de verdad ({rendered_thumbs} lienzos con contenido)")
    check(page.locator(".pdf-thumb.is-active").count() == 1, "La miniatura de la página actual está resaltada")
    shot(page, "44-miniaturas-pdf.png")
    page.locator('.pdf-thumb[aria-label="Página 2"]').click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_page(page, 2)
    check(top_position(page) == "Página 2 de 6", "Pulsar una miniatura salta a esa página")

    # 9. Búsqueda real.
    open_panel(page, "Buscar en el PDF")
    check(page.locator(".pdf-scanned-note").count() == 0, "Un PDF con texto no muestra el aviso de escaneado")
    page.locator("#pdf-search-input").fill("faro")
    page.get_by_role("button", name="Buscar", exact=True).click()
    page.wait_for_selector(".reader-results__item", timeout=15000)
    count_text = page.locator(".reader-search__count").inner_text()
    check(f"{FARO_COUNT} coincidencias" in count_text and "«faro»" in count_text, f"La búsqueda de «faro» encuentra {FARO_COUNT} coincidencias: «{count_text.strip()}»")
    result_items = page.locator(".reader-results__item").count()
    check(result_items == FARO_COUNT, f"La lista muestra las {FARO_COUNT} coincidencias ({result_items})")
    pages_hit = sorted(
        set(
            int(t.upper().split("PÁGINA")[-1].strip())
            for t in page.locator(".reader-results__chapter").all_inner_texts()
        )
    )
    check(len(pages_hit) >= 4, f"Las coincidencias se reparten por varias páginas ({pages_hit})")
    check(page.locator(".reader-results__excerpt mark").count() == FARO_COUNT, "Cada resultado resalta el texto encontrado con <mark>")
    shot(page, "45-busqueda-pdf.png")
    page.locator(".reader-results__item").first.click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    page.wait_for_timeout(700)
    check(page.locator(".pdf-searchbar").count() == 1, "Al elegir un resultado aparece la píldora de coincidencias")
    pill = page.locator(".pdf-searchbar__count").inner_text()
    check(f"1 de {FARO_COUNT}" in pill, f"La píldora indica «1 de {FARO_COUNT} coincidencias» ({pill.strip()})")
    first_hit_page = int(page_input(page))
    check(first_hit_page >= 1, f"Elegir una coincidencia salta a su página ({first_hit_page})")
    page.wait_for_function("() => document.querySelectorAll('.pdf-highlight').length > 0", timeout=8000)
    highlights = page.locator(".pdf-highlight").count()
    check(highlights >= 1, f"La página muestra resaltados reales de la búsqueda ({highlights} rectángulos)")
    check(page.locator(".pdf-highlight.is-active").count() >= 1, "La coincidencia activa se distingue del resto")
    active_style = page.locator(".pdf-highlight.is-active").first.evaluate("el => getComputedStyle(el).backgroundColor")
    normal_style = page.locator(".pdf-highlight:not(.is-active)").first.evaluate(
        "el => getComputedStyle(el).backgroundColor"
    ) if page.locator(".pdf-highlight:not(.is-active)").count() > 0 else ""
    check(active_style != normal_style or highlights == 1, "El resaltado activo tiene un color distinto al de las demás coincidencias")
    page.locator(".pdf-searchbar").get_by_role("button", name="Coincidencia siguiente").click()
    page.wait_for_timeout(700)
    check(f"2 de {FARO_COUNT}" in page.locator(".pdf-searchbar__count").inner_text(), "«Siguiente coincidencia» avanza a la 2")
    page.locator(".pdf-searchbar").get_by_role("button", name="Coincidencia anterior").click()
    page.wait_for_timeout(700)
    check(f"1 de {FARO_COUNT}" in page.locator(".pdf-searchbar__count").inner_text(), "«Anterior coincidencia» vuelve a la 1")
    page.locator(".pdf-searchbar").get_by_role("button", name="Quitar resaltado de búsqueda").click()
    page.wait_for_timeout(500)
    check(page.locator(".pdf-searchbar").count() == 0, "Cerrar la píldora quita el contador de coincidencias")
    check(page.locator(".pdf-highlight").count() == 0, "Cerrar la píldora quita también los resaltados")
    # Búsqueda sin tildes y sin resultados.
    open_panel(page, "Buscar en el PDF")
    page.locator("#pdf-search-input").fill("brujula")
    page.get_by_role("button", name="Buscar", exact=True).click()
    page.wait_for_selector(".reader-results__item", timeout=15000)
    count_text2 = page.locator(".reader-search__count").inner_text()
    check(f"{BRUJULA_COUNT} coincidencias" in count_text2, f"Buscar «brujula» sin tilde encuentra las {BRUJULA_COUNT} apariciones de «brújula»")
    page.locator("#pdf-search-input").fill("ornitorrinco")
    page.get_by_role("button", name="Buscar", exact=True).click()
    page.wait_for_function(
        "() => { const el = document.querySelector('.reader-search__count'); return el && el.textContent.includes('Sin coincidencias'); }",
        timeout=15000,
    )
    check(page.locator(".reader-results__item").count() == 0, "Una palabra que no está no inventa resultados")
    close_panel(page)

    # 10. Marcadores: añadir en la página 3, listar, saltar, editar, persistir y eliminar.
    page.locator("#pdf-page-input").fill("3")
    page.locator("#pdf-page-input").press("Enter")
    wait_page(page, 3)
    open_panel(page, "Marcadores")
    check(page.locator(".reader-empty").count() == 1, "Sin marcadores se muestra el estado vacío")
    page.locator(".reader-bm-add input[type=text]").fill("Nota de mareas")
    page.get_by_role("button", name="Añadir marcador aquí").click()
    page.wait_for_selector(".reader-bm", timeout=5000)
    page.wait_for_timeout(300)
    check(page.locator(".reader-bm").count() == 1, "El marcador aparece en la lista")
    bm_text = page.locator(".reader-bm").first.inner_text()
    check("Nota de mareas" in bm_text and "Página 3 de 6" in bm_text, "El marcador guarda el título y la página")
    shot(page, "47-marcadores-pdf.png")
    page.locator(".reader-bm").first.get_by_role("button", name="Ir", exact=True).click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_page(page, 3)
    check(top_position(page) == "Página 3 de 6", "El botón «Ir» del marcador lleva a su página")
    open_panel(page, "Marcadores")
    page.get_by_role("button", name="Editar título de «Nota de mareas»").click()
    page.locator(".reader-bm-edit input[type=text]").fill("Mareas revisadas")
    page.get_by_role("button", name="Guardar título").click()
    page.wait_for_timeout(500)
    check("Mareas revisadas" in page.locator(".reader-bm").first.inner_text(), "El título del marcador se puede editar")
    close_panel(page)

    # 11. Progreso persistente: recargar y seguir en la página 3; ficha y biblioteca lo reflejan.
    settle(page, 900)
    page.reload(wait_until="networkidle")
    wait_pdf_ready(page)
    wait_page(page, 3)
    check(top_position(page) == "Página 3 de 6", "Tras recargar, el lector reabre en la página 3 guardada")
    open_panel(page, "Marcadores")
    check(page.locator(".reader-bm").count() == 1 and "Mareas revisadas" in page.locator(".reader-bm").first.inner_text(), "El marcador persiste tras recargar")
    page.get_by_role("button", name="Eliminar marcador «Mareas revisadas»").click()
    page.wait_for_timeout(500)
    check(page.locator(".reader-bm").count() == 0 and page.locator(".reader-empty").count() == 1, "Eliminar el marcador lo quita de la lista")
    close_panel(page)
    # Avanzar a la página 4, esperar el guardado y volver a la ficha.
    page.locator("#pdf-page-input").fill("4")
    page.locator("#pdf-page-input").press("Enter")
    wait_page(page, 4)
    settle(page, 900)
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro").click()
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(500)
    detail_text = page.locator(".detail").first.inner_text()
    check("Último punto: Página 4 de 6" in detail_text, "La ficha muestra el último punto leído del PDF")
    detail_flat = " ".join(detail_text.split())
    check("67 %" in detail_flat or "66,7 %" in detail_flat, f"La ficha refleja el porcentaje leído del PDF ({detail_flat[-80:]})")
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=8000)
    card_text = ""
    cards = page.locator(".shelf-section--all .book-card")
    for index in range(cards.count()):
        if cards.nth(index).locator(".book-card__title").inner_text().strip() == "Manual de taller":
            card_text = cards.nth(index).inner_text()
    check("Leyendo" in card_text or "67" in card_text, f"La biblioteca refleja el progreso del PDF ({card_text.replace(chr(10), ' · ')[:120]})")

    # 12. PDF escaneado: se abre, se ve y la búsqueda avisa sin inventar resultados.
    open_book_from_library(page, "Recorte escaneado")
    check(page.locator(".detail__title").inner_text().strip() == "Recorte escaneado", "La ficha del PDF escaneado se abre")
    page.locator(".detail__actions--primary button").first.click()
    page.wait_for_selector(".reader", timeout=10000)
    wait_pdf_ready(page)
    check(page.locator(".reader-top__title").inner_text().strip() == "Recorte escaneado", "El lector abre el PDF escaneado")
    scan_sizes = rendered_pages(page)
    check(scan_sizes and scan_sizes[0][0] > 0, f"El PDF escaneado se dibuja en el lienzo ({scan_sizes[0] if scan_sizes else None})")
    scan_text = page.evaluate("() => { const el = document.querySelector('.pdf-page .textLayer'); return el ? el.textContent.trim() : ''; }")
    check(scan_text == "", "El PDF escaneado no tiene capa de texto (no hay texto inventado)")
    open_panel(page, "Buscar en el PDF")
    note = page.locator(".pdf-scanned-note")
    check(note.count() == 1, "El panel de búsqueda muestra el aviso de PDF escaneado")
    note_text = note.inner_text() if note.count() else ""
    check("no tiene texto seleccionable" in note_text and "no hace OCR" in note_text, f"Aviso honesto: «{note_text.strip()[:120]}…»")
    check(page.locator("#pdf-search-input").is_disabled(), "El campo de búsqueda queda desactivado en un PDF escaneado")
    check(page.locator(".reader-results__item").count() == 0, "No se muestran resultados falsos")
    shot(page, "48-escaneado-pdf.png")
    close_panel(page)

    # 13. Quitar el libro escaneado desde la ficha: el diálogo habla de su archivo PDF.
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro").click()
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(400)
    remove_button = page.locator(".detail").get_by_role("button", name="Quitar de la biblioteca")
    if remove_button.count() == 0:
        remove_button = page.locator(".detail").get_by_role("button", name="Quitar libro")
    remove_button.first.click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    dialog_text = page.locator("[role=dialog]").inner_text()
    check("archivo PDF guardado" in dialog_text, "El diálogo de borrado menciona el archivo PDF guardado")
    page.locator("[role=dialog]").get_by_role("button", name="Cancelar").click()
    page.wait_for_timeout(300)

    # 14. El EPUB sigue funcionando con su propio lector.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=8000)
    import_files(page, ["cuaderno-de-faros.epub"])
    page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)
    page.wait_for_selector(".shelf-section--all .book-card", timeout=8000)
    open_book_from_library(page, "Cuaderno de faros")
    page.locator(".detail__actions--primary button").first.click()
    page.wait_for_selector(".reader", timeout=10000)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=30000)
    page.wait_for_selector(".reader__stage iframe", timeout=30000)
    page.wait_for_timeout(1200)
    check(page.locator(".reader.pdf-reader").count() == 0, "Un EPUB se abre con el lector EPUB, no con el de PDF")
    epub_text = page.evaluate(
        """() => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            return doc && doc.body ? doc.body.innerText : '';
        }"""
    )
    check("La costa amaneció cubierta por una niebla espesa" in epub_text, "El texto real del EPUB sigue mostrándose en su iframe")

    check(len(errors) == 0, f"Sin errores de consola en escritorio ({errors[:2]})")
    context.close()


# -------------------------------------------------------------------- móvil ---
def test_mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 ==")
    context = browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    import_files(page, ["manual-de-taller.pdf", "escaneado.pdf"])
    summary = page.locator(".import-queue__summary, .import-summary").inner_text()
    check("2 libros añadidos" in summary, f"En móvil se importan los dos PDF: «{summary.strip()}»")
    page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)
    page.wait_for_selector(".shelf-section--all .book-card", timeout=8000)
    open_book_from_library(page, "Manual de taller")
    page.locator(".detail__actions--primary button").first.click()
    page.wait_for_selector(".reader", timeout=10000)
    wait_pdf_ready(page)
    wait_page(page, 1)
    check(page.locator(".reader-top").is_visible(), "En móvil se ve la barra superior del lector PDF")
    check(page.locator(".pdf-bottom").is_visible(), "En móvil se ve la barra inferior del lector PDF")
    check(page.locator(".reader-top__title").inner_text().strip() == "Manual de taller", "La barra superior muestra el título en móvil")
    overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
    check(overflow <= 1, f"La pantalla del lector no desborda en horizontal ({overflow} px)")
    canvas_box = page.evaluate(
        """() => {
            const canvas = document.querySelector('.pdf-page canvas');
            const rect = canvas.getBoundingClientRect();
            return [rect.left, rect.right, rect.width, window.innerWidth];
        }"""
    )
    check(canvas_box[0] >= -1 and canvas_box[1] <= canvas_box[3] + 1, f"La página ajustada al ancho cabe en la pantalla ({canvas_box[2]:.0f} px de {canvas_box[3]} px)")
    check(zoom_value(page) <= 130, f"En móvil «Ajustar al ancho» deja un zoom razonable ({zoom_value(page)} %)")
    page.locator(".pdf-bottom").get_by_role("button", name="Página siguiente").tap()
    wait_page(page, 2)
    check(top_position(page) == "Página 2 de 6", "En móvil el botón de página siguiente avanza a la 2")
    # Búsqueda en móvil.
    open_panel(page, "Buscar en el PDF")
    page.locator("#pdf-search-input").fill("brújula")
    page.get_by_role("button", name="Buscar", exact=True).tap()
    page.wait_for_selector(".reader-results__item", timeout=15000)
    check(f"{BRUJULA_COUNT} coincidencias" in page.locator(".reader-search__count").inner_text(), "La búsqueda funciona en móvil")
    page.locator(".reader-results__item").first.tap()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    page.wait_for_timeout(800)
    pill_box = page.locator(".pdf-searchbar").bounding_box()
    check(pill_box is not None and pill_box["x"] >= 0 and pill_box["x"] + pill_box["width"] <= MOBILE["width"] + 1, "La píldora de coincidencias cabe en la pantalla del móvil")
    page.wait_for_function("() => document.querySelectorAll('.pdf-highlight').length > 0", timeout=8000)
    check(page.locator(".pdf-highlight").count() >= 1, "La coincidencia se resalta en la página también en móvil")
    shot(page, "50-busqueda-pdf-movil.png")
    page.locator(".pdf-searchbar").get_by_role("button", name="Quitar resaltado de búsqueda").tap()
    page.wait_for_timeout(400)
    # Ajustes y página individual en móvil.
    open_panel(page, "Ajustes de vista")
    sheet_box = page.locator(".reader-sheet__panel").bounding_box()
    check(sheet_box is not None and sheet_box["width"] <= MOBILE["width"] + 1, "Los ajustes se abren como hoja inferior que cabe en el móvil")
    radio(page, "Disposición de las páginas", "Página")
    page.wait_for_timeout(700)
    shot(page, "49-ajustes-pdf-movil.png")
    close_panel(page)
    check(page.locator(".pdf-viewport--single").count() == 1, "En móvil se activa la página individual")
    box = page.locator(".pdf-page").first.bounding_box()
    check(box is not None and box["width"] <= MOBILE["width"] + 1, "En página individual la página cabe en el ancho del móvil")
    current = int(page_input(page))
    if box:
        viewport_tap(page, 0.88, touch=True)
        page.wait_for_timeout(500)
        if current < 6:
            wait_page(page, current + 1)
            check(top_position(page) == f"Página {current + 1} de 6", "Tocar el lateral derecho en móvil pasa de página")
    # Miniaturas en móvil.
    open_panel(page, "Índice y miniaturas")
    page.get_by_role("radio", name="Miniaturas", exact=True).tap()
    page.wait_for_selector(".pdf-thumb", timeout=5000)
    page.wait_for_timeout(900)
    check(page.locator(".pdf-thumb").count() == 6, "Las miniaturas también se listan en móvil")
    grid_overflow = page.evaluate(
        """() => {
            const grid = document.querySelector('.pdf-thumbs');
            return grid ? grid.scrollWidth - grid.clientWidth : 0;
        }"""
    )
    check(grid_overflow <= 1, f"La rejilla de miniaturas no desborda en móvil ({grid_overflow} px)")
    shot(page, "51-miniaturas-pdf-movil.png")
    page.locator('.pdf-thumb[aria-label="Página 1"]').tap()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_page(page, 1)
    check(top_position(page) == "Página 1 de 6", "Tocar una miniatura en móvil salta a su página")
    check(len(errors) == 0, f"Sin errores de consola en móvil ({errors[:2]})")
    context.close()


def main() -> int:
    print(f"Pliego · E2E del lector PDF · {BASE_URL}")
    for name in ("manual-de-taller.pdf", "escaneado.pdf", "protegido.pdf", "danado.pdf", "cuaderno-de-faros.epub"):
        if not (FIX / name).exists():
            print(f"Falta el archivo de prueba {name}. Ejecuta: python3 tests/fixtures/make_pdfs.py && python3 tests/fixtures/make_epubs.py")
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
