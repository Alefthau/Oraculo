#!/usr/bin/env python3
"""
Prueba E2E del lector EPUB real de Pliego (Fase 4).
Importa los EPUB de `tests/fixtures/` (generados con make_epubs.py) por la interfaz
real de «Añadir libros» y recorre el lector con Chromium (Playwright para Python):
  * importación real a IndexedDB, duplicados y archivos con error;
  * apertura desde la ficha (Leer), contenido real dentro del iframe de EPUB.js;
  * índice real (incluido subcapítulo y #ancla), capítulo anterior/siguiente;
  * tipografía, tamaño, interlineado, tema, justificado y disposición vertical;
  * marcadores con título, salto y persistencia tras recargar;
  * búsqueda con resultados, salto y resaltado temporal;
  * progreso guardado y recuperado, indicador en ficha y biblioteca;
  * errores claros (archivo ausente, libro inexistente) con vuelta a la biblioteca;
  * EPUB sin índice (índice sintético) y EPUB2 con NCX;
  * escritorio 1440x900 y móvil 390x844, sin errores de consola.
Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/reader.py
Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import os
import re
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


# ---------------------------------------------------------------- lector ---
def frame(page: Page):
    return page.frame_locator(".reader__stage iframe")
def frame_style(page: Page, selector: str, prop: str):
    """Lee un estilo del capítulo desde el documento padre (mismo origen).

    Se evita evaluar JavaScript dentro del iframe: Playwright lo hace en un mundo
    aislado que Chromium bloquea en iframes con sandbox, y eso deja errores de
    consola que no vienen de la aplicación.
    """
    return page.evaluate(
        """([selector, prop]) => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            const el = doc && doc.querySelector(selector);
            return el ? getComputedStyle(el)[prop] : null;
        }""",
        [selector, prop],
    )


def frame_count(page: Page, selector: str) -> int:
    return page.evaluate(
        """(sel) => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            return doc ? doc.querySelectorAll(sel).length : 0;
        }""",
        selector,
    )
def body_text(page: Page) -> str:
    return frame(page).locator("body").inner_text()


def wait_reader(page: Page, timeout: int = 30000) -> None:
    """Espera a que el lector termine de abrir y el iframe tenga contenido."""
    page.wait_for_selector(".reader .reader-top", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    frame(page).locator("body").wait_for(timeout=timeout)
    page.wait_for_timeout(500)


def wait_text(page: Page, text: str, timeout: int = 15000) -> None:
    frame(page).locator("body", has_text=text).wait_for(timeout=timeout)


def open_panel(page: Page, button: str, selector: str = ".reader-sheet__panel") -> None:
    page.locator(".reader-top").get_by_role("button", name=button, exact=True).click()
    page.wait_for_selector(selector, timeout=5000)
    page.wait_for_timeout(250)


def close_panel(page: Page) -> None:
    page.locator(".reader-sheet").get_by_role("button", name="Cerrar panel").click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    page.wait_for_timeout(200)


def radio(page: Page, group: str, name: str) -> None:
    page.get_by_role("radiogroup", name=group).get_by_role("radio", name=name, exact=True).click()


def open_book_from_library(page: Page, title: str) -> None:
    """Abre la ficha de un libro desde la biblioteca (título exacto)."""
    cards = page.locator(".shelf-section--all .book-card")
    for index in range(cards.count()):
        card = cards.nth(index)
        if card.locator(".book-card__title").inner_text().strip() == title:
            card.locator(".book-card__link").click()
            break
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(300)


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


# ---------------------------------------------------------------- pruebas ---
def test_desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    # 1. Biblioteca limpia e importación real.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    check(page.locator(".book-card").count() == 0, "Biblioteca vacía antes de importar (sin datos ficticios)")

    import_files(
        page,
        ["cuaderno-de-faros.epub", "epub2-con-ncx.epub", "sin-indice.epub"],
    )
    summary = page.locator(".import-queue__summary, .import-summary").inner_text()
    check("3 libros añadidos" in summary, f"Resumen de importación: «{summary.strip()}»")
    queue_items = page.locator(".import-queue__item, .import-item").count()
    check(queue_items >= 3, "La cola de importación muestra los tres archivos")
    shot(page, "30-importar-epub.png")
    page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)
    page.wait_for_selector(".shelf-section--all .book-card", timeout=8000)
    check(page.locator(".shelf-section--all .book-card").count() == 3, "Los tres EPUB importados aparecen en la biblioteca")
    titles = page.locator(".shelf-section--all .book-card__title").all_inner_texts()
    check("Cuaderno de faros" in titles, "La biblioteca muestra el título leído del EPUB")

    # 2. Duplicados y archivos con error en una segunda importación.
    import_files(
        page,
        [
            "cuaderno-de-faros.epub",
            "epub2-con-ncx.epub",
            "sin-indice.epub",
            "danado.epub",
            "sin-contenido.epub",
        ],
    )
    summary2 = page.locator(".import-queue__summary, .import-summary").inner_text()
    check("3 duplicados omitidos" in summary2, f"Los duplicados se detectan: «{summary2.strip()}»")
    check("2 archivos con error" in summary2 or "2 con error" in summary2, "Los EPUB dañado y vacío se rechazan con error")
    check(page.locator(".import-queue__item.is-error, .import-item.is-error").count() == 2, "La cola marca los dos archivos con error")
    shot(page, "31-importar-duplicados-errores.png")
    page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)
    check(page.locator(".shelf-section--all .book-card").count() == 3, "Los archivos con error no crean fichas en la biblioteca")

    # 3. Ficha y apertura del lector.
    open_book_from_library(page, "Cuaderno de faros")
    check(page.locator(".detail__title").inner_text().strip() == "Cuaderno de faros", "La ficha muestra el libro importado")
    caption = page.locator(".detail__cover-caption").inner_text()
    check("Portada tomada del archivo" in caption, "La ficha indica que la portada viene del EPUB")
    check("Marta Salgado" in page.locator(".detail__author").inner_text(), "La ficha muestra la autora leída de los metadatos")
    read_button = page.locator(".detail__actions--primary button").first
    check(read_button.inner_text().strip() == "Leer", "El botón principal de la ficha dice «Leer»")
    read_button.click()
    page.wait_for_selector(".reader", timeout=10000)
    check("#/read/" in page.url, "Leer abre la ruta del lector")
    wait_reader(page)
    check(page.locator(".app-shell").count() == 0 and page.locator(".side-nav").count() == 0, "El lector ocupa la pantalla sin la barra lateral de la app")
    check(page.locator(".reader-top__title").inner_text().strip() == "Cuaderno de faros", "La barra superior muestra el título del libro")
    text = body_text(page)
    check("La costa amaneció cubierta por una niebla espesa" in text, "El iframe muestra el texto real del primer capítulo")
    check(page.locator(".reader__stage iframe").count() == 1, "El contenido se renderiza en el iframe de EPUB.js")
    check(page.locator(".reader-top").is_visible() and page.locator(".reader-bottom").is_visible(), "Las barras superior e inferior están visibles al abrir")
    check("I. La luz del norte" in page.locator(".reader-top__chapter").inner_text(), "La barra superior muestra el capítulo actual")
    percent_text = page.locator(".reader-bottom__percent").inner_text()
    check(percent_text.strip().endswith("%"), f"La barra inferior muestra el porcentaje ({percent_text.strip()})")
    shot(page, "32-lector-escritorio.png")

    # 4. Índice real: subcapítulo, salto y capítulo activo.
    open_panel(page, "Índice")
    entries = page.locator(".reader-toc__item")
    labels = [t.strip() for t in page.locator(".reader-toc__label").all_inner_texts()]
    check(len(labels) == 5, f"El índice tiene las 5 entradas del nav ({len(labels)})")
    check("Diario de a bordo" in labels, "El índice incluye el subcapítulo anidado")
    check(page.locator(".reader-toc__item.is-active").count() >= 1, "El índice marca el capítulo activo")
    shot(page, "33-lector-indice.png")
    entries.filter(has_text="III. Noche de tormenta").first.click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_text(page, "Noche de tormenta")
    page.wait_for_timeout(500)
    check("III. Noche de tormenta" in page.locator(".reader-top__chapter").inner_text(), "Al elegir un capítulo del índice se salta a él")
    check("III. Noche de tormenta" in page.locator(".reader-bottom__chapter").inner_text(), "La barra inferior muestra el capítulo elegido")
    text = body_text(page)
    check("Diario de a bordo" in text and "destello intermitente" in text, "El capítulo III muestra su texto, encabezado y blockquote")
    border = frame_style(page, "blockquote", "borderLeftWidth")
    check(border not in (None, "0px"), "El blockquote del EPUB conserva su estilo")

    # Subcapítulo con ancla (#diario).
    open_panel(page, "Índice")
    page.locator(".reader-toc__item", has_text="Diario de a bordo").first.click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_text(page, "Diario de a bordo")
    page.wait_for_timeout(400)
    check("III. Noche de tormenta" in page.locator(".reader-top__chapter").inner_text(), "La entrada anidada con #ancla mantiene el capítulo III como activo")
    check("Diario de a bordo" in body_text(page), "El subcapítulo enlazado con #ancla está en la misma sección y se muestra")

    # 5. Capítulo anterior / siguiente.
    page.locator(".reader-bottom").get_by_role("button", name="Capítulo anterior", exact=True).click()
    wait_text(page, "El mapa de corrientes")
    page.wait_for_timeout(600)
    check("II. El mapa de corrientes" in page.locator(".reader-top__chapter").inner_text(), "«Capítulo anterior» va al capítulo II")
    page.locator(".reader-bottom").get_by_role("button", name="Capítulo siguiente", exact=True).click()
    wait_text(page, "Noche de tormenta")
    page.wait_for_timeout(600)
    check("III. Noche de tormenta" in page.locator(".reader-top__chapter").inner_text(), "«Capítulo siguiente» avanza al capítulo III")
    page.locator(".reader-bottom").get_by_role("button", name="Capítulo siguiente", exact=True).click()
    wait_text(page, "El regreso")
    page.wait_for_timeout(600)
    check("IV. El regreso" in page.locator(".reader-top__chapter").inner_text(), "«Capítulo siguiente» avanza al capítulo IV")
    page.locator(".reader-bottom").get_by_role("button", name="Capítulo anterior", exact=True).click()
    wait_text(page, "Noche de tormenta")
    page.wait_for_timeout(600)
    check("III. Noche de tormenta" in page.locator(".reader-top__chapter").inner_text(), "«Capítulo anterior» desde el IV vuelve al inicio del capítulo III")

    # 6. Opciones de lectura: tamaño, tipografía, interlineado, tema, justificado.
    open_panel(page, "Opciones de lectura")
    check(page.locator(".reader-settings").is_visible(), "El panel de opciones de lectura se abre")
    font_before = frame_style(page, "html", "fontSize")
    check(font_before == "19px", f"Tamaño de letra inicial de 19 px ({font_before})")
    page.get_by_role("button", name="Aumentar tamaño de letra", exact=True).click()
    page.get_by_role("button", name="Aumentar tamaño de letra", exact=True).click()
    page.wait_for_timeout(900)
    font_after = frame_style(page, "html", "fontSize")
    check(font_after == "21px", f"A+ dos veces sube el texto del EPUB a 21 px ({font_after})")
    page.get_by_role("button", name="Reducir tamaño de letra", exact=True).click()
    page.wait_for_timeout(700)
    font_mid = frame_style(page, "html", "fontSize")
    check(font_mid == "20px", f"A− baja el texto a 20 px ({font_mid})")

    radio(page, "Tipografía", "Hyperlegible")
    page.wait_for_timeout(800)
    family = frame_style(page, "body", "fontFamily")
    check("Atkinson" in family, "La tipografía Hyperlegible (Atkinson) se aplica dentro del EPUB")
    radio(page, "Tipografía", "Mono")
    page.wait_for_timeout(700)
    family_mono = frame_style(page, "body", "fontFamily")
    check("mono" in family_mono.lower(), "La tipografía monoespaciada se aplica dentro del EPUB")
    radio(page, "Tipografía", "Serif")
    page.wait_for_timeout(600)

    radio(page, "Interlineado", "Amplio")
    page.wait_for_timeout(800)
    line_height = float(frame_style(page, "body", "lineHeight")[:-2])
    check(abs(line_height - 20 * 1.9) < 1.5, f"Interlineado amplio: {line_height:.1f} px para 20 px de letra")
    radio(page, "Interlineado", "Normal")
    page.wait_for_timeout(600)
    line_normal = float(frame_style(page, "body", "lineHeight")[:-2])
    check(abs(line_normal - 20 * 1.65) < 1.5, f"Interlineado normal: {line_normal:.1f} px")

    radio(page, "Márgenes", "Amplios")
    page.wait_for_timeout(500)
    margin_wide = page.locator(".reader__viewport").evaluate("el => getComputedStyle(el).paddingLeft")
    radio(page, "Márgenes", "Estrechos")
    page.wait_for_timeout(500)
    margin_narrow = page.locator(".reader__viewport").evaluate("el => getComputedStyle(el).paddingLeft")
    check(margin_wide != margin_narrow and float(margin_wide[:-2]) > float(margin_narrow[:-2]), f"Márgenes: amplios {margin_wide} > estrechos {margin_narrow}")
    radio(page, "Márgenes", "Medios")
    page.wait_for_timeout(400)

    page.get_by_role("switch", name="Texto justificado").click()
    page.wait_for_timeout(700)
    align = frame_style(page, "body", "textAlign")
    check(align == "justify", "El texto justificado se aplica dentro del EPUB")
    page.get_by_role("switch", name="Texto justificado").click()
    page.wait_for_timeout(600)

    paper_light = frame_style(page, "body", "backgroundColor")
    radio(page, "Tema de lectura", "Sepia")
    page.wait_for_timeout(900)
    paper_sepia = frame_style(page, "body", "backgroundColor")
    check(paper_sepia != paper_light and paper_sepia == "rgb(248, 239, 221)", f"El tema Sepia cambia el fondo del área de lectura ({paper_sepia})")
    shot(page, "34-lector-ajustes-sepia.png")
    radio(page, "Tema de lectura", "Oscuro")
    page.wait_for_timeout(900)
    paper_dark = frame_style(page, "body", "backgroundColor")
    check(paper_dark == "rgb(24, 29, 27)", f"El tema Oscuro cambia el fondo del área de lectura ({paper_dark})")
    ink_dark = frame_style(page, "body", "color")
    check(ink_dark == "rgb(231, 227, 217)", f"El texto del tema Oscuro es claro ({ink_dark})")
    reader_bg = page.locator(".reader").evaluate("el => getComputedStyle(el).backgroundColor")
    check(reader_bg == paper_dark, "El fondo del lector acompaña al tema elegido")
    shot(page, "35-lector-ajustes-oscuro.png")
    radio(page, "Tema de lectura", "Claro")
    page.wait_for_timeout(800)

    # 7. Disposición vertical (scrolled) y vuelta a paginado.
    radio(page, "Disposición del texto", "Vertical")
    page.wait_for_timeout(1000)
    page_label = page.locator(".reader-bottom__page").inner_text()
    check("Lectura vertical" in page_label, "La disposición vertical se indica en la barra inferior")
    wait_text(page, "Noche de tormenta")
    overflow = page.locator(".reader__stage .epub-container").first.evaluate("el => getComputedStyle(el).overflowY")
    check(overflow in ("auto", "scroll"), f"El contenedor vertical tiene desplazamiento propio ({overflow})")
    shot(page, "36-lector-vertical.png")
    radio(page, "Disposición del texto", "Paginado")
    page.wait_for_timeout(1200)
    page_label = page.locator(".reader-bottom__page").inner_text()
    check("Página" in page_label, f"Al volver a paginado se muestra «Página … de …» ({page_label.strip()})")

    # 8. Restablecer ajustes de lectura y cerrar el panel.
    page.get_by_role("button", name="Restablecer ajustes de lectura").click()
    page.wait_for_timeout(1000)
    font_reset = frame_style(page, "html", "fontSize")
    check(font_reset == "19px", "Restablecer devuelve el tamaño a 19 px")
    close_panel(page)
    settle(page)

    # 9. Marcadores: añadir con título, salir, volver con «Ir», persistir tras recargar.
    wait_text(page, "Noche de tormenta")
    open_panel(page, "Marcadores")
    page.locator("#reader-bm-title").fill("Tormenta")
    page.get_by_role("button", name="Añadir marcador aquí").click()
    page.wait_for_selector(".reader-bm", timeout=5000)
    page.wait_for_timeout(300)
    bm_title = page.locator(".reader-bm__title").first.inner_text()
    check(bm_title.strip() == "Tormenta", "El marcador guarda el título indicado")
    bm_meta = page.locator(".reader-bm__meta").first.inner_text()
    check("Noche de tormenta" in bm_meta, "El marcador guarda el capítulo")
    check("Ya tienes un marcador en esta posición" in page.locator(".reader-bm-panel").inner_text(), "Se avisa de que ya hay un marcador en la posición actual")
    shot(page, "37-lector-marcadores.png")
    close_panel(page)
    settle(page)

    # Ir a otro capítulo y volver al marcador.
    open_panel(page, "Índice")
    page.locator(".reader-toc__item", has_text="I. La luz del norte").first.click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_text(page, "La costa amaneció")
    page.wait_for_timeout(400)
    open_panel(page, "Marcadores")
    page.locator(".reader-bm").get_by_role("button", name="Ir", exact=True).click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_text(page, "Noche de tormenta")
    page.wait_for_timeout(600)
    check("III. Noche de tormenta" in page.locator(".reader-top__chapter").inner_text(), "«Ir» lleva de vuelta a la posición del marcador")

    # 10. Progreso: guardar y recuperar tras recargar.
    page.wait_for_timeout(2200)  # espera el guardado con retardo
    mirror = page.evaluate(
        "() => Object.keys(localStorage).filter((k) => k.startsWith('folio.reader.progress.')).map((k) => localStorage.getItem(k))"
    )
    check(len(mirror) == 1 and "locator" in mirror[0], "El progreso se refleja en el espejo local con su locator")
    page.reload(wait_until="networkidle")
    wait_reader(page)
    wait_text(page, "Noche de tormenta")
    check("III. Noche de tormenta" in page.locator(".reader-top__chapter").inner_text(), "Al recargar, el lector recupera el capítulo donde estabas")
    percent_resumed = page.locator(".reader-bottom__percent").inner_text().strip()
    check(percent_resumed not in ("", "0 %"), f"Al recargar, el porcentaje recuperado no es cero ({percent_resumed})")
    open_panel(page, "Marcadores")
    check(page.locator(".reader-bm__title").first.inner_text().strip() == "Tormenta", "El marcador persiste tras recargar")
    close_panel(page)

    # 11. Búsqueda con salto y resaltado temporal.
    open_panel(page, "Buscar en el libro", ".reader-search")
    page.locator("#reader-search-input").fill("carta de corrientes")
    page.get_by_role("button", name="Buscar", exact=True).click()
    page.wait_for_selector(".reader-results__item", timeout=20000)
    results = page.locator(".reader-results__item")
    count = results.count()
    check(count >= 1, f"La búsqueda «carta de corrientes» encuentra resultados ({count})")
    first = results.first.inner_text()
    check("mapa de corrientes" in first.lower(), "Cada resultado indica su capítulo")
    check("carta de corrientes" in first.lower(), "El resultado muestra el texto encontrado")
    check(page.locator(".reader-results mark").count() >= 1, "La coincidencia se destaca en el resultado")
    shot(page, "38-lector-busqueda.png")
    results.first.click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_text(page, "carta de corrientes")
    page.wait_for_timeout(700)
    check("II. El mapa de corrientes" in page.locator(".reader-top__chapter").inner_text(), "Al pulsar un resultado se salta al capítulo de la coincidencia")
    check(frame_count(page, "em") >= 1 and frame_count(page, "strong") >= 1, "Cursivas y negritas del EPUB se renderizan")
    check(frame_count(page, "img") >= 1, "La imagen del EPUB se carga dentro del capítulo")
    check(frame_count(page, "a") >= 1 and frame_count(page, "ul li") >= 2, "El enlace y la lista del EPUB se conservan")
    highlighted = page.locator(".reader__stage .pliego-search-highlight").count()
    check(highlighted >= 1, f"La coincidencia se resalta temporalmente en el texto ({highlighted})")
    shot(page, "39-lector-busqueda-resaltada.png")
    page.wait_for_timeout(6500)
    check(page.locator(".reader__stage .pliego-search-highlight").count() == 0, "El resaltado temporal desaparece pasados unos segundos")

    # Búsqueda sin resultados.
    open_panel(page, "Buscar en el libro", ".reader-search")
    page.locator("#reader-search-input").fill("ornitorrinco")
    page.get_by_role("button", name="Buscar", exact=True).click()
    page.wait_for_function("() => !document.querySelector('.reader-search__progress')", timeout=20000)
    page.wait_for_timeout(300)
    search_text = page.locator(".reader-search").inner_text()
    check("ornitorrinco" in search_text and page.locator(".reader-results__item").count() == 0, "Una búsqueda sin coincidencias lo indica sin resultados")
    close_panel(page)

    # 12. Volver a la ficha y comprobar el indicador de progreso.
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro").click()
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(500)
    check("#/book/" in page.url, "Volver lleva a la ficha del libro")
    check(page.locator(".detail__actions--primary button").first.inner_text().strip() == "Seguir leyendo", "La ficha cambia el botón a «Seguir leyendo»")
    ring = page.locator(".progress-card__ring-value").inner_text()
    check(any(ch.isdigit() for ch in ring) and ring.strip() != "0", f"La ficha muestra el progreso actualizado ({ring.strip()})")
    check(page.locator(".progress-card__state").inner_text().strip() == "Leyendo", "El estado del libro pasa a «Leyendo»")
    meta = page.locator(".progress-card__meta").inner_text()
    check("II. El mapa de corrientes" in meta, "La ficha muestra el capítulo donde se dejó la lectura")

    # 13. Biblioteca: indicador de progreso en la tarjeta y acceso directo.
    page.locator(".side-nav a").first.click()
    page.wait_for_selector(".shelf-section--all .book-card", timeout=6000)
    page.wait_for_timeout(400)
    card = page.locator(".shelf-section--all .book-card").filter(
        has=page.locator(".book-card__title", has_text=re.compile(r"^Cuaderno de faros$"))
    ).first
    check(card.locator(".book-card__progress").count() == 1, "La tarjeta de la biblioteca muestra el indicador de progreso")
    card_percent = card.locator(".book-card__percent").inner_text()
    check(card_percent.strip() != "0 %", f"El porcentaje de la tarjeta es el guardado ({card_percent.strip()})")

    # 14. EPUB sin índice: se abre con índice sintético.
    open_book_from_library(page, "Cuaderno sin índice")
    page.locator(".detail__actions--primary button").first.click()
    wait_reader(page)
    wait_text(page, "Sección primera")
    check("Cuaderno sin índice" in page.locator(".reader-top__title").inner_text(), "El EPUB sin nav se abre en el lector")
    open_panel(page, "Índice")
    toc_text = page.locator(".reader-sheet__panel").inner_text()
    check("no incluye un índice propio" in toc_text, "Se avisa de que el índice es sintético")
    check(page.locator(".reader-toc__item").count() == 3, "El índice sintético lista las tres secciones")
    close_panel(page)

    # 15. EPUB2 con NCX.
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro").click()
    page.wait_for_selector(".detail__title", timeout=8000)
    page.locator(".side-nav a").first.click()
    page.wait_for_selector(".shelf-section--all .book-card", timeout=6000)
    open_book_from_library(page, "Cuaderno de faros · edición antigua")
    page.locator(".detail__actions--primary button").first.click()
    wait_reader(page)
    wait_text(page, "Capítulo primero")
    check("edición antigua" in page.locator(".reader-top__title").inner_text(), "El EPUB2 (NCX) se abre en el lector")
    open_panel(page, "Índice")
    labels2 = [t.strip() for t in page.locator(".reader-toc__label").all_inner_texts()]
    check("Capítulo primero" in labels2 and "Capítulo segundo" in labels2, f"El índice NCX del EPUB2 se lee ({labels2})")
    page.locator(".reader-toc__item", has_text="Capítulo segundo").first.click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_text(page, "Desde lo alto se veía el puerto entero")
    check("Capítulo segundo" in page.locator(".reader-top__chapter").inner_text(), "El índice NCX navega al segundo capítulo")

    # 16. Errores claros: libro inexistente y archivo ausente.
    page.goto(f"{BASE_URL}#/read/no-existe", wait_until="domcontentloaded")
    page.wait_for_selector(".reader-error", timeout=10000)
    error_text = page.locator(".reader-error").inner_text()
    check("Este libro ya no está en tu biblioteca" in error_text, "Un id inexistente muestra el error de libro no encontrado")
    check(page.get_by_role("button", name="Volver a la biblioteca").is_visible(), "El error ofrece volver a la biblioteca")
    shot(page, "40-lector-error-libro.png")
    page.get_by_role("button", name="Volver a la biblioteca").click()
    page.wait_for_selector(".shelf-section--all .book-card", timeout=8000)
    check("#/read/" not in page.url and page.locator(".shelf-section--all .book-card").count() >= 1, "El botón del error vuelve a la biblioteca")

    book_id = page.evaluate(
        """async () => {
            const db = await new Promise((resolve, reject) => {
                const req = indexedDB.open('folio');
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            const books = await new Promise((resolve) => {
                const rq = db.transaction('books').objectStore('books').getAll();
                rq.onsuccess = () => resolve(rq.result);
            });
            const book = books.find((b) => b.title.includes('edición antigua'));
            await new Promise((resolve) => {
                const tx = db.transaction('files', 'readwrite');
                tx.objectStore('files').delete(book.fileRef);
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
            });
            db.close();
            return book.id;
        }"""
    )
    page.goto(f"{BASE_URL}#/read/{book_id}", wait_until="domcontentloaded")
    page.wait_for_selector(".reader-error", timeout=10000)
    missing_text = page.locator(".reader-error").inner_text()
    check("No encontramos el archivo EPUB" in missing_text, "Si falta el archivo guardado se explica con claridad")
    check(page.get_by_role("button", name="Reintentar").count() == 0, "Un archivo ausente no ofrece reintentar sin sentido")
    shot(page, "41-lector-error-archivo.png")
    page.get_by_role("button", name="Volver a la biblioteca").click()
    page.wait_for_selector(".shelf-section--all .book-card", timeout=8000)
    check(page.locator(".shelf-section--all .book-card").count() >= 1, "Tras el error se vuelve a una biblioteca funcional")

    # 17. La app sigue entera tras todo el recorrido.
    page.locator(".side-nav a").first.click()
    page.wait_for_selector(".shelf-section--all .book-card", timeout=6000)
    page.goto(f"{BASE_URL}#/settings", wait_until="domcontentloaded")
    page.wait_for_selector(".settings-page, .settings-nav", timeout=8000)
    check(page.locator(".settings-nav a, .settings-page").count() >= 1, "Ajustes sigue funcionando tras usar el lector")
    check(len(errors) == 0, f"Sin errores de consola en escritorio ({errors[:2]})")
    context.close()


def test_mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 ==")
    context = browser.new_context(
        viewport=MOBILE,
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        locale="es-ES",
    )
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)

    # En móvil, «Añadir libros» está en la cabecera o en la barra inferior.
    import_files(page, ["cuaderno-de-faros.epub", "sin-indice.epub"])
    shot(page, "50-movil-importar.png")
    page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)
    page.wait_for_selector(".book-card", timeout=8000)
    check(page.locator(".shelf-section--all .book-card").count() == 2, "En móvil se importan los dos EPUB")

    open_book_from_library(page, "Cuaderno de faros")
    page.locator(".detail__actions--primary button").first.click()
    wait_reader(page)
    wait_text(page, "La costa amaneció")
    overflow_x = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
    check(overflow_x <= 1, f"El lector no tiene desbordamiento horizontal en móvil ({overflow_x}px)")
    bars = page.locator(".reader-bottom").evaluate(
        "el => ({ sw: el.scrollWidth, cw: el.clientWidth, rect: el.getBoundingClientRect().toJSON() })"
    )
    check(bars["sw"] <= bars["cw"] + 1, "La barra inferior cabe en la pantalla del móvil")
    check(bars["rect"]["bottom"] <= MOBILE["height"] + 1, "La barra inferior queda dentro de la pantalla")
    top_rect = page.locator(".reader-top").evaluate("el => el.getBoundingClientRect().toJSON()")
    check(top_rect["width"] <= MOBILE["width"] + 1, "La barra superior cabe en la pantalla del móvil")
    shot(page, "51-movil-lector.png")

    # Índice como hoja inferior.
    open_panel(page, "Índice")
    panel = page.locator(".reader-sheet__panel").evaluate("el => el.getBoundingClientRect().toJSON()")
    check(panel["width"] <= MOBILE["width"] + 1 and panel["bottom"] <= MOBILE["height"] + 1, "El índice se abre como hoja inferior en móvil")
    shot(page, "52-movil-lector-indice.png")
    page.locator(".reader-toc__item", has_text="II. El mapa de corrientes").first.click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_text(page, "carta de corrientes")
    check("II. El mapa de corrientes" in page.locator(".reader-top__chapter").inner_text(), "En móvil el índice también navega al capítulo")

    # Ajustes como hoja inferior.
    open_panel(page, "Opciones de lectura")
    panel = page.locator(".reader-sheet__panel").evaluate("el => el.getBoundingClientRect().toJSON()")
    check(panel["bottom"] <= MOBILE["height"] + 1 and panel["height"] <= MOBILE["height"], "Los ajustes se abren como hoja inferior en móvil")
    shot(page, "53-movil-lector-ajustes.png")
    page.get_by_role("button", name="Aumentar tamaño de letra", exact=True).click()
    page.wait_for_timeout(800)
    font_mobile = frame_style(page, "html", "fontSize")
    check(font_mobile == "20px", f"En móvil el tamaño de letra también cambia ({font_mobile})")
    close_panel(page)

    # Tocar el centro oculta las barras y vuelve a mostrarlas.
    box = page.locator(".reader__viewport").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.click(cx, cy)
    page.wait_for_timeout(600)
    hidden = page.locator(".reader-top").evaluate("el => el.classList.contains('is-hidden')")
    check(hidden, "Tocar el centro del texto oculta las barras")
    shot(page, "54-movil-lector-sin-barras.png")
    page.mouse.click(cx, cy)
    page.wait_for_timeout(600)
    visible = page.locator(".reader-top").evaluate("el => !el.classList.contains('is-hidden')")
    check(visible, "Tocar de nuevo el centro vuelve a mostrar las barras")

    # Tocar a la derecha pasa de página; a la izquierda, retrocede. En un capítulo
    # paginado el texto del iframe es el mismo en todas las páginas, así que se
    # compara el indicador de página de la barra inferior.
    page_before = page.locator(".reader-bottom__page").inner_text()
    page.mouse.click(box["x"] + box["width"] * 0.86, cy)
    page.wait_for_timeout(800)
    page_after = page.locator(".reader-bottom__page").inner_text()
    check(page_after != page_before, f"Tocar el borde derecho pasa a la página siguiente ({page_before} → {page_after})")
    page.mouse.click(box["x"] + box["width"] * 0.14, cy)
    page.wait_for_timeout(800)
    page_back = page.locator(".reader-bottom__page").inner_text()
    check(page_back == page_before, f"Tocar el borde izquierdo vuelve a la página anterior ({page_back})")

    # Teclado en móvil no aplica; en escritorio se prueba con teclas.
    check(len(errors) == 0, f"Sin errores de consola en móvil ({errors[:2]})")
    context.close()


def test_keyboard(browser: Browser) -> None:
    print("\n== Teclado (escritorio) ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    if page.locator(".book-card").count() == 0:
        import_files(page, ["cuaderno-de-faros.epub"])
        page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
        page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
        settle(page)
    open_book_from_library(page, "Cuaderno de faros")
    page.locator(".detail__actions--primary button").first.click()
    wait_reader(page)
    wait_text(page, "La costa amaneció")
    page.wait_for_timeout(400)
    first = body_text(page)
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(700)
    check(body_text(page) != first, "→ pasa de página")
    page.keyboard.press("ArrowLeft")
    page.wait_for_timeout(700)
    check(body_text(page) == first, "← vuelve a la página anterior")
    page.keyboard.press("End")
    wait_text(page, "El regreso")
    page.wait_for_timeout(600)
    check("IV. El regreso" in page.locator(".reader-top__chapter").inner_text(), "Fin lleva al final del libro")
    page.keyboard.press("Home")
    wait_text(page, "La costa amaneció")
    page.wait_for_timeout(600)
    check("I. La luz del norte" in page.locator(".reader-top__chapter").inner_text(), "Inicio vuelve al principio")
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    check(page.locator(".reader-top").evaluate("el => el.classList.contains('is-hidden')"), "Escape oculta las barras")
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    check(page.locator(".reader-top").evaluate("el => !el.classList.contains('is-hidden')"), "Escape de nuevo muestra las barras")
    check(len(errors) == 0, f"Sin errores de consola con teclado ({errors[:2]})")
    context.close()


def main() -> int:
    print(f"Pliego · E2E del lector · {BASE_URL}")
    for name in ("cuaderno-de-faros.epub", "epub2-con-ncx.epub", "sin-indice.epub", "danado.epub", "sin-contenido.epub"):
        if not (FIX / name).exists():
            print(f"Falta el EPUB de prueba {name}. Ejecuta: python3 tests/fixtures/make_epubs.py")
            return 2
    executable = os.environ.get("FOLIO_CHROMIUM") or ("/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=executable,
            args=["--no-sandbox"],
        )
        try:
            test_desktop(browser)
            test_mobile(browser)
            test_keyboard(browser)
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
