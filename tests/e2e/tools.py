#!/usr/bin/env python3
"""
Prueba E2E de Herramientas de Pliego (0.15.0): sección «Herramientas» con
tres utilidades reales.

  * Editor de EPUB: lista solo EPUB reales, capítulos, barra de formato
    (negrita, cursiva, subrayado, tachado, encabezado, lista, insertar párrafo,
    borrar párrafo, deshacer/rehacer, insertar imagen con texto alternativo y
    pie), indicador de cambios sin guardar, título editable y guardado como
    versión editada nueva con el original intacto; la ficha enlaza original y
    versión editada, el lector abre la versión editada con el texto y la imagen
    nuevos, y la revisión no la trata como duplicado.
  * Revisión de la biblioteca: duplicados, deteriorados, vacíos y muy pequeños
    (con clones reales en IndexedDB), recomendación de conservar, selección y
    borrado en lote con confirmación de libros y MB, resumen y estado sano.
  * Añadir una carpeta: recorrido recursivo con subcarpetas, resumen de
    añadidos, duplicados, no admitidos y errores, también desde «Añadir libros».

Escritorio 1440×900 y móvil 390×844 (Herramientas en la cabecera, sin sexta
pestaña en la barra inferior), cero errores de consola.
Genera las capturas 290–307 en `capturas/`.

Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/tools.py

Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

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

passed: list[str] = []
failures: list[str] = []


def check(condition: bool, message: str) -> None:
    if condition:
        passed.append(message)
        print(f"  ok  {message}")
    else:
        failures.append(message)
        print(f"  FALLO  {message}")


# ----------------------------------------------------------------- helpers ---
def settle(page: Page, ms: int = 300) -> None:
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=9000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str, anchor: str | None = None, offset: int = 110, full_page: bool = False) -> Path:
    page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
    page.wait_for_timeout(420)
    if anchor:
        page.evaluate(
            """([selector, gap]) => {
                const element = document.querySelector(selector);
                if (!element) return;
                const y = element.getBoundingClientRect().top + window.scrollY - gap;
                window.scrollTo(0, Math.max(0, y));
            }""",
            [anchor, offset],
        )
        page.wait_for_timeout(220)
    page.wait_for_timeout(120)
    path = OUT / name
    page.screenshot(path=str(path), full_page=full_page)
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


def store_records(page: Page, store: str) -> list[dict[str, Any]]:
    return page.evaluate(
        """async (name) => {
            const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open('folio');
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            try {
                if (!db.objectStoreNames.contains(name)) return [];
                return await new Promise((resolve) => {
                    const tx = db.transaction(name, 'readonly');
                    const request = tx.objectStore(name).getAll();
                    request.onsuccess = () => resolve(request.result || []);
                    request.onerror = () => resolve([]);
                });
            } finally {
                db.close();
            }
        }""",
        store,
    )


def text_of(page: Page, selector: str) -> str:
    locator = page.locator(selector)
    if locator.count() == 0:
        return ""
    return " ".join((locator.first.inner_text() or "").split())


def overflow_x(page: Page) -> float:
    return page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")


def open_add_dialog(page: Page) -> None:
    buttons = page.locator(".app-header").get_by_role("button", name="Añadir libros")
    for index in range(buttons.count()):
        candidate = buttons.nth(index)
        if candidate.is_visible():
            candidate.click()
            break
    page.wait_for_selector("[role=dialog]", timeout=5000)
    page.wait_for_timeout(250)


def close_dialog(page: Page, name: str = "Listo") -> None:
    dialog = page.locator("[role=dialog]")
    button = dialog.get_by_role("button", name=name, exact=True)
    if button.count() > 0:
        button.first.click()
    else:
        dialog.get_by_role("button", name="Cerrar", exact=True).click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)


def import_files(page: Page, files: list[str]) -> str:
    open_add_dialog(page)
    page.locator("[role=dialog] input[type=file]").set_input_files([str(FIX / name) for name in files])
    page.wait_for_selector(".import-queue__summary", timeout=45000)
    page.wait_for_timeout(350)
    summary = text_of(page, ".import-queue__summary")
    close_dialog(page)
    return summary


def clone_review_books(page: Page) -> dict[str, str]:
    """Crea en IndexedDB un duplicado exacto, un EPUB deteriorado y uno vacío."""
    return page.evaluate(
        """async () => {
            const db = await new Promise((res, rej) => {
                const r = indexedDB.open('folio');
                r.onsuccess = () => res(r.result);
                r.onerror = () => rej(r.error);
            });
            const all = (store) => new Promise((res, rej) => {
                const tx = db.transaction(store, 'readonly');
                const r = tx.objectStore(store).getAll();
                r.onsuccess = () => res(r.result);
                r.onerror = () => rej(r.error);
            });
            const put = (store, value) => new Promise((res, rej) => {
                const tx = db.transaction(store, 'readwrite');
                tx.objectStore(store).put(value);
                tx.oncomplete = () => res(true);
                tx.onerror = () => rej(tx.error);
            });
            const books = await all('books');
            const files = await all('files');
            const editedRoots = new Set(books.filter((b) => b.editedFromId).map((b) => b.editedFromId));
            const original = books.find((b) => b.format === 'epub' && b.fileRef && !b.editedFromId && !editedRoots.has(b.id));
            const file = files.find((f) => f.id === original.fileRef);
            const now = Date.now();
            // Duplicado exacto: mismo binario, mismo checksum.
            const dupBook = { ...original, id: 'book_e2e_dup', addedAt: new Date(now + 1000).toISOString(), updatedAt: new Date(now + 1000).toISOString() };
            const dupFile = { ...file, id: 'file_e2e_dup', bookId: 'book_e2e_dup' };
            dupBook.fileRef = dupFile.id;
            await put('books', dupBook);
            await put('files', dupFile);
            // Deteriorado: EPUB que no es un ZIP.
            const badBook = { ...original, id: 'book_e2e_bad', title: 'Cuaderno deteriorado', checksum: 'bad-e2e', fileSize: 14, coverRef: undefined, addedAt: new Date(now + 2000).toISOString(), updatedAt: new Date(now + 2000).toISOString() };
            const badFile = { id: 'file_e2e_bad', bookId: 'book_e2e_bad', name: 'cuaderno-danado.epub', mimeType: 'application/epub+zip', size: 14, blob: new Blob(['no es un epub'], { type: 'application/epub+zip' }), createdAt: new Date().toISOString() };
            badBook.fileRef = badFile.id;
            await put('books', badBook);
            await put('files', badFile);
            // Vacío: 0 bytes.
            const emptyBook = { ...original, id: 'book_e2e_empty', title: 'Cuaderno vacío', checksum: 'empty-e2e', fileSize: 0, coverRef: undefined, addedAt: new Date(now + 3000).toISOString(), updatedAt: new Date(now + 3000).toISOString() };
            const emptyFile = { id: 'file_e2e_empty', bookId: 'book_e2e_empty', name: 'vacio.epub', mimeType: 'application/epub+zip', size: 0, blob: new Blob([], { type: 'application/epub+zip' }), createdAt: new Date().toISOString() };
            emptyBook.fileRef = emptyFile.id;
            await put('books', emptyBook);
            await put('files', emptyFile);
            db.close();
            return { originalId: original.id, duplicateId: dupBook.id, badId: badBook.id, emptyId: emptyBook.id };
        }"""
    )


def select_text(page: Page, selector: str, needle: str) -> bool:
    ok = page.evaluate(
        """([selector, needle]) => {
            const surface = document.querySelector('[data-testid=editor-surface]');
            if (!surface) return false;
            const candidates = Array.from(surface.querySelectorAll(selector));
            for (const el of candidates) {
                const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
                let node;
                while ((node = walker.nextNode())) {
                    const index = node.textContent.indexOf(needle);
                    if (index >= 0) {
                        const range = document.createRange();
                        range.setStart(node, index);
                        range.setEnd(node, index + needle.length);
                        const selection = window.getSelection();
                        selection.removeAllRanges();
                        selection.addRange(range);
                        return true;
                    }
                }
            }
            return false;
        }""",
        [selector, needle],
    )
    page.wait_for_timeout(220)
    return bool(ok)


def surface_text(page: Page) -> str:
    return " ".join((page.locator("[data-testid=editor-surface]").inner_text() or "").split())


def reader_frame(page: Page):
    return page.frame_locator(".reader__stage iframe")


def frame_count(page: Page, selector: str) -> int:
    return page.evaluate(
        """(sel) => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            return doc ? doc.querySelectorAll(sel).length : 0;
        }""",
        selector,
    )


def wait_reader(page: Page, timeout: int = 30000) -> None:
    page.wait_for_selector(".reader .reader-top", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    reader_frame(page).locator("body").wait_for(timeout=timeout)
    page.wait_for_timeout(600)


def wait_text(page: Page, text: str, timeout: int = 15000) -> None:
    reader_frame(page).locator("body", has_text=text).wait_for(timeout=timeout)


def open_reader(page: Page) -> None:
    button = page.locator(".detail__actions, .detail").get_by_role("button", name="Leer", exact=True)
    if button.count() == 0:
        page.get_by_role("button", name="Seguir leyendo", exact=True).click()
    else:
        button.first.click()
    page.wait_for_selector(".reader", timeout=10000)


def back_to_detail(page: Page) -> None:
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro").click()
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(300)


def review_group_ids(page: Page, kind: str) -> list[str]:
    return page.evaluate(
        """(kind) => {
            const group = document.querySelector(`[data-testid=review-group-${kind}]`);
            if (!group) return [];
            return Array.from(group.querySelectorAll('[data-testid=review-item]')).map((el) => el.getAttribute('data-book-id') || '');
        }""",
        kind,
    )


def checked_count(page: Page, kind: str) -> int:
    return page.locator(f"[data-testid=review-group-{kind}] .review-item__check:checked").count()


# ---------------------------------------------------------------- escritorio ---
def test_desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 · Herramientas ==")
    context: BrowserContext = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    page.wait_for_timeout(400)

    # 0. Navegación: Herramientas en la barra lateral, sin tocar las cinco secciones.
    labels = [label.strip() for label in page.locator(".side-nav__link").all_inner_texts()]
    check(labels[:5] == ["Biblioteca", "Diario", "Colecciones", "Fuentes", "Traducciones"], f"La barra lateral conserva sus cinco primeras secciones ({labels[:5]})")
    check("Herramientas" in labels, f"La barra lateral incluye «Herramientas» ({labels})")
    check(text_of(page, ".sidebar__version") == "Pliego 0.17.0", f"El pie de la barra lateral dice «Pliego 0.17.0» ({text_of(page, '.sidebar__version')})")
    check(page.locator(".bottom-nav").is_hidden(), "En escritorio la barra inferior está oculta")
    check(page.locator(".app-header__tools").is_hidden(), "En escritorio el botón de cabecera de Herramientas está oculto (ya está en la barra lateral)")

    # 1. Importar libros reales para el editor y la revisión.
    summary = import_files(page, ["cuaderno-de-faros.epub", "manual-de-taller.pdf", "el-nombre-del-viento.epub", "cartas-del-faro.txt"])
    check("4 libros añadidos" in summary, f"Se importan los cuatro libros de partida: «{summary}»")
    books_before = store_records(page, "books")
    original = next(b for b in books_before if b.get("title") == "Cuaderno de faros")
    small_epub = next(b for b in books_before if b.get("title") == "El nombre del viento")
    pdf_book = next(b for b in books_before if b.get("format") == "pdf")
    original_id = str(original["id"])
    small_epub_id = str(small_epub["id"])
    pdf_id = str(pdf_book["id"])
    original_title = str(original["title"])

    # 2. Pantalla Herramientas con sus tres tarjetas.
    page.locator(".side-nav").get_by_role("link", name="Herramientas").click()
    page.wait_for_selector("[data-testid=tools-screen]", timeout=8000)
    page.wait_for_timeout(450)
    check(text_of(page, ".page-head__title") == "Herramientas", "La pantalla de Herramientas se titula «Herramientas»")
    for testid, title in [("tool-edit", "Editar un libro"), ("tool-review", "Revisar la biblioteca"), ("tool-folder", "Añadir una carpeta")]:
        card = page.locator(f"[data-testid={testid}]")
        check(card.count() == 1 and title in card.inner_text(), f"La tarjeta «{title}» está presente")
    check(overflow_x(page) <= 0, f"Herramientas en escritorio no desborda en horizontal ({overflow_x(page):.0f}px)")
    shot(page, "290-herramientas.png")

    # 3. Editor: solo EPUB reales en la lista.
    page.locator("[data-testid=tool-edit] button").click()
    page.wait_for_selector("[data-testid=editor-picker]", timeout=8000)
    page.wait_for_timeout(450)
    pick_ids = page.evaluate("() => Array.from(document.querySelectorAll('[data-testid=editor-pick-book]')).map((el) => el.getAttribute('data-book-id'))")
    pick_text = text_of(page, "[data-testid=editor-picker]")
    check(len(pick_ids) == 2 and set(pick_ids) == {original_id, small_epub_id}, f"El editor solo lista los dos EPUB reales, no el PDF ({pick_ids})")
    check("Cuaderno de faros" in pick_text and "El nombre del viento" in pick_text and "manual-de-taller" not in pick_text.lower(), "La lista muestra los EPUB y no el PDF")
    check("EPUB reales" in pick_text, "La lista explica que solo se editan EPUB reales")
    shot(page, "291-editor-lista.png")

    # Un PDF por URL directa muestra un error claro y no abre el editor.
    page.goto(BASE_URL + f"#/herramientas/editor/{pdf_id}", wait_until="networkidle")
    page.wait_for_selector("[data-testid=editor-screen]", timeout=10000)
    page.wait_for_timeout(600)
    error_text = text_of(page, "[data-testid=editor-screen]")
    check("No se puede editar este libro" in error_text and "EPUB" in error_text, f"Un PDF abierto por URL directa se rechaza con un mensaje claro ({error_text[:120]})")

    # 4. Abrir el EPUB en el editor.
    page.goto(BASE_URL + "#/herramientas/editor", wait_until="networkidle")
    page.wait_for_selector("[data-testid=editor-pick-book]", timeout=10000)
    page.locator(f'[data-testid=editor-pick-book][data-book-id="{original_id}"]').click()
    page.wait_for_selector("[data-testid=editor-surface]", timeout=20000)
    page.wait_for_timeout(700)
    chapter_labels = [label.strip() for label in page.locator("[data-testid^=editor-chapter-]").all_inner_texts()]
    check(len(chapter_labels) == 4, f"El editor carga los cuatro capítulos del EPUB ({len(chapter_labels)})")
    check(any("I. La luz del norte" in label for label in chapter_labels), "El índice del editor muestra el primer capítulo con su título")
    check(page.locator("[data-testid=editor-dirty]").count() == 0, "Al abrir no hay cambios sin guardar")
    toolbar_buttons = page.locator(".editor-toolbar button").count()
    check(toolbar_buttons >= 14, f"La barra del editor muestra sus herramientas ({toolbar_buttons} botones)")
    check(overflow_x(page) <= 0, f"El editor en escritorio no desborda en horizontal ({overflow_x(page):.0f}px)")
    shot(page, "292-editor-barra.png")

    surface = page.locator("[data-testid=editor-surface]")
    check(surface.locator("p").count() == 3, "El primer capítulo tiene tres párrafos antes de editar")

    # 5. Borrar el segundo párrafo entero.
    deleted_needle = "El farero subió la escalera de caracol"
    surface.locator("p").nth(1).click()
    page.locator("[data-testid=tool-delete]").click()
    page.wait_for_timeout(300)
    check(surface.locator("p").count() == 2, "Borrar con el cursor dentro de un párrafo elimina el párrafo entero")
    check(deleted_needle not in surface_text(page), "El párrafo borrado desaparece de la superficie")
    check(page.locator("[data-testid=editor-dirty]").count() == 1, "Tras editar aparece el indicador «Cambios sin guardar»")

    # 6. Insertar párrafo, escribir, deshacer y rehacer.
    marker = "Párrafo nuevo de la prueba E2E de Herramientas."
    surface.click()
    page.keyboard.press("Control+End")
    page.locator("[data-testid=tool-insert-paragraph]").click()
    page.wait_for_timeout(200)
    page.keyboard.type(marker)
    page.wait_for_timeout(300)
    check(marker in surface_text(page), "Insertar párrafo añade un párrafo y permite escribir en él")
    page.locator("[data-testid=tool-undo]").click()
    page.wait_for_timeout(350)
    check(marker not in surface_text(page), "Deshacer retira el texto recién escrito")
    page.locator("[data-testid=tool-redo]").click()
    page.wait_for_timeout(350)
    check(marker in surface_text(page), "Rehacer recupera el texto escrito")

    # 7. Formato: negrita, cursiva, subrayado y tachado sobre una palabra.
    check(select_text(page, "p", "nuevo"), "Se selecciona una palabra del párrafo nuevo")
    page.locator("[data-testid=tool-bold]").click()
    page.wait_for_timeout(250)
    check(surface.locator("b, strong").count() >= 1, "La negrita aplica formato al texto seleccionado")
    page.locator("[data-testid=tool-italic]").click()
    page.wait_for_timeout(250)
    check(surface.locator("i, em").count() >= 1, "La cursiva aplica formato al texto seleccionado")
    page.locator("[data-testid=tool-underline]").click()
    page.wait_for_timeout(250)
    check(surface.locator("u").count() >= 1, "El subrayado aplica formato al texto seleccionado")
    page.locator("[data-testid=tool-strike]").click()
    page.wait_for_timeout(250)
    check(surface.locator("s, strike, del").count() >= 1, "El tachado aplica formato al texto seleccionado")

    # 8. Encabezado y lista en párrafos nuevos.
    surface.click()
    page.keyboard.press("Control+End")
    page.locator("[data-testid=tool-insert-paragraph]").click()
    page.wait_for_timeout(150)
    page.keyboard.type("Título de prueba")
    page.wait_for_timeout(200)
    check(select_text(page, "p", "Título de prueba"), "Se selecciona el párrafo para convertirlo en encabezado")
    page.locator("[data-testid=tool-h2]").click()
    page.wait_for_timeout(300)
    check(surface.locator("h2", has_text="Título de prueba").count() == 1, "El botón de encabezado convierte el párrafo en H2")
    page.keyboard.press("Control+End")
    page.locator("[data-testid=tool-insert-paragraph]").click()
    page.wait_for_timeout(150)
    page.keyboard.type("Elemento de lista de prueba")
    page.wait_for_timeout(200)
    page.locator("[data-testid=tool-ul]").click()
    page.wait_for_timeout(300)
    check(surface.locator("ul li", has_text="Elemento de lista de prueba").count() == 1, "El botón de lista crea una lista con el texto")

    # 9. Insertar imagen con texto alternativo y pie.
    page.locator("[data-testid=tool-image]").click()
    page.wait_for_selector("[data-testid=editor-image-input]", timeout=5000)
    page.wait_for_timeout(250)
    insert_button = page.locator("[data-testid=editor-image-insert]")
    check(insert_button.is_disabled(), "Sin archivo ni texto alternativo no se puede insertar la imagen")
    page.locator("[data-testid=editor-image-input]").set_input_files(str(FIX / "lustre.png"))
    page.wait_for_timeout(300)
    check(insert_button.is_disabled(), "Con archivo pero sin texto alternativo sigue deshabilitado insertar")
    page.locator("[data-testid=editor-image-alt]").fill("Un farol encendido junto al mar")
    page.locator("[data-testid=editor-image-caption]").fill("Lustre del faro")
    page.wait_for_timeout(250)
    check(insert_button.is_enabled(), "Con archivo y texto alternativo se habilita insertar la imagen")
    shot(page, "293-editor-imagen-dialogo.png")
    insert_button.click()
    page.wait_for_timeout(650)
    check(surface.locator("figure img").count() == 1, "La imagen se inserta como figura dentro del capítulo")
    check(surface.locator("figure img").first.get_attribute("alt") == "Un farol encendido junto al mar", "La imagen conserva el texto alternativo")
    check(surface.locator("figcaption", has_text="Lustre del faro").count() == 1, "La imagen conserva el pie de foto")
    shot(page, "294-editor-imagen-insertada.png")

    # 10. Cambiar el título y guardar la versión editada.
    new_title = "Cuaderno de faros (edición E2E)"
    page.locator("[data-testid=editor-title-input]").fill(new_title)
    page.wait_for_timeout(200)
    page.locator("[data-testid=editor-save]").click()
    page.wait_for_function("() => location.hash.startsWith('#/book/')", timeout=30000)
    page.wait_for_selector(".detail__title", timeout=15000)
    page.wait_for_timeout(500)
    check(text_of(page, ".detail__title") == new_title, f"La versión guardada usa el título nuevo ({text_of(page, '.detail__title')})")
    detail_text = text_of(page, ".detail")
    check("Versión editada" in detail_text, "La ficha de la versión nueva muestra la insignia «Versión editada»")
    edited_from = page.locator("[data-testid=edited-from]")
    check(edited_from.count() == 1 and original_title in edited_from.inner_text(), f"La ficha dice «Versión editada de …» con el título original ({text_of(page, '[data-testid=edited-from]')})")
    edited_link = edited_from.locator("a")
    check(edited_link.count() == 1 and f"#/book/{original_id}" in (edited_link.first.get_attribute("href") or ""), "La ficha enlaza con el libro original")
    edited_id = page.url.split("#/book/")[-1].split("?")[0]
    shot(page, "295-version-editada-ficha.png")

    # 11. El original sigue intacto y enlaza con su versión editada.
    edited_link.first.click()
    page.wait_for_selector("[data-testid=edited-version]", timeout=8000)
    page.wait_for_timeout(350)
    check(text_of(page, ".detail__title") == original_title, "El libro original conserva su título")
    check("Hay una versión editada" in text_of(page, "[data-testid=edited-version]"), "La ficha del original avisa de que hay una versión editada")
    open_reader(page)
    wait_reader(page)
    check(deleted_needle in reader_frame(page).locator("body").inner_text(), "El lector del original conserva el párrafo que se borró en la versión editada")
    check(marker not in reader_frame(page).locator("body").inner_text(), "El lector del original no contiene el texto nuevo de la versión editada")
    back_to_detail(page)

    # 12. El lector abre la versión editada con el texto, la lista y la imagen nuevos.
    page.goto(BASE_URL + f"#/book/{edited_id}", wait_until="networkidle")
    page.wait_for_selector(".detail__title", timeout=10000)
    page.wait_for_timeout(400)
    open_reader(page)
    wait_reader(page)
    wait_text(page, marker)
    body = reader_frame(page).locator("body").inner_text()
    check(marker in body, "El lector de la versión editada muestra el párrafo nuevo")
    check(deleted_needle not in body, "El lector de la versión editada no muestra el párrafo borrado")
    check("Título de prueba" in body and "Elemento de lista de prueba" in body, "El lector muestra el encabezado y la lista creados en el editor")
    check(frame_count(page, "figure img") >= 1, "El lector muestra la imagen insertada")
    check("Lustre del faro" in body, "El lector muestra el pie de la imagen insertada")
    check(page.locator(".reader-top__title").inner_text().strip() == new_title, "La barra del lector muestra el título nuevo")
    shot(page, "296-lector-version-editada.png")
    back_to_detail(page)

    # 13. Revisión: duplicado, deteriorado, vacío y muy pequeño.
    ids = clone_review_books(page)
    page.evaluate("() => window.dispatchEvent(new Event('pliego:library-changed'))")
    page.wait_for_timeout(700)
    page.goto(BASE_URL + "#/herramientas", wait_until="networkidle")
    page.wait_for_selector("[data-testid=tools-screen]", timeout=8000)
    page.locator("[data-testid=tool-review] button").click()
    page.wait_for_selector("[data-testid=review-screen]", timeout=8000)
    page.wait_for_timeout(400)
    check(text_of(page, ".empty__title") == "Comprueba el estado de tus libros", "La revisión empieza con un estado vacío que explica el análisis")
    page.locator("[data-testid=review-analyze]").click()
    page.wait_for_selector("[data-testid=review-summary]", timeout=45000)
    page.wait_for_timeout(600)
    summary_text = text_of(page, "[data-testid=review-summary]")
    check("8 libros analizados" in summary_text, f"El análisis recorre los ocho libros reales ({summary_text})")
    dup_ids = review_group_ids(page, "duplicate")
    check(set(dup_ids) == {small_epub_id, ids["duplicateId"]}, f"El grupo de duplicados tiene el EPUB y su clon exacto ({dup_ids})")
    check(edited_id not in dup_ids and original_id not in dup_ids, "Ni la versión editada ni su original se tratan como duplicados")
    check(page.locator("[data-testid=review-group-duplicate]").get_by_text("Conservar", exact=True).count() == 1, "El grupo de duplicados recomienda cuál conservar")
    keep_item = page.locator("[data-testid=review-group-duplicate] .review-item.is-keep")
    check(keep_item.count() == 1 and keep_item.locator(".review-item__check").is_checked() is False, "La copia recomendada para conservar no viene marcada")
    check(checked_count(page, "duplicate") == 1, "En duplicados solo viene marcada la copia no recomendada")
    check(review_group_ids(page, "damaged") == [ids["badId"]] and checked_count(page, "damaged") == 1, "El EPUB deteriorado aparece en su grupo y viene marcado")
    check(review_group_ids(page, "empty") == [ids["emptyId"]] and checked_count(page, "empty") == 1, "El EPUB vacío aparece en su grupo y viene marcado")
    small_ids = review_group_ids(page, "small")
    check(len(small_ids) == 1 and checked_count(page, "small") == 0, f"El aviso de archivo muy pequeño aparece sin marcar ({small_ids})")
    check("5 KB" in text_of(page, "[data-testid=review-group-small]"), "El grupo de muy pequeños explica el umbral de 5 KB")
    check("3 libros seleccionados" in text_of(page, "[data-testid=review-bar]"), f"La barra de selección suma los tres libros marcados ({text_of(page, '[data-testid=review-bar]')})")
    check(overflow_x(page) <= 0, f"La revisión en escritorio no desborda en horizontal ({overflow_x(page):.0f}px)")
    shot(page, "297-revision-grupos.png", full_page=True)

    # 14. Quitar selección y volver a seleccionar en un grupo.
    damaged = page.locator("[data-testid=review-group-damaged]")
    damaged.get_by_role("button", name="Quitar selección").click()
    page.wait_for_timeout(300)
    check(checked_count(page, "damaged") == 0 and "2 libros seleccionados" in text_of(page, "[data-testid=review-bar]"), "Quitar selección desmarca el grupo y actualiza la barra")
    damaged.get_by_role("button", name="Seleccionar todos").click()
    page.wait_for_timeout(300)
    check(checked_count(page, "damaged") == 1 and "3 libros seleccionados" in text_of(page, "[data-testid=review-bar]"), "Seleccionar todos vuelve a marcar el grupo")
    page.locator("[data-testid=review-group-duplicate]").get_by_role("button", name="Seleccionar todos").click()
    page.wait_for_timeout(300)
    check(keep_item.locator(".review-item__check").is_checked() is False, "Seleccionar todos en duplicados nunca marca la copia recomendada")
    shot(page, "298-revision-seleccion.png", full_page=True)

    # 15. Confirmación con número de libros y MB, y borrado en lote.
    page.locator("[data-testid=review-delete-button]").click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    page.wait_for_timeout(300)
    confirm_text = text_of(page, "[role=dialog]")
    check("Se eliminarán 3 libros" in confirm_text, f"La confirmación indica cuántos libros se eliminarán ({confirm_text[:140]})")
    check("MB" in confirm_text and "liberarán" in confirm_text, "La confirmación indica cuántos MB se liberarán")
    shot(page, "299-revision-confirmar.png")
    page.locator("[role=dialog]").get_by_role("button", name="Eliminar", exact=False).click()
    page.wait_for_selector("[data-testid=review-result]", timeout=45000)
    page.wait_for_timeout(900)
    result_text = text_of(page, "[data-testid=review-result]")
    check("3 libros eliminados" in result_text and "liberados" in result_text, f"Al terminar se resume el borrado ({result_text})")
    summary_after = text_of(page, "[data-testid=review-summary]")
    check("5 libros analizados" in summary_after, f"Tras borrar se re-analiza la biblioteca ({summary_after})")
    remaining_ids = {b["id"] for b in store_records(page, "books")}
    check({ids["duplicateId"], ids["badId"], ids["emptyId"]}.isdisjoint(remaining_ids), "Los tres libros borrados desaparecen de IndexedDB")
    check({original_id, edited_id, pdf_id}.issubset(remaining_ids), "El original, la versión editada y el PDF siguen en la biblioteca")
    file_ids = {f["id"] for f in store_records(page, "files")}
    removed_files = {"file_e2e_dup", "file_e2e_bad", "file_e2e_empty"}
    check(removed_files.isdisjoint(file_ids), f"Los binarios de los libros borrados desaparecen de IndexedDB ({len(file_ids)} archivos restantes)")
    kept_books = store_records(page, "books")
    check(all(b.get("fileRef") in file_ids for b in kept_books), "Cada libro que queda conserva su archivo binario")
    check("Última limpieza" in result_text, "El resumen de la limpieza permanece visible")
    shot(page, "300-revision-tras-borrar.png", full_page=True)

    # 16. Estado sano: se eliminan los dos avisos pequeños y la biblioteca queda limpia.
    check(len(review_group_ids(page, "small")) == 2, "Tras borrar el duplicado, los dos libros pequeños quedan como único aviso")
    page.locator("[data-testid=review-group-small]").get_by_role("button", name="Seleccionar todos").click()
    page.wait_for_timeout(300)
    check("2 libros seleccionados" in text_of(page, "[data-testid=review-bar]"), "Seleccionar todos en pequeños marca los dos avisos")
    page.locator("[data-testid=review-delete-button]").click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    page.wait_for_timeout(250)
    check("Se eliminarán 2 libros" in text_of(page, "[role=dialog]"), "La confirmación indica los dos libros pequeños que se eliminarán")
    page.locator("[role=dialog]").get_by_role("button", name="Eliminar", exact=False).click()
    page.wait_for_selector(".empty__title", timeout=30000)
    page.wait_for_timeout(800)
    check(text_of(page, ".empty__title") == "Tu biblioteca está sana", f"Sin avisos, la revisión muestra «Tu biblioteca está sana» ({text_of(page, '.empty__title')})")
    shot(page, "301-revision-sana.png", full_page=True)

    # 17. Añadir una carpeta desde Herramientas con subcarpetas reales.
    page.goto(BASE_URL + "#/herramientas", wait_until="networkidle")
    page.wait_for_selector("[data-testid=tools-screen]", timeout=8000)
    page.locator("[data-testid=tool-folder] button").click()
    page.wait_for_selector("[data-testid=folder-input]", timeout=5000)
    page.wait_for_timeout(300)
    dialog_text = text_of(page, "[role=dialog]")
    check("Añadir una carpeta" in dialog_text and "subcarpetas" in dialog_text, "El diálogo de carpeta explica que recorre las subcarpetas")
    shot(page, "302-carpeta-dialogo.png")
    page.locator("[data-testid=folder-input]").set_input_files(str(FIX / "carpeta-prueba"))
    page.wait_for_selector("[data-testid=folder-summary]", timeout=60000)
    page.wait_for_timeout(600)
    stats = page.evaluate(
        """() => Object.fromEntries(Array.from(document.querySelectorAll('[data-testid=folder-summary] .folder-import__stat')).map((el) => [el.getAttribute('data-kind'), Number(el.querySelector('.folder-import__stat-count').textContent)]))"""
    )
    check(stats == {"imported": 2, "duplicates": 2, "unsupported": 1, "errors": 1}, f"El resumen de carpeta cuenta añadidos, duplicados, no admitidos y errores ({stats})")
    folder_text = text_of(page, "[data-testid=folder-summary]")
    check("carpeta-prueba" in folder_text and "6 archivos encontrados" in folder_text, f"El resumen identifica la carpeta y los seis archivos encontrados ({folder_text[:160]})")
    check("1 oculto o del sistema ignorado" in folder_text, "El resumen indica que se ignoró el archivo oculto")
    details_errors = page.locator("[data-testid=folder-details-errors]")
    details_duplicates = page.locator("[data-testid=folder-details-duplicates]")
    details_unsupported = page.locator("[data-testid=folder-details-unsupported]")
    check(details_errors.count() == 1 and details_duplicates.count() == 1 and details_unsupported.count() == 1, "El resumen ofrece los detalles desplegables de errores, duplicados y no admitidos")
    details_errors.locator("summary").click()
    details_unsupported.locator("summary").click()
    details_duplicates.locator("summary").click()
    page.wait_for_timeout(250)
    check("danado.pdf" in text_of(page, "[data-testid=folder-details-errors]"), "El detalle de errores nombra el PDF dañado de la subcarpeta")
    check("ajeno.mobi" in text_of(page, "[data-testid=folder-details-unsupported]"), "El detalle de no admitidos nombra el MOBI")
    check("cuaderno-de-faros.epub" in text_of(page, "[data-testid=folder-details-duplicates]"), "El detalle de duplicados nombra el EPUB repetido")
    check(".oculto" not in folder_text, "El archivo oculto no aparece en el resumen")
    shot(page, "303-carpeta-resumen.png")
    page.locator("[role=dialog]").get_by_role("button", name="Cerrar", exact=True).last.click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)
    books_after = store_records(page, "books")
    titles_after = {b["title"] for b in books_after}
    check(len(books_after) == 5 and "Cartas del faro" in titles_after and "Notas de taller" in titles_after, f"La carpeta añade los dos TXT de las subcarpetas a la biblioteca ({sorted(titles_after)})")

    check(not errors, f"Escritorio: sin errores de consola ({len(errors)}): {errors[:3]}")
    context.close()


# -------------------------------------------------------------------- móvil ---
def test_mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 · Herramientas ==")
    context: BrowserContext = browser.new_context(viewport=MOBILE, locale="es-ES", is_mobile=True, has_touch=True, device_scale_factor=2)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL)
    clear_all_local_data(page)
    page.reload()
    page.wait_for_selector(".app-header", timeout=15000)
    page.wait_for_timeout(400)

    # 1. Acceso en la cabecera y barra inferior con cinco pestañas.
    bottom_labels = [label.strip() for label in page.locator(".bottom-nav__link").all_inner_texts()]
    check(len(bottom_labels) == 5, f"La barra inferior mantiene cinco pestañas, sin sexta de Herramientas ({bottom_labels})")
    check("Herramientas" not in bottom_labels, "Herramientas no ocupa una pestaña de la barra inferior")
    tools_button = page.locator(".app-header__tools")
    check(tools_button.is_visible(), "En móvil hay botón de Herramientas en la cabecera")
    check(overflow_x(page) <= 0, f"La cabecera móvil no desborda en horizontal ({overflow_x(page):.0f}px)")

    # 2. Añadir una carpeta desde «Añadir libros» con la biblioteca vacía.
    open_add_dialog(page)
    add_text = text_of(page, "[role=dialog]")
    check("Añadir una carpeta" in add_text, "«Añadir libros» ofrece también «Añadir una carpeta»")
    folder_dir = str(FIX / "carpeta-prueba")
    try:
        with page.expect_file_chooser(timeout=6000) as chooser_info:
            page.locator("[role=dialog]").get_by_role("button", name="Añadir una carpeta").click()
        chooser_info.value.set_files(folder_dir)
    except Exception:
        # Si el entorno no entrega el selector de carpeta, se rellena el mismo input
        # que la app ya ha configurado en modo carpeta (webkitdirectory).
        page.locator("[data-testid=add-file-input]").set_input_files(folder_dir)
    page.wait_for_selector("[data-testid=folder-summary]", timeout=60000)
    page.wait_for_timeout(600)
    stats = page.evaluate(
        """() => Object.fromEntries(Array.from(document.querySelectorAll('[role=dialog] [data-testid=folder-summary] .folder-import__stat')).map((el) => [el.getAttribute('data-kind'), Number(el.querySelector('.folder-import__stat-count').textContent)]))"""
    )
    check(stats == {"imported": 3, "duplicates": 1, "unsupported": 1, "errors": 1}, f"Móvil: carpeta desde «Añadir libros» con biblioteca vacía importa 3 y resume el resto ({stats})")
    check(overflow_x(page) <= 0, f"El resumen de carpeta en móvil no desborda en horizontal ({overflow_x(page):.0f}px)")
    shot(page, "304-movil-carpeta-resumen.png")
    close_dialog(page)
    page.wait_for_selector(".book-card", timeout=10000)
    check(page.locator(".shelf-section--all .book-card").count() == 3, "Móvil: los tres libros de la carpeta aparecen en la biblioteca")

    # 3. Herramientas en móvil: tres tarjetas y sin desbordes.
    tools_button.click()
    page.wait_for_selector("[data-testid=tools-screen]", timeout=8000)
    page.wait_for_timeout(450)
    check(text_of(page, ".page-head__title") == "Herramientas", "Móvil: el botón de cabecera abre Herramientas")
    check(page.locator(".tool-card").count() == 3, "Móvil: Herramientas muestra sus tres tarjetas")
    check(overflow_x(page) <= 0, f"Herramientas en móvil no desborda en horizontal ({overflow_x(page):.0f}px)")
    shot(page, "305-movil-herramientas.png")

    # 4. Editor en móvil: solo el EPUB real y barra compacta usable.
    page.locator("[data-testid=tool-edit] button").click()
    page.wait_for_selector("[data-testid=editor-picker]", timeout=8000)
    page.wait_for_timeout(400)
    check(page.locator("[data-testid=editor-pick-book]").count() == 1, "Móvil: el editor solo ofrece el EPUB real")
    page.locator("[data-testid=editor-pick-book]").first.click()
    page.wait_for_selector("[data-testid=editor-surface]", timeout=20000)
    page.wait_for_timeout(700)
    check(page.locator("[data-testid=editor-surface]").is_visible(), "Móvil: el editor abre el capítulo en la superficie editable")
    check(page.locator(".editor-toolbar button").count() >= 14, "Móvil: la barra de herramientas del editor está disponible")
    check(overflow_x(page) <= 0, f"El editor en móvil no desborda en horizontal ({overflow_x(page):.0f}px)")
    shot(page, "306-movil-editor.png")

    # 5. Revisión en móvil: los dos TXT pequeños aparecen sin marcar.
    tools_button.click()
    page.wait_for_selector("[data-testid=tools-screen]", timeout=8000)
    page.locator("[data-testid=tool-review] button").click()
    page.wait_for_selector("[data-testid=review-screen]", timeout=8000)
    page.wait_for_timeout(350)
    page.locator("[data-testid=review-analyze]").click()
    page.wait_for_selector("[data-testid=review-summary]", timeout=45000)
    page.wait_for_timeout(600)
    mobile_summary = text_of(page, "[data-testid=review-summary]")
    check("3 libros analizados" in mobile_summary, f"Móvil: la revisión analiza los tres libros ({mobile_summary})")
    small_ids = review_group_ids(page, "small")
    check(len(small_ids) == 2 and checked_count(page, "small") == 0, f"Móvil: los dos TXT pequeños aparecen en su grupo sin marcar ({small_ids})")
    check(overflow_x(page) <= 0, f"La revisión en móvil no desborda en horizontal ({overflow_x(page):.0f}px)")
    shot(page, "307-movil-revision.png", full_page=True)

    check(not errors, f"Móvil: sin errores de consola ({len(errors)}): {errors[:3]}")
    context.close()


def main() -> int:
    executable = os.environ.get("FOLIO_CHROMIUM")
    if not executable and Path("/usr/bin/chromium").exists():
        executable = "/usr/bin/chromium"
    print(f"Pliego · E2E de Herramientas · {BASE_URL}")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=executable, headless=True)
        try:
            test_desktop(browser)
            test_mobile(browser)
        finally:
            browser.close()
    print(f"\nResultado: {len(passed)} comprobaciones correctas, {len(failures)} fallos")
    if failures:
        print("\nFallos:")
        for item in failures:
            print(f"  - {item}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
