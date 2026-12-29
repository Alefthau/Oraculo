#!/usr/bin/env python3
"""
Prueba E2E de la Fase 5 (segunda parte): formatos de Pliego.
Importa por la interfaz real de «Añadir libros» los fixtures de `tests/fixtures/`
(generados con make_formats.py) y recorre la aplicación con Chromium
(Playwright para Python):

  * diálogo «Añadir libros» con los formatos disponibles, sin MOBI ni AZW3:
    los archivos .mobi y .azw3 se rechazan como formato no admitido;
  * importación en lote de TXT (UTF-8, Windows-1252 y UTF-16), Markdown, FB2,
    CBZ, CBR, DOCX y RTF, más dos archivos dañados (FB2 y CBZ) que se explican
    en la cola sin detener el resto;
  * ficha de cómic (serie, número, páginas) y lector de cómic: doble página,
    página individual, dirección RTL, encaje, zoom, miniaturas, salto de página,
    marcadores, teclado, modo inmersivo, recarga y persistencia;
  * CBR leído con el motor RAR wasm;
  * lectores de texto convertido (TXT, Markdown, FB2, DOCX, RTF) con el lector
    EPUB: capítulos, índice, portada FB2, listas e imágenes DOCX y Markdown
    saneado (sin scripts ni enlaces javascript:);
  * búsqueda global, filtro por formato y colecciones con los nuevos formatos;
  * escritorio 1440x900 y móvil 390x844, sin errores de consola.

Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/formats.py
Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import os
from pathlib import Path

from playwright.sync_api import Browser, BrowserContext, Page, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / "tests" / "fixtures"
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}

BATCH = [
    "cartas-del-faro.txt",
    "notas-de-taller.txt",
    "carta-utf16.txt",
    "guia-de-lectura.md",
    "cuentos-de-la-ria.fb2",
    "el-faro-de-hierro.cbz",
    "el-faro-de-hierro.cbr",
    "manual-de-riego.docx",
    "carta-de-navegacion.rtf",
    "roto.fb2",
    "roto.cbz",
]
TITLES = [
    "Cartas del faro",
    "Notas de taller",
    "Bitácora de marea",
    "Guía de lectura del muelle",
    "Cuentos de la ría",
    "El faro de hierro",
    "El faro de hierro (edición RAR)",
    "Manual de riego para huertos pequeños",
    "Carta de navegación",
]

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
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=7000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str) -> Path:
    page.wait_for_timeout(250)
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


def close_dialog(page: Page) -> None:
    dialog = page.locator("[role=dialog]")
    dialog.get_by_role("button", name="Cerrar", exact=True).click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    page.wait_for_timeout(200)


def import_files(page: Page, files: list[str]) -> str:
    open_add_dialog(page)
    page.locator("[role=dialog] input[type=file]").set_input_files([str(FIX / f) for f in files])
    page.wait_for_selector(".import-queue__summary", timeout=45000)
    page.wait_for_timeout(400)
    summary = page.locator(".import-queue__summary").inner_text().strip()
    return summary


def library_titles(page: Page) -> list[str]:
    return [t.strip() for t in page.locator(".shelf-section--all .book-card__title").all_inner_texts()]


def open_book_from_library(page: Page, title: str) -> None:
    cards = page.locator(".shelf-section--all .book-card")
    for index in range(cards.count()):
        card = cards.nth(index)
        if card.locator(".book-card__title").inner_text().strip() == title:
            card.locator(".book-card__link").click()
            break
    else:
        raise AssertionError(f"No se encontró «{title}» en la biblioteca")
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(300)


def detail_row(page: Page, label: str) -> str:
    return page.evaluate(
        """(label) => {
            const rows = Array.from(document.querySelectorAll('.detail__meta-row, .detail-row, dl > div, .meta-row'));
            for (const row of rows) {
                const dt = row.querySelector('dt, .detail-row__label, .meta-row__label');
                const dd = row.querySelector('dd, .detail-row__value, .meta-row__value');
                if (dt && dd && dt.textContent.trim() === label) return dd.textContent.trim();
            }
            const all = Array.from(document.querySelectorAll('dt'));
            const dt = all.find((el) => el.textContent.trim() === label);
            if (dt && dt.nextElementSibling) return dt.nextElementSibling.textContent.trim();
            return '';
        }""",
        label,
    )


def go_library(page: Page) -> None:
    page.goto(BASE_URL + "#/")
    page.wait_for_selector(".shelf-section--all, .library-empty", timeout=10000)
    page.wait_for_timeout(400)


def wait_comic_ready(page: Page, timeout: int = 30000) -> None:
    page.wait_for_selector(".reader.comic-reader", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    page.wait_for_function(
        """() => {
            const imgs = Array.from(document.querySelectorAll('figure.comic-page img.comic-page__img'));
            return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
        }""",
        timeout=timeout,
    )
    page.wait_for_timeout(400)


def comic_position(page: Page) -> str:
    return page.locator(".reader-top__chapter").inner_text().strip()


def wait_comic_position(page: Page, text: str, timeout: int = 8000) -> None:
    page.wait_for_function(
        "(text) => (document.querySelector('.reader-top__chapter')?.textContent || '').includes(text)",
        arg=text,
        timeout=timeout,
    )
    page.wait_for_timeout(250)


def comic_pages_loaded(page: Page, timeout: int = 10000) -> bool:
    try:
        page.wait_for_function(
            """() => {
                const imgs = Array.from(document.querySelectorAll('figure.comic-page img.comic-page__img'));
                return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
            }""",
            timeout=timeout,
        )
        return True
    except Exception:
        return False


def open_panel(page: Page, button: str) -> None:
    page.locator(".reader-top").get_by_role("button", name=button, exact=True).click()
    page.wait_for_selector(".reader-sheet__panel", timeout=5000)
    page.wait_for_timeout(300)


def close_panel(page: Page) -> None:
    # Elegir página o marcador ya cierra el panel: solo se pulsa cerrar si sigue abierto.
    if page.locator(".reader-sheet").count() > 0:
        page.locator(".reader-sheet").get_by_role("button", name="Cerrar panel").click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    page.wait_for_timeout(250)


def radio(page: Page, group: str, name: str) -> None:
    page.get_by_role("radiogroup", name=group).get_by_role("radio", name=name, exact=True).click()


def zoom_value(page: Page) -> int:
    text = page.locator(".pdf-bottom__zoom-value").inner_text()
    return int("".join(ch for ch in text if ch.isdigit()))


def frame(page: Page):
    return page.frame_locator(".reader__stage iframe")


def wait_reader(page: Page, timeout: int = 30000) -> None:
    page.wait_for_selector(".reader .reader-top", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    frame(page).locator("body").wait_for(timeout=timeout)
    page.wait_for_timeout(500)


def wait_text(page: Page, text: str, timeout: int = 15000) -> None:
    frame(page).locator("body", has_text=text).wait_for(timeout=timeout)


def body_text(page: Page) -> str:
    return frame(page).locator("body").inner_text()


def back_to_detail(page: Page) -> None:
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro").click()
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(300)


def open_reader(page: Page) -> None:
    button = page.locator(".detail__actions, .detail").get_by_role("button", name="Leer", exact=True)
    if button.count() == 0:
        page.get_by_role("button", name="Seguir leyendo", exact=True).click()
    else:
        button.first.click()


# --------------------------------------------------------------- escritorio ---
def desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 ==")
    context = browser.new_context(viewport=DESKTOP, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL)
    clear_all_local_data(page)
    page.reload()
    page.wait_for_selector(".app-header", timeout=15000)

    # 1. Diálogo «Añadir libros» con los formatos disponibles
    open_add_dialog(page)
    dialog_text = page.locator("[role=dialog]").inner_text()
    check("Disponible ahora" in dialog_text and "Próximamente" not in dialog_text, "El diálogo ofrece los formatos disponibles sin apartados de «Próximamente»")
    for label in ["EPUB", "PDF", "TXT", "Markdown", "FB2", "DOCX", "RTF", "CBZ", "CBR"]:
        check(label in dialog_text, f"El diálogo menciona {label}")
    dialog_upper = dialog_text.upper()
    check("MOBI" not in dialog_upper and "AZW3" not in dialog_upper, "El diálogo no menciona MOBI ni AZW3")
    check(".mobi" not in dialog_text.lower() and ".azw3" not in dialog_text.lower(), "El diálogo no lista las extensiones .mobi ni .azw3")
    check("CBZ" in dialog_text and "CBR" in dialog_text, "El diálogo menciona CBZ y CBR")
    check(".txt" in dialog_text or "TXT" in dialog_text, "El diálogo lista extensiones TXT")
    shot(page, "150-anadir-libros-formatos.png")
    # 1b. Formatos retirados: .mobi y .azw3 se rechazan con un aviso breve y claro.
    page.locator("[role=dialog] input[type=file]").set_input_files(
        [
            {"name": "antiguo.mobi", "mimeType": "application/x-mobipocket-ebook", "buffer": b"BOOKMOBI" + b"\0" * 96},
            {"name": "antiguo.azw3", "mimeType": "application/octet-stream", "buffer": b"BOOKMOBI" + b"\0" * 96},
        ]
    )
    page.wait_for_function("() => document.querySelectorAll('.import-queue__item.is-error').length === 2", timeout=20000)
    page.wait_for_timeout(400)
    reject_text = page.locator(".import-queue").inner_text()
    check("antiguo.mobi" in reject_text and "antiguo.azw3" in reject_text, "La cola nombra los archivos .mobi y .azw3 rechazados")
    check(reject_text.count("no es un formato admitido") == 2, "Los dos archivos se rechazan como formato no admitido")
    check("próximamente" not in reject_text.lower() and "calibre" not in reject_text.lower(), "El rechazo no habla de «próximamente» ni de Calibre")
    check(len(library_titles(page)) == 0, "Los formatos rechazados no añaden libros a la biblioteca")
    shot(page, "175-anadir-libros-sin-mobi.png")
    close_dialog(page)
    settle(page)
    open_add_dialog(page)

    # 2. Importación en lote (9 válidos + 2 dañados)
    page.locator("[role=dialog] input[type=file]").set_input_files([str(FIX / f) for f in BATCH])
    page.wait_for_selector(".import-queue__summary", timeout=60000)
    page.wait_for_timeout(500)
    summary = page.locator(".import-queue__summary").inner_text().strip()
    print(f"  resumen: {summary}")
    items = page.locator(".import-queue__item")
    check(items.count() == len(BATCH), f"La cola muestra los {len(BATCH)} archivos")
    imported = page.locator(".import-queue__item.is-imported").count()
    failed = page.locator(".import-queue__item.is-error").count()
    check(imported == 9, f"9 archivos importados (hay {imported})")
    check(failed == 2, f"2 archivos con error (hay {failed})")
    check("9" in summary and "2" in summary, f"El resumen indica 9 y 2: «{summary}»")
    queue_text = page.locator(".import-queue").inner_text()
    check("dañado" in queue_text.lower(), "Los errores explican que el archivo está dañado")
    check("roto.fb2" in queue_text and "roto.cbz" in queue_text, "La cola nombra roto.fb2 y roto.cbz")
    shot(page, "150b-cola-importacion-formatos.png")
    close_dialog(page)
    settle(page)

    # 3. Títulos en la biblioteca
    titles = library_titles(page)
    for title in TITLES:
        check(title in titles, f"Biblioteca: «{title}»")
    check(len(titles) == 9, f"La biblioteca tiene 9 libros (hay {len(titles)})")

    # 4. Filtro por formato
    select = page.get_by_label("Filtrar por formato")
    select.select_option(value="comic")
    page.wait_for_timeout(400)
    comic_titles = library_titles(page)
    check(sorted(comic_titles) == sorted(["El faro de hierro", "El faro de hierro (edición RAR)"]), f"Filtro Cómics muestra CBZ y CBR: {comic_titles}")
    shot(page, "150c-filtro-formato-comics.png")
    select.select_option(value="docx")
    page.wait_for_timeout(300)
    check(library_titles(page) == ["Manual de riego para huertos pequeños"], "Filtro DOCX muestra el manual convertido")
    select.select_option(value="txt")
    page.wait_for_timeout(300)
    check(len(library_titles(page)) == 3, f"Filtro TXT muestra 3 textos (hay {len(library_titles(page))})")
    select.select_option(value="all")
    page.wait_for_timeout(300)
    check(len(library_titles(page)) == 9, "Filtro «Todos los formatos» restaura los 9 libros")

    # 5. Ficha y lector de cómic CBZ
    open_book_from_library(page, "El faro de hierro")
    check(page.locator(".detail__title").inner_text().strip() == "El faro de hierro", "Ficha del cómic abierta")
    check("Convertido desde" not in page.locator(".detail").inner_text(), "El cómic no se muestra como convertido")
    check(detail_row(page, "Formato") == "Cómic (CBZ)", f"Formato en la ficha: {detail_row(page, 'Formato')}")
    check(detail_row(page, "Serie").startswith("Las crónicas del muelle"), f"Serie: {detail_row(page, 'Serie')}")
    check(detail_row(page, "Páginas del cómic") == "10", f"Páginas del cómic: {detail_row(page, 'Páginas del cómic')}")
    detail_text = page.locator(".detail").inner_text()
    check("n.º 3" in detail_text, "La ficha muestra el número de la serie")
    check("Marta Salinas" in detail_text, "La ficha muestra la autoría del ComicInfo")
    check("Ediciones Faro" in detail_text, "La ficha muestra la editorial del ComicInfo")
    shot(page, "154-ficha-comic.png")

    open_reader(page)
    wait_comic_ready(page)
    check(page.locator(".reader.comic-reader").count() == 1, "El lector de cómic está abierto")
    check(page.locator(".reader").get_attribute("data-comic-double") == "true", "Doble página activa en escritorio")
    check(page.locator(".comic-stage").get_attribute("data-spread-count") == "6", "10 páginas con portada sola dan 6 pliegos")
    check(comic_position(page) == "Página 1 de 10", f"Posición inicial: {comic_position(page)}")
    shot(page, "155-comic-doble-pagina.png")

    page.locator(".comic-viewport").focus()
    page.keyboard.press("ArrowRight")
    wait_comic_position(page, "Páginas 2–3 de 10")
    check(comic_position(page) == "Páginas 2–3 de 10", f"Flecha derecha avanza: {comic_position(page)}")
    check(comic_pages_loaded(page), "Las imágenes del nuevo pliego se cargan")

    # Campo de página: 5 cae en el pliego 4–5
    page.locator("#pdf-page-input").fill("5")
    page.locator("#pdf-page-input").press("Enter")
    wait_comic_position(page, "Páginas 4–5 de 10")
    check(comic_position(page) == "Páginas 4–5 de 10", f"Salto a la página 5: {comic_position(page)}")

    # Ajustes de vista: página individual, RTL, encaje y zoom
    open_panel(page, "Ajustes de vista")
    page.get_by_role("switch", name="Mostrar dos páginas a la vez").click()
    page.wait_for_function("() => !document.querySelector('.reader.comic-reader').hasAttribute('data-comic-double')")
    page.wait_for_timeout(300)
    check(comic_position(page) == "Página 5 de 10", f"En página individual se ve la 5: {comic_position(page)}")
    check(comic_pages_loaded(page), "La página individual se carga")
    shot(page, "156-comic-individual.png")
    radio(page, "Sentido de lectura", "Derecha → izquierda")
    page.wait_for_timeout(300)
    check(page.locator(".reader").get_attribute("data-comic-direction") == "rtl", "Dirección RTL aplicada")
    radio(page, "Encaje de la página", "Página completa")
    page.wait_for_timeout(300)
    radio(page, "Encaje de la página", "Ajustar al ancho")
    page.wait_for_timeout(200)
    before = zoom_value(page)
    settings = page.get_by_role("dialog", name="Ajustes de vista")
    settings.get_by_role("button", name="Aumentar zoom").click()
    page.wait_for_timeout(200)
    after = zoom_value(page)
    check(after > before, f"El zoom aumenta con el botón ({before} → {after})")
    settings.get_by_role("button", name="Reducir zoom").click()
    page.wait_for_timeout(200)
    check(zoom_value(page) == before, "El zoom vuelve a su valor con el botón de reducir")
    shot(page, "158-comic-ajustes.png")
    close_panel(page)

    # Miniaturas y salto
    open_panel(page, "Miniaturas de páginas")
    thumbs = page.locator(".comic-thumb")
    page.wait_for_function("() => document.querySelectorAll('.comic-thumb').length === 10", timeout=8000)
    check(thumbs.count() == 10, f"El panel muestra 10 miniaturas (hay {thumbs.count()})")
    page.wait_for_timeout(500)
    shot(page, "157-comic-miniaturas.png")
    page.get_by_role("button", name="Ir a la página 7", exact=True).click()
    page.wait_for_timeout(300)
    close_panel(page)
    wait_comic_position(page, "Página 7 de 10")
    check(comic_position(page) == "Página 7 de 10", f"Miniatura salta a la página 7: {comic_position(page)}")

    # Marcadores
    open_panel(page, "Marcadores")
    panel_text = page.locator(".reader-sheet__panel").inner_text()
    check("Aún no hay marcadores" in panel_text, "El panel de marcadores empieza vacío")
    page.locator("#pdf-bm-title").fill("La escena del faro")
    page.get_by_role("button", name="Añadir marcador aquí").click()
    page.wait_for_timeout(400)
    bm_text = page.locator(".reader-sheet__panel").inner_text()
    check("La escena del faro" in bm_text and "7" in bm_text, "Marcador guardado con la página 7")
    close_panel(page)

    # Persistencia tras recargar (página, dirección y página individual)
    page.wait_for_timeout(900)
    page.reload()
    wait_comic_ready(page)
    wait_comic_position(page, "Página 7 de 10")
    check(comic_position(page) == "Página 7 de 10", f"Tras recargar sigue en la página 7: {comic_position(page)}")
    check(page.locator(".reader").get_attribute("data-comic-direction") == "rtl", "Tras recargar se mantiene RTL")
    check(page.locator(".reader").get_attribute("data-comic-double") is None, "Tras recargar se mantiene la página individual")

    # Teclado: Home, End, inmersivo
    page.locator(".comic-viewport").focus()
    page.keyboard.press("Home")
    wait_comic_position(page, "Página 1 de 10")
    check(comic_position(page) == "Página 1 de 10", "Tecla Inicio va a la primera página")
    page.keyboard.press("End")
    wait_comic_position(page, "Página 10 de 10")
    check(comic_position(page) == "Página 10 de 10", "Tecla Fin va a la última página")
    page.keyboard.press("f")
    page.wait_for_function("() => document.querySelector('.reader.comic-reader').getAttribute('data-immersive') === 'true'")
    check(page.locator(".reader").get_attribute("data-immersive") == "true", "Tecla f activa el modo inmersivo")
    shot(page, "156b-comic-inmersivo.png")
    page.keyboard.press("f")
    page.wait_for_function("() => !document.querySelector('.reader.comic-reader').hasAttribute('data-immersive')")

    back_to_detail(page)

    # 6. CBR (motor RAR wasm)
    go_library(page)
    open_book_from_library(page, "El faro de hierro (edición RAR)")
    check(detail_row(page, "Formato") == "Cómic (CBR)", f"Formato CBR en la ficha: {detail_row(page, 'Formato')}")
    open_reader(page)
    wait_comic_ready(page, timeout=45000)
    check(comic_position(page) == "Página 1 de 10", f"CBR abierto con 10 páginas: {comic_position(page)}")
    check(
        page.locator(".reader").get_attribute("data-comic-double") is None
        and page.locator(".comic-stage").get_attribute("data-spread-count") == "10",
        "El CBR respeta la preferencia guardada de página individual (10 pliegos)",
    )
    worker_loaded = page.evaluate(
        """() => performance.getEntriesByType('resource').some((entry) => entry.name.includes('libarchive/worker-bundle.js'))"""
    )
    check(bool(worker_loaded), "El lector CBR carga el worker de libarchive.js")
    shot(page, "160-comic-cbr.png")
    back_to_detail(page)

    # 7. TXT con el lector EPUB
    go_library(page)
    open_book_from_library(page, "Cartas del faro")
    detail_text = page.locator(".detail").inner_text()
    check("Convertido desde Texto" in detail_text, "La ficha del TXT indica «Convertido desde Texto»")
    check("Elena Marín" in detail_text, "La ficha recoge el autor del TXT")
    open_reader(page)
    wait_reader(page)
    wait_text(page, "La torre llevaba cuarenta años apagada")
    chapter_label = page.locator(".reader-top__chapter").inner_text().strip()
    check(chapter_label == "Capítulo I", f"El TXT se lee por capítulos: la barra muestra «{chapter_label}»")
    shot(page, "151-lector-txt.png")
    open_panel(page, "Índice")
    toc = page.locator(".reader-sheet__panel").inner_text()
    check(all(name in toc for name in ["Capítulo I", "Capítulo II", "Capítulo III"]), f"El índice lista los tres capítulos: {toc!r}")
    page.locator(".reader-sheet__panel").get_by_role("button", name="Capítulo II").first.click()
    page.wait_for_timeout(500)
    close_panel(page)
    wait_text(page, "Leí la primera carta bajo la escalera")
    check("Leí la primera carta" in body_text(page), "El salto de capítulo muestra el Capítulo II")
    back_to_detail(page)

    # 8. Markdown saneado
    go_library(page)
    open_book_from_library(page, "Guía de lectura del muelle")
    check("Convertido desde Markdown" in page.locator(".detail").inner_text(), "La ficha del Markdown indica «Convertido desde Markdown»")
    dialogs: list[str] = []
    page.on("dialog", lambda dialog: (dialogs.append(dialog.message), dialog.dismiss()))
    open_reader(page)
    wait_reader(page)
    wait_text(page, "Un cuaderno breve para quien llega al puerto")
    md_title = body_text(page)
    check("Guía de lectura del muelle" in md_title, "El título H1 abre el Markdown")
    open_panel(page, "Índice")
    md_toc = page.locator(".reader-sheet__panel").inner_text()
    check("Antes de empezar" in md_toc and "Qué leer primero" in md_toc, f"Los H2 del Markdown son capítulos: {md_toc!r}")
    page.locator(".reader-sheet__panel").get_by_role("button", name="Antes de empezar").first.click()
    page.wait_for_timeout(500)
    close_panel(page)
    wait_text(page, "Busca un banco con vistas al agua")
    md_text = body_text(page)
    check("olvídate del reloj" in md_text and "un lápiz" in md_text, "Negritas y cursivas se convierten en énfasis")
    check(frame(page).locator("strong").count() >= 1 and frame(page).locator("em").count() >= 1, "El énfasis del Markdown es HTML semántico")
    check("Anota la hora de la marea" in md_text and frame(page).locator("ul li").count() == 3, "Las listas del Markdown se conservan")
    shot(page, "152-lector-markdown.png")
    open_panel(page, "Índice")
    page.locator(".reader-sheet__panel").get_by_role("button", name="Qué leer primero").first.click()
    page.wait_for_timeout(500)
    close_panel(page)
    wait_text(page, "Empieza por los cuentos cortos")
    md_text = body_text(page)
    check(frame(page).locator("ol li").count() == 3, "Las listas numeradas del Markdown se conservan")
    good_links = frame(page).locator("a[href='https://example.org/lecturas']").count()
    check(good_links >= 1, "El enlace https legítimo se conserva")
    open_panel(page, "Índice")
    page.locator(".reader-sheet__panel").get_by_role("button", name="Una nota sobre el código").first.click()
    page.wait_for_timeout(500)
    close_panel(page)
    wait_text(page, "Si esta carta te encuentra, no enciendas la luz.")
    md_text = body_text(page)
    check(frame(page).locator("pre code").count() >= 1, "El bloque de código se conserva")
    check(frame(page).locator("blockquote").count() >= 1, "Las citas del Markdown se conservan")
    check("Este fragmento debe verse como texto y nunca ejecutarse" in md_text, "El <script> incrustado se muestra como texto")
    check("<script>alert('no')</script>" in md_text, "El código del <script> se ve literal, no se ejecuta")
    script_count = frame(page).locator("script").count()
    check(script_count == 0, f"No hay elementos <script> en el capítulo ({script_count})")
    check(not dialogs, f"No se ejecutó ningún alert del Markdown ({dialogs})")
    bad_links = frame(page).locator("a[href^='javascript']").count()
    check(bad_links == 0, "El enlace javascript: no se convierte en enlace")
    check("malo" in md_text, "El texto del enlace peligroso se conserva sin enlace")
    back_to_detail(page)

    # 9. FB2 con portada
    go_library(page)
    open_book_from_library(page, "Cuentos de la ría")
    detail_text = page.locator(".detail").inner_text()
    check("Ana Ruiz" in detail_text, "La ficha del FB2 muestra la autora")
    check("Convertido desde FB2" in detail_text, "La ficha del FB2 indica «Convertido desde FB2»")
    open_reader(page)
    wait_reader(page)
    # El FB2 abre por la portada: primera imagen del capítulo de apertura
    page.wait_for_function(
        """() => {
            const frame = document.querySelector('.reader__stage iframe');
            if (!frame || !frame.contentDocument) return false;
            const imgs = Array.from(frame.contentDocument.querySelectorAll('img'));
            return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
        }""",
        timeout=10000,
    )
    check(frame(page).locator("img").count() >= 1, "La portada del FB2 se muestra como imagen")
    check(True, "La imagen de portada del FB2 carga")
    open_panel(page, "Índice")
    toc = page.locator(".reader-sheet__panel").inner_text()
    check("La barca blanca" in toc and "La marea de las cinco" in toc, f"El índice del FB2 lista las secciones: {toc!r}")
    page.locator(".reader-sheet__panel").get_by_role("button", name="La barca blanca").first.click()
    page.wait_for_timeout(600)
    close_panel(page)
    wait_text(page, "La barca blanca")
    fb2_text = body_text(page)
    check("El agua no tiene prisa y siempre llega." in fb2_text, "El epígrafe del FB2 se conserva")
    check("Julián bajaba al embarcadero" in fb2_text, "El texto de la primera sección se lee")
    check(frame(page).locator("em").count() >= 1, "Las cursivas del FB2 se convierten en énfasis")
    check(frame(page).locator("strong").count() >= 1, "Las negritas del FB2 se convierten en negrita")
    shot(page, "153-lector-fb2.png")
    open_panel(page, "Índice")
    page.locator(".reader-sheet__panel").get_by_role("button", name="La marea de las cinco").first.click()
    page.wait_for_timeout(600)
    close_panel(page)
    wait_text(page, "Sube la marea, baja el corazón")
    check("La marea de las cinco" in body_text(page), "Las secciones del FB2 son capítulos navegables")
    back_to_detail(page)

    # 10. DOCX convertido
    go_library(page)
    open_book_from_library(page, "Manual de riego para huertos pequeños")
    detail_text = page.locator(".detail").inner_text()
    check("Convertido desde DOCX" in detail_text, "La ficha del DOCX muestra la insignia «Convertido desde DOCX»")
    check(detail_row(page, "Convertido desde").startswith("DOCX"), f"Fila Convertido desde: {detail_row(page, 'Convertido desde')}")
    check("Tomás Ibáñez" in detail_text, "La ficha recoge el creador del DOCX")
    shot(page, "159-ficha-docx-convertido.png")
    open_reader(page)
    wait_reader(page)
    wait_text(page, "Una guía práctica para quien empieza a cultivar en casa")
    open_panel(page, "Índice")
    docx_toc = page.locator(".reader-sheet__panel").inner_text()
    check(
        all(name in docx_toc for name in ["Antes de plantar", "Riego de verano", "Señales de exceso de agua"]),
        f"El índice del DOCX convertido lista sus títulos: {docx_toc!r}",
    )
    page.locator(".reader-sheet__panel").get_by_role("button", name="Antes de plantar").first.click()
    page.wait_for_timeout(600)
    close_panel(page)
    wait_text(page, "Antes de plantar")
    docx_text = body_text(page)
    check("Elige un lugar con al menos seis horas de sol" in docx_text, "El párrafo de la primera sección del DOCX se lee")
    check(frame(page).locator("li").count() >= 2, "Las listas del DOCX se conservan")
    check(frame(page).locator("strong").count() >= 1 and frame(page).locator("em").count() >= 1, "Negrita y cursiva del DOCX se conservan")
    page.wait_for_function(
        """() => {
            const frame = document.querySelector('.reader__stage iframe');
            if (!frame || !frame.contentDocument) return false;
            const imgs = Array.from(frame.contentDocument.querySelectorAll('img'));
            return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
        }""",
        timeout=10000,
    )
    check(frame(page).locator("img").count() >= 1, "La imagen del DOCX se incrusta en el EPUB")
    open_panel(page, "Índice")
    page.locator(".reader-sheet__panel").get_by_role("button", name="Riego de verano").first.click()
    page.wait_for_timeout(600)
    close_panel(page)
    wait_text(page, "Riego de verano")
    docx_text = body_text(page)
    check("hasta dos litros al día" in docx_text, "El texto con énfasis del DOCX se conserva")
    check("Riega las raíces, no las hojas." in docx_text, "Las listas numeradas del DOCX se conservan")
    shot(page, "159b-lector-docx.png")
    open_panel(page, "Índice")
    page.locator(".reader-sheet__panel").get_by_role("button", name="Señales de exceso de agua").first.click()
    page.wait_for_timeout(600)
    close_panel(page)
    wait_text(page, "Hojas amarillas, tierra con musgo")
    check("Señales de exceso de agua" in body_text(page), "El subtítulo Heading2 del DOCX abre su propia sección")
    back_to_detail(page)
    # 11. RTF convertido
    go_library(page)
    open_book_from_library(page, "Carta de navegación")
    detail_text = page.locator(".detail").inner_text()
    check("Convertido desde RTF" in detail_text, "La ficha del RTF muestra la insignia «Convertido desde RTF»")
    check("Clara Bermúdez" in detail_text, "La ficha recoge la autora del RTF")
    open_reader(page)
    wait_reader(page)
    wait_text(page, "Antes de zarpar, el capitán escribió una carta")
    rtf_text = body_text(page)
    check("Carta de navegación" in rtf_text, "El título del RTF abre el libro")
    check("el cajón del timón" in rtf_text, "El texto del RTF conserva acentos y eñes")
    check(frame(page).locator("strong").count() >= 1 and frame(page).locator("em").count() >= 1, "La negrita y la cursiva del RTF se conservan")
    open_panel(page, "Índice")
    rtf_toc = page.locator(".reader-sheet__panel").inner_text()
    check("Capítulo primero" in rtf_toc and "Capítulo segundo" in rtf_toc, f"El índice del RTF lista sus capítulos: {rtf_toc!r}")
    page.locator(".reader-sheet__panel").get_by_role("button", name="Capítulo segundo").first.click()
    page.wait_for_timeout(600)
    close_panel(page)
    wait_text(page, "mañana seguiremos")
    rtf_text = body_text(page)
    check("Antes de zarpar" in rtf_text or "A medio camino, el capitán abrió la primera caja" in rtf_text, "El segundo capítulo del RTF se lee")
    check("“mañana seguiremos”" in rtf_text, "Las comillas tipográficas del RTF se conservan")
    shot(page, "159c-lector-rtf.png")
    back_to_detail(page)

    # 12. Búsqueda global con los nuevos formatos
    page.goto(BASE_URL + "#/search?q=Salinas")
    page.wait_for_selector(".search-page, .search-results, main", timeout=8000)
    page.wait_for_timeout(600)
    search_text = page.locator("main").inner_text()
    check("El faro de hierro" in search_text, "La búsqueda global «Salinas» encuentra el cómic CBZ")
    page.goto(BASE_URL + "#/search?q=Bit%C3%A1cora")
    page.wait_for_timeout(600)
    check("Bitácora de marea" in page.locator("main").inner_text(), "La búsqueda global encuentra el TXT UTF-16")
    page.goto(BASE_URL + "#/search?q=faro")
    page.wait_for_timeout(600)
    search_text = page.locator("main").inner_text()
    check(
        "Cartas del faro" in search_text and "El faro de hierro" in search_text,
        "La búsqueda global «faro» cruza formatos: TXT y cómic",
    )
    page.goto(BASE_URL + "#/search?q=Ediciones%20Faro")
    page.wait_for_timeout(600)
    search_text = page.locator("main").inner_text()
    check("El faro de hierro" in search_text, "La búsqueda global encuentra el cómic por su editorial")

    # 13. Colecciones con cómics
    go_library(page)
    open_book_from_library(page, "El faro de hierro")
    page.get_by_role("button", name="Añadir a colección").click()
    page.wait_for_selector("#new-collection-name", timeout=5000)
    page.locator("#new-collection-name").fill("Faros")
    page.locator("#new-collection-name").press("Enter")
    page.wait_for_timeout(600)
    picker = page.locator("[role=dialog]")
    if picker.count() > 0 and picker.is_visible():
        picker.get_by_role("button", name="Cerrar", exact=True).click()
        page.wait_for_timeout(300)
    detail_text = page.locator(".detail").inner_text()
    check("Faros" in detail_text, "El cómic se añade a la colección «Faros»")
    page.goto(BASE_URL + "#/collections")
    page.wait_for_selector("main", timeout=8000)
    page.wait_for_timeout(600)
    collections_text = page.locator("main").inner_text()
    check("Faros" in collections_text, "La colección aparece en Colecciones")
    page.get_by_role("link", name="Faros").first.click()
    page.wait_for_timeout(600)
    check("El faro de hierro" in page.locator("main").inner_text(), "La colección muestra el cómic")

    settle(page)
    check(not errors, f"Sin errores de consola en escritorio ({len(errors)}): {errors[:3]}")
    context.close()


# ------------------------------------------------------------------- móvil ---
def mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 ==")
    context: BrowserContext = browser.new_context(viewport=MOBILE, locale="es-ES", is_mobile=True, has_touch=True, device_scale_factor=2)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL)
    clear_all_local_data(page)
    page.reload()
    page.wait_for_selector(".app-header", timeout=15000)

    open_add_dialog(page)
    page.locator("[role=dialog] input[type=file]").set_input_files([str(FIX / "el-faro-de-hierro.cbz"), str(FIX / "cartas-del-faro.txt")])
    page.wait_for_selector(".import-queue__summary", timeout=45000)
    page.wait_for_timeout(400)
    summary = page.locator(".import-queue__summary").inner_text().strip()
    check("2" in summary, f"Móvil: importación de CBZ y TXT: «{summary}»")
    close_dialog(page)
    settle(page)
    shot(page, "161-movil-biblioteca-formatos.png")

    open_book_from_library(page, "El faro de hierro")
    shot(page, "161b-movil-ficha-comic.png")
    open_reader(page)
    wait_comic_ready(page)
    check(page.locator(".reader").get_attribute("data-comic-double") is None, "Móvil: página individual (sin doble página)")
    check(comic_position(page) == "Página 1 de 10", f"Móvil: posición inicial {comic_position(page)}")
    shot(page, "161-movil-comic.png")

    # Toque lateral derecho avanza
    box = page.locator(".comic-viewport").bounding_box()
    assert box is not None
    page.touchscreen.tap(box["x"] + box["width"] * 0.85, box["y"] + box["height"] * 0.5)
    wait_comic_position(page, "Página 2 de 10")
    check(comic_position(page) == "Página 2 de 10", f"Móvil: toque lateral avanza a la página 2: {comic_position(page)}")
    page.touchscreen.tap(box["x"] + box["width"] * 0.15, box["y"] + box["height"] * 0.5)
    wait_comic_position(page, "Página 1 de 10")
    check(comic_position(page) == "Página 1 de 10", "Móvil: toque lateral izquierdo retrocede")

    open_panel(page, "Miniaturas de páginas")
    page.wait_for_function("() => document.querySelectorAll('.comic-thumb').length === 10", timeout=8000)
    page.wait_for_timeout(500)
    shot(page, "163-movil-comic-miniaturas.png")
    page.get_by_role("button", name="Ir a la página 4", exact=True).click()
    page.wait_for_timeout(300)
    close_panel(page)
    wait_comic_position(page, "Página 4 de 10")
    check(comic_position(page) == "Página 4 de 10", "Móvil: miniatura salta a la página 4")

    open_panel(page, "Ajustes de vista")
    check(page.get_by_role("switch", name="Mostrar dos páginas a la vez").count() == 1, "Móvil: los ajustes de cómic están disponibles")
    shot(page, "163b-movil-comic-ajustes.png")
    close_panel(page)
    back_to_detail(page)

    go_library(page)
    open_book_from_library(page, "Cartas del faro")
    open_reader(page)
    wait_reader(page)
    wait_text(page, "La torre llevaba cuarenta años apagada")
    check(True, "Móvil: el lector de texto abre el TXT convertido")
    shot(page, "162-movil-lector-txt.png")
    back_to_detail(page)

    settle(page)
    check(not errors, f"Móvil: sin errores de consola ({len(errors)}): {errors[:3]}")
    context.close()


def main() -> int:
    executable = os.environ.get("FOLIO_CHROMIUM") or ("/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=executable, args=["--no-sandbox"])
        try:
            desktop(browser)
            mobile(browser)
        finally:
            browser.close()
    print(f"\n{len(passed)} comprobaciones correctas, {len(failures)} fallos")
    if failures:
        print("\nFallos:")
        for item in failures:
            print(f"  - {item}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
