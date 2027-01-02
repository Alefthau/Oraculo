#!/usr/bin/env python3
"""
Prueba E2E del buscador de Pliego 0.18.1 con una biblioteca grande: 5000 libros
reales en IndexedDB (título, subtítulo, autoría, etiquetas, editorial, ISBN,
fecha y colecciones).

Comprueba:
  * que el buscador abre con 5000 libros y sigue respondiendo;
  * que al escribir 1, 2 o 3 letras no se lanza la búsqueda: no hay resultados,
    no hay sección de resultados y aparece el aviso «Escribe al menos 4 letras
    para buscar en tu biblioteca»;
  * que escribir no bloquea: se mide el tiempo de tecleo y la tarea más larga
    del hilo principal mientras se escribe;
  * que a partir de la 4.ª letra aparecen resultados, con el total exacto y
    como mucho 60 tarjetas pintadas, y que «Mostrar más» añade otras 60;
  * que la URL solo cambia con retardo (?q=), que recargar con ?q= mantiene la
    búsqueda y que Enter la aplica al momento;
  * que las tildes y mayúsculas no importan («CRÓNICA» = «cronica»), que las
    colecciones se buscan por su nombre y que sin coincidencias se avisa.

Escritorio 1440×900 y móvil 390×844, cero errores de consola.
Genera las capturas 380–384 en `capturas/`.

Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/search.py

Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
    FOLIO_LIBROS     tamaño de la biblioteca simulada (por defecto 5000)
"""
from __future__ import annotations

import os
import sys
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import Browser, BrowserContext, Page, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}
LIBROS = int(os.environ.get("FOLIO_LIBROS", "5000"))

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


def text_of(page: Page, selector: str) -> str:
    locator = page.locator(selector)
    if locator.count() == 0:
        return ""
    return " ".join((locator.first.inner_text() or "").split())


def overflow_x(page: Page) -> float:
    return page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")


def seed_library(page: Page, count: int) -> dict[str, int]:
    """Crea en IndexedDB una biblioteca determinista de `count` libros.

    Devuelve los totales esperados de cada búsqueda de la prueba, calculados
    con la misma normalización que usa la app (minúsculas y sin tildes).
    """
    return page.evaluate(
        """async (count) => {
            const db = await new Promise((res, rej) => {
                const r = indexedDB.open('folio');
                r.onsuccess = () => res(r.result);
                r.onerror = () => rej(r.error);
            });
            const putAll = (store, values) =>
                new Promise((res, rej) => {
                    const tx = db.transaction(store, 'readwrite');
                    for (const value of values) tx.objectStore(store).put(value);
                    tx.oncomplete = () => res(true);
                    tx.onerror = () => rej(tx.error);
                    tx.onabort = () => rej(tx.error || new Error('abortada'));
                });
            const now = Date.now();
            const authors = Array.from({ length: 40 }, (_, i) => ({ id: `a${i}`, name: `Autora Apellido${i}` }));
            const tags = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, name: `Etiqueta ${i}` }));
            const books = [];
            for (let i = 0; i < count; i += 1) {
                const kind = i % 3;
                const title =
                    kind === 0 ? `El faro de la isla ${i}` : kind === 1 ? `Crónica del norte ${i}` : `Novela de la marea ${i}`;
                books.push({
                    id: `b${i}`,
                    title,
                    subtitle: i % 5 === 0 ? 'Edición conmemorativa' : undefined,
                    format: 'epub',
                    authorIds: [`a${i % 40}`],
                    tagIds: [`t${i % 12}`],
                    publisher: `Editorial ${i % 50}`,
                    isbn: `978-84-${10000 + i}`,
                    publicationDate: String(1900 + (i % 120)),
                    addedAt: new Date(now - i * 60000).toISOString(),
                    updatedAt: new Date(now - i * 60000).toISOString(),
                    readingStatus: 'unread',
                    favorite: i % 17 === 0,
                });
            }
            const collections = [0, 1, 2, 3, 4].map((n) => ({
                id: `c${n}`,
                name: `Serie Bruma ${n}`,
                bookIds: books.filter((_, index) => index % 100 === n).map((book) => book.id),
                createdAt: new Date(now).toISOString(),
                updatedAt: new Date(now).toISOString(),
            }));
            await putAll('authors', authors);
            await putAll('tags', tags);
            await putAll('books', books);
            await putAll('collections', collections);
            db.close();
            const norm = (value) =>
                String(value)
                    .toLowerCase()
                    .normalize('NFD')
                    .replace(/[\\u0300-\\u036f]/g, '')
                    .replace(/\\s+/g, ' ')
                    .trim();
            const haystack = (book) =>
                norm(
                    [
                        book.title,
                        book.subtitle || '',
                        `Autora Apellido${book.authorIds[0].slice(1)}`,
                        book.publisher,
                        book.isbn,
                        book.publicationDate,
                        `Etiqueta ${book.tagIds[0].slice(1)}`,
                    ].join(' '),
                );
            const countIn = (token) => books.filter((book) => haystack(book).includes(token)).length;
            return {
                books: books.length,
                faro: countIn('faro'),
                cronica: countIn('cronica'),
                marea: countIn('marea'),
                brumaBooks: books.filter((_, index) => index % 100 < collections.length).length,
                brumaCollections: collections.filter((collection) => norm(collection.name).includes('bruma')).length,
                zzzz: countIn('zzzz'),
            };
        }""",
        count,
    )


def install_probe(page: Page) -> None:
    """Mide dentro de la página: de la última tecla al primer resultado pintado."""
    page.evaluate(
        """() => {
            if (window.__probeObserver) window.__probeObserver.disconnect();
            window.__probe = { lastInput: 0, firstCard: 0, summary: 0 };
            if (!window.__probeInput) {
                window.__probeInput = true;
                document.addEventListener('input', () => { window.__probe.lastInput = performance.now(); }, true);
            }
            window.__probeObserver = new MutationObserver(() => {
                const probe = window.__probe;
                if (!probe.firstCard && document.querySelector('.book-card')) probe.firstCard = performance.now();
                if (!probe.summary && document.querySelector('.search-results__summary')) probe.summary = performance.now();
            });
            window.__probeObserver.observe(document.body, { childList: true, subtree: true });
        }"""
    )


def reset_probe(page: Page) -> None:
    page.evaluate("() => { window.__probe = { lastInput: 0, firstCard: 0, summary: 0 }; }")


def probe_latency(page: Page) -> float:
    """Milisegundos entre la última tecla y el primer resultado pintado (-1 si no hubo)."""
    probe = page.evaluate("() => window.__probe")
    if not probe or not probe.get("lastInput") or not probe.get("firstCard"):
        return -1.0
    return float(probe["firstCard"] - probe["lastInput"])


def install_long_task_observer(page: Page) -> None:
    page.evaluate(
        """() => {
            window.__longTasks = [];
            if (window.__longTaskObserver) window.__longTaskObserver.disconnect();
            window.__longTaskObserver = new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) window.__longTasks.push(entry.duration);
            });
            window.__longTaskObserver.observe({ entryTypes: ['longtask'] });
        }"""
    )


def worst_long_task(page: Page) -> float:
    return float(page.evaluate("() => Math.max(0, ...(window.__longTasks || []))"))


def reset_long_tasks(page: Page) -> None:
    page.evaluate("() => { window.__longTasks = []; }")


def open_search_with_library(page: Page) -> float:
    """Recarga la app directamente en #/search y devuelve lo que tarda en abrir."""
    page.evaluate("() => { location.hash = '#/search'; }")
    page.wait_for_timeout(120)
    start = time.perf_counter()
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector(".search-form__input", timeout=60000)
    page.wait_for_selector(".search-suggestions", timeout=60000)
    return (time.perf_counter() - start) * 1000


def hash_of(page: Page) -> str:
    return str(page.evaluate("() => location.hash"))


# ---------------------------------------------------------------- escritorio ---
def test_desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 · Buscador con 5000 libros ==")
    context: BrowserContext = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=20000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=20000)
    page.wait_for_timeout(300)

    seed_start = time.perf_counter()
    expected = seed_library(page, LIBROS)
    seed_ms = (time.perf_counter() - seed_start) * 1000
    print(f"  info  {expected['books']} libros simulados en IndexedDB ({seed_ms:.0f} ms)")
    check(expected["books"] == LIBROS, f"La biblioteca simulada tiene {expected['books']} libros")
    check(expected["faro"] > 60, f"Hay {expected['faro']} libros con «faro» para probar el límite de resultados")

    open_ms = open_search_with_library(page)
    check(open_ms < 6000, f"El buscador abre con {expected['books']} libros en {open_ms:.0f} ms")
    meta = text_of(page, ".search-suggestions__meta")
    check(
        f"{expected['books']} libros" in meta and "5 colecciones" in meta and "40 autores" in meta,
        f"La pantalla vacía resume la biblioteca grande: «{meta}»",
    )
    check(page.locator(".search-min-length, [data-testid=search-min-length]").count() == 0, "Sin texto no se muestra el aviso de mínimo")

    field = page.locator(".search-form__input")
    field.click()

    # 1. Con 1, 2 y 3 letras no se busca: no hay resultados ni cuelgues.
    install_long_task_observer(page)
    typed_start = time.perf_counter()
    page.keyboard.type("far", delay=30)
    typed_ms = (time.perf_counter() - typed_start) * 1000
    check(field.input_value() == "far", f"El campo muestra lo escrito al instante («{field.input_value()}»)")
    check(typed_ms < 1500, f"Teclear 3 letras con 5000 libros no se atasca ({typed_ms:.0f} ms)")
    page.wait_for_timeout(900)
    hint = page.locator("[data-testid=search-min-length]")
    check(hint.count() == 1, "Con 3 letras aparece el aviso de mínimo")
    check(
        text_of(page, "[data-testid=search-min-length]") == "Escribe al menos 4 letras para buscar en tu biblioteca",
        f"El aviso dice «Escribe al menos 4 letras para buscar en tu biblioteca» ({text_of(page, '[data-testid=search-min-length]')})",
    )
    check(page.locator(".book-card").count() == 0, "Con 3 letras no se pinta ninguna tarjeta de libro")
    check(page.locator(".search-results").count() == 0, "Con 3 letras no aparece la sección de resultados")
    check(hash_of(page) == "#/search?q=far", f"La URL se actualiza con retardo, no en cada tecla ({hash_of(page)})")
    worst_typing = worst_long_task(page)
    check(worst_typing < 300, f"Escribir 3 letras no bloquea el hilo principal (tarea más larga {worst_typing:.0f} ms)")
    check(overflow_x(page) <= 0, f"El aviso de mínimo no desborda en horizontal ({overflow_x(page):.0f}px)")
    shot(page, "380-busqueda-menos-de-4-letras.png")

    # 2. Con la 4.ª letra aparecen resultados y se mide cuánto tardan.
    install_probe(page)
    reset_long_tasks(page)
    reset_probe(page)
    typed_start = time.perf_counter()
    page.keyboard.type("o")
    page.wait_for_selector(".book-card", timeout=8000)
    first_ms = (time.perf_counter() - typed_start) * 1000
    page.wait_for_timeout(350)
    latency = probe_latency(page)
    check(
        0 < latency < 1000,
        f"Con la 4.ª letra los resultados se pintan {latency:.0f} ms después de la tecla (retardo de 280 ms + búsqueda y pintado)",
    )
    check(first_ms < 2000, f"La espera completa medida desde la prueba fue de {first_ms:.0f} ms")
    cards = page.locator(".book-card").count()
    check(cards == 60, f"Se pintan como mucho 60 tarjetas a la vez ({cards})")
    summary = text_of(page, ".search-results__summary")
    check(f"{expected['faro']} resultados para" in summary, f"El resumen da el total exacto: «{summary}»")
    more_count = text_of(page, "[data-testid=search-more-count]")
    check(
        more_count == f"Mostrando 60 de {expected['faro']} libros",
        f"El pie de resultados dice cuántos se están mostrando: «{more_count}»",
    )
    check(page.locator("[data-testid=search-more]").count() == 1, "Hay un botón «Mostrar más»")
    check(page.locator("[data-testid=search-min-length]").count() == 0, "Con 4 letras desaparece el aviso de mínimo")
    check(hash_of(page) == "#/search?q=faro", f"La URL lleva la búsqueda asentada ({hash_of(page)})")
    worst_search = worst_long_task(page)
    print(f"  info  búsqueda de 4 letras: {latency:.0f} ms de la tecla al resultado; tarea más larga {worst_search:.0f} ms")
    shot(page, "381-busqueda-resultados.png", anchor=".search-form", offset=118)

    # 3. «Mostrar más» añade otros 60 sin volver a buscar.
    page.locator("[data-testid=search-more]").click()
    page.wait_for_function("() => document.querySelectorAll('.book-card').length === 120", timeout=8000)
    check(page.locator(".book-card").count() == 120, "«Mostrar más» añade 60 tarjetas más (120 en total)")
    check(
        text_of(page, "[data-testid=search-more-count]") == f"Mostrando 120 de {expected['faro']} libros",
        f"El contador acompaña: «{text_of(page, '[data-testid=search-more-count]')}»",
    )
    shot(page, "382-busqueda-mostrar-mas.png", anchor=".search-results__more", offset=420)

    # 4. Recargar con ?q= mantiene la búsqueda (enlace compartible).
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector(".book-card", timeout=20000)
    page.wait_for_timeout(300)
    check(field.input_value() == "faro", f"Al recargar con ?q=faro el campo conserva la consulta ({field.input_value()})")
    check(page.locator(".book-card").count() == 60, "Al recargar se vuelven a pintar 60 tarjetas")
    check("resultados para" in text_of(page, ".search-results__summary"), "Al recargar con ?q= sigue habiendo resultados")

    # 5. Mayúsculas y tildes no importan; Enter aplica al momento.
    field.fill("CRÓNICA")
    page.wait_for_timeout(120)
    field.press("Enter")
    enter_start = time.perf_counter()
    page.wait_for_selector(".book-card", timeout=2500)
    enter_ms = (time.perf_counter() - enter_start) * 1000
    page.wait_for_timeout(350)
    check(
        f"{expected['cronica']} resultados para" in text_of(page, ".search-results__summary"),
        f"«CRÓNICA» encuentra los {expected['cronica']} libros con «Crónica» ({text_of(page, '.search-results__summary')})",
    )
    check(hash_of(page) == "#/search?q=CR%C3%93NICA" or hash_of(page) == "#/search?q=CRÓNICA", f"Enter deja la consulta en la URL ({hash_of(page)})")
    check(enter_ms < 260, f"Enter aplica la búsqueda al momento, sin esperar al retardo ({enter_ms:.0f} ms)")

    # 6. Colecciones: se buscan por su nombre y se muestran como tarjetas.
    field.fill("bruma")
    page.wait_for_selector(".collection-card", timeout=8000)
    page.wait_for_timeout(400)
    collections_shown = page.locator(".collection-card").count()
    check(collections_shown == expected["brumaCollections"], f"«bruma» encuentra las {expected['brumaCollections']} colecciones por su nombre ({collections_shown})")
    bruma_total = expected["brumaBooks"] + expected["brumaCollections"]
    check(
        f"{bruma_total} resultados para" in text_of(page, ".search-results__summary"),
        f"«bruma» suma libros y colecciones: {expected['brumaBooks']} libros de esas colecciones + {expected['brumaCollections']} colecciones = {bruma_total} ({text_of(page, '.search-results__summary')})",
    )
    check(
        page.locator(".book-card").count() == min(60, expected["brumaBooks"]),
        f"«bruma» también lista los libros que pertenecen a esas colecciones ({page.locator('.book-card').count()})",
    )
    check("Colecciones" in text_of(page, "#search-collections-title"), "La sección «Colecciones» está presente")

    # 7. Sin coincidencias se avisa sin romper la pantalla.
    field.fill("zzzz")
    page.wait_for_selector(".empty__title", timeout=8000)
    page.wait_for_timeout(300)
    check(text_of(page, ".empty__title") == "Sin resultados para «zzzz»", f"Sin coincidencias se avisa: «{text_of(page, '.empty__title')}»")
    check(page.locator(".book-card").count() == 0, "Sin coincidencias no queda ninguna tarjeta")

    # 8. Limpiar vuelve a las sugerencias y deja la URL sin ?q=.
    page.get_by_role("button", name="Limpiar búsqueda").first.click()
    page.wait_for_selector(".search-suggestions", timeout=8000)
    page.wait_for_timeout(400)
    check(field.input_value() == "", "Limpiar vacía el campo")
    check(hash_of(page) == "#/search", f"Limpiar quita ?q= de la URL ({hash_of(page)})")
    chips = page.locator(".suggestion-chip")
    check(chips.count() >= 1, f"Vuelven las sugerencias ({chips.count()})")

    # 9. Borrar hasta menos de 4 letras deja de buscar.
    field.fill("faro")
    page.wait_for_selector(".book-card", timeout=8000)
    page.keyboard.press("Backspace")
    page.wait_for_timeout(900)
    check(page.locator(".book-card").count() == 0, "Al borrar hasta 3 letras desaparecen los resultados")
    check(page.locator("[data-testid=search-min-length]").count() == 1, "Al borrar hasta 3 letras vuelve el aviso de mínimo")
    check(hash_of(page) == "#/search?q=far", f"Al borrar, la URL refleja la consulta corta ({hash_of(page)})")

    settle(page)
    real_errors = [error for error in errors if "favicon" not in error]
    check(len(real_errors) == 0, f"Sin errores de consola en escritorio ({len(real_errors)}): {real_errors[:3]}")
    context.close()


# -------------------------------------------------------------------- móvil ---
def test_mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 · Buscador con 5000 libros ==")
    context: BrowserContext = browser.new_context(viewport=MOBILE, device_scale_factor=1, locale="es-ES", is_mobile=True, has_touch=True)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=20000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=20000)
    page.wait_for_timeout(300)
    expected = seed_library(page, LIBROS)
    open_ms = open_search_with_library(page)
    check(open_ms < 8000, f"En móvil el buscador abre con {expected['books']} libros en {open_ms:.0f} ms")

    field = page.locator(".search-form__input")
    field.tap()
    page.keyboard.type("far", delay=30)
    page.wait_for_timeout(900)
    check(page.locator(".book-card").count() == 0, "En móvil, con 3 letras no hay resultados")
    hint = page.locator("[data-testid=search-min-length]")
    check(hint.count() == 1 and "Escribe al menos 4 letras" in hint.inner_text(), "En móvil se ve el aviso de mínimo")
    check(overflow_x(page) <= 0, f"El aviso de mínimo no desborda en móvil ({overflow_x(page):.0f}px)")
    shot(page, "383-movil-busqueda-menos-de-4-letras.png")

    install_probe(page)
    reset_probe(page)
    typed_start = time.perf_counter()
    page.keyboard.type("o")
    page.wait_for_selector(".book-card", timeout=8000)
    mobile_ms = (time.perf_counter() - typed_start) * 1000
    page.wait_for_timeout(400)
    mobile_latency = probe_latency(page)
    check(0 < mobile_latency < 1200, f"En móvil los resultados se pintan {mobile_latency:.0f} ms después de la tecla")
    check(mobile_ms < 2500, f"En móvil la espera completa medida desde la prueba fue de {mobile_ms:.0f} ms")
    check(page.locator(".book-card").count() == 60, f"En móvil se pintan 60 tarjetas ({page.locator('.book-card').count()})")
    check(f"{expected['faro']} resultados para" in text_of(page, ".search-results__summary"), "En móvil el resumen da el total")
    check(overflow_x(page) <= 0, f"Los resultados no desbordan en móvil ({overflow_x(page):.0f}px)")
    shot(page, "384-movil-busqueda-resultados.png", anchor=".search-form", offset=64)

    page.locator("[data-testid=search-more]").scroll_into_view_if_needed()
    page.wait_for_timeout(250)
    page.locator("[data-testid=search-more]").tap()
    page.wait_for_function("() => document.querySelectorAll('.book-card').length === 120", timeout=8000)
    check(page.locator(".book-card").count() == 120, "En móvil «Mostrar más» añade otras 60 tarjetas")

    settle(page)
    real_errors = [error for error in errors if "favicon" not in error]
    check(len(real_errors) == 0, f"Sin errores de consola en móvil ({len(real_errors)}): {real_errors[:3]}")
    context.close()


def main() -> int:
    print(f"Pliego · E2E del buscador con biblioteca grande ({LIBROS} libros) · {BASE_URL}")
    executable = os.environ.get("FOLIO_CHROMIUM") or ("/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=executable,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"],
        )
        try:
            test_desktop(browser)
            test_mobile(browser)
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
    sys.exit(main())
