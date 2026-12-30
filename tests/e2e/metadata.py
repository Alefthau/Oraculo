#!/usr/bin/env python3
"""
Prueba E2E de metadatos, series y portadas (0.17.0): Open Library como
único proveedor, búsqueda por ISBN y por título, candidatos con porcentaje y
desglose, aplicación a la ficha, sección «Metadatos y series» plegada por
defecto con resumen, tabla campo → valor → fuente, edición en línea de todos
los campos con bloqueo automático, categoría inferida de los subjects,
serie y posición sacadas de Open Library (caso real «Sharpe's Tiger»),
etiquetas editables con filtro en la biblioteca, portada descargada y
validada, serie manual bloqueada, vista de serie con huecos, cola en lote
con pausa, reanudación, revisión y reintento, persistencia tras recargar,
aceptar candidatos con cualquier porcentaje (diálogo y lote: «Aceptar todos
los de revisar» y «Aplicar de todos modos»), cambio de portada desde una
imagen o un EPUB del dispositivo y desde Open Library, móvil 390×844 y
ninguna referencia visible a fases.

Recorre la compilación de producción servida bajo /Oraculo/ con Chromium
(Playwright para Python) e intercepta https://openlibrary.org/** y
https://covers.openlibrary.org/** con page.route sirviendo las respuestas
reales guardadas en tests/fixtures/metadata/ (search.json, ediciones, obras,
autores, series y portadas JPEG reales). La simulación vive en la red, nunca
dentro de la app.

Genera las capturas 180–192, 233–240 y 350–354 en `capturas/`.
Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/metadata.py
Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import unicodedata
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import Browser, Page, Route, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / "tests" / "fixtures"
META = FIX / "metadata"
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}

CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Accept, Content-Type",
    "Access-Control-Max-Age": "600",
}
SEARCH_FIXTURES = (
    ("juego del angel", "search-el-juego-del-angel.json"),
    ("sombra del viento", "search-la-sombra-del-viento.json"),
    ("nombre del viento", "search-nombre-del-viento.json"),
    ("cien anos de soledad", "search-cien-anos-soledad.json"),
    ("tigre de bengala", "search-sharpe-tigre-bengala.json"),
    ("tiger", "search-sharpe-tiger.json"),
)
SINGLE_KINDS = {"works": "work", "authors": "author", "series": "series"}

passed: list[str] = []
failures: list[str] = []


def check(condition: bool, message: str) -> None:
    if condition:
        passed.append(message)
        print(f"  ok  {message}")
    else:
        failures.append(message)
        print(f"  FALLO  {message}")


def strip_accents(text: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFD", text) if unicodedata.category(ch) != "Mn")


# ------------------------------------------------------------ Open Library ---
class OpenLibraryMock:
    """Sirve las respuestas reales de Open Library guardadas como fixtures."""

    def __init__(self) -> None:
        self.fail_mode = False
        self.delay_ms = 0
        self.search_calls: list[str] = []
        self.cover_calls: list[str] = []
        self.edition_record_calls: list[str] = []
        self.work_editions_calls: list[str] = []
        self.not_found = 0
        self.failed_requests = 0

    def attach(self, page: Page) -> None:
        page.route("https://openlibrary.org/**", self.handle_openlibrary)
        page.route("https://covers.openlibrary.org/**", self.handle_cover)

    def fulfill_json(self, route: Route, status: int, payload: dict[str, Any]) -> None:
        route.fulfill(
            status=status,
            headers={**CORS_HEADERS, "Content-Type": "application/json"},
            body=json.dumps(payload),
        )

    def fulfill_fixture(self, route: Route, name: str) -> None:
        route.fulfill(
            status=200,
            headers={**CORS_HEADERS, "Content-Type": "application/json"},
            body=(META / name).read_bytes(),
        )

    def handle_openlibrary(self, route: Route) -> None:
        try:
            request = route.request
            if request.method == "OPTIONS":
                route.fulfill(status=204, headers=CORS_HEADERS)
                return
            url = urlparse(request.url)
            path = url.path
            if path == "/search.json":
                query = (parse_qs(url.query).get("q") or [""])[0]
                self.search_calls.append(query)
                if self.delay_ms:
                    time.sleep(self.delay_ms / 1000)
                normalized = strip_accents(query).lower()
                if self.fail_mode and "sombra del viento" in normalized:
                    self.failed_requests += 1
                    self.fulfill_json(route, 400, {"error": "bad_request"})
                    return
                for needle, name in SEARCH_FIXTURES:
                    if needle in normalized:
                        self.fulfill_fixture(route, name)
                        return
                self.fulfill_json(route, 200, {"numFound": 0, "start": 0, "docs": []})
                return
            if self.delay_ms:
                time.sleep(self.delay_ms / 1000)
            name: str | None = None
            match = re.match(r"^/isbn/([0-9Xx]+)\.json$", path)
            if match:
                name = f"isbn-{match.group(1)}.json"
            else:
                match = re.match(r"^/books/(OL[0-9A-Za-z]+)\.json$", path)
                if match:
                    self.edition_record_calls.append(match.group(1))
                    name = f"books-{match.group(1)}.json"
                else:
                    match = re.match(r"^/works/(OL[0-9A-Za-z]+)/editions\.json$", path)
                    if match:
                        self.work_editions_calls.append(match.group(1))
                        name = f"editions-{match.group(1)}.json"
                    else:
                        match = re.match(r"^/(works|authors|series)/(OL[0-9A-Za-z]+)\.json$", path)
                        if match:
                            name = f"{SINGLE_KINDS[match.group(1)]}-{match.group(2)}.json"
            if name and (META / name).exists():
                self.fulfill_fixture(route, name)
            else:
                self.not_found += 1
                self.fulfill_json(route, 404, {"error": "notfound"})
        except Exception as error:  # la página puede cerrarse a mitad de una petición
            if "closed" not in str(error).lower() and "target" not in str(error).lower():
                raise

    def handle_cover(self, route: Route) -> None:
        try:
            request = route.request
            if request.method == "OPTIONS":
                route.fulfill(status=204, headers=CORS_HEADERS)
                return
            path = urlparse(request.url).path
            self.cover_calls.append(path)
            match = re.match(r"^/b/id/(\d+)-([SML])\.jpg$", path)
            if match:
                cover_id, size = match.group(1), match.group(2)
                for candidate in (size, "L", "M", "S"):
                    file = META / f"cover-{cover_id}-{candidate}.jpg"
                    if file.exists():
                        route.fulfill(
                            status=200,
                            headers={**CORS_HEADERS, "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400"},
                            body=file.read_bytes(),
                        )
                        return
            route.fulfill(status=404, headers={**CORS_HEADERS, "Content-Type": "text/plain"}, body="Not found")
        except Exception as error:
            if "closed" not in str(error).lower() and "target" not in str(error).lower():
                raise


# ----------------------------------------------------------------- helpers ---
def settle(page: Page, ms: int = 350) -> None:
    """Espera a que los avisos flotantes se retiren y la interfaz se asiente."""
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=9000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str, anchor: str | None = None, offset: int = 110) -> Path:
    """Captura la ventana; cierra los avisos flotantes y, si hay ancla, desplaza hasta ella."""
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
    page.screenshot(path=str(path), full_page=False)
    print(f"  captura  {path}")
    return path


def watch_errors(page: Page, bucket: list[dict[str, str]], all_messages: list[str]) -> None:
    page.on("pageerror", lambda error: bucket.append({"text": f"pageerror: {error}", "url": ""}))

    def on_console(msg: Any) -> None:
        all_messages.append(msg.text)
        if msg.type == "error":
            location = msg.location or {}
            bucket.append({"text": msg.text, "url": str(location.get("url", ""))})

    page.on("console", on_console)


def classify_errors(bucket: list[dict[str, str]]) -> tuple[list[str], int, int]:
    """Separa los errores inesperados del 400 simulado y de los 404 normales de Open Library."""
    unexpected: list[str] = []
    allowed_400 = 0
    allowed_404 = 0
    for entry in bucket:
        text, url = entry["text"], entry["url"]
        if "Failed to load resource" in text and "400" in text and url.startswith("https://openlibrary.org"):
            allowed_400 += 1
            continue
        if "Failed to load resource" in text and "404" in text and (url.startswith("https://openlibrary.org") or url.startswith("https://covers.openlibrary.org")):
            allowed_404 += 1
            continue
        unexpected.append(f"console.error: {text} [{url}]")
    return unexpected, allowed_400, allowed_404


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
    """Lee todos los registros de un almacén de IndexedDB (base «folio»)."""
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


def wait_toast(page: Page, timeout: int = 10000) -> str:
    page.wait_for_selector(".toast", timeout=timeout)
    text = " ".join(page.locator(".toast").last.inner_text().split())
    return text


def open_metadata_panel(page: Page) -> None:
    """Despliega la sección «Metadatos y series» de la ficha si está plegada."""
    toggle = page.locator("[data-testid=metadata-toggle]")
    if toggle.count() == 0:
        return
    if toggle.first.get_attribute("aria-expanded") != "true":
        toggle.first.click()
    page.wait_for_selector("[data-testid=metadata-panel]", timeout=5000)
    page.wait_for_timeout(200)


def table_rows(page: Page) -> dict[str, dict[str, str]]:
    """Filas de la tabla de metadatos: campo → {label, value, source, lock, pressed}."""
    rows: dict[str, dict[str, str]] = {}
    table = page.locator("[data-testid=metadata-table] tr[data-field]")
    for index in range(table.count()):
        row = table.nth(index)
        field = row.get_attribute("data-field") or ""
        cells = [" ".join(cell.inner_text().split()) for cell in row.locator("th, td").all()]
        while len(cells) < 4:
            cells.append("")
        lock = row.locator(".lock-btn")
        rows[field] = {
            "label": cells[0],
            "value": cells[1],
            "source": cells[2],
            "lock": cells[3],
            "pressed": lock.first.get_attribute("aria-pressed") if lock.count() else "",
        }
    return rows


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
    page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)


def open_book_from_library(page: Page, title: str) -> None:
    cards = page.locator(".shelf-section--all .book-card")
    found = False
    for index in range(cards.count()):
        card = cards.nth(index)
        if card.locator(".book-card__title").inner_text().strip() == title:
            card.locator(".book-card__link").click()
            found = True
            break
    if not found:
        print(f"  aviso  no se encontró la tarjeta «{title}»")
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(350)


def library_card(page: Page, title: str) -> Any:
    cards = page.locator(".shelf-section--all .book-card")
    for index in range(cards.count()):
        card = cards.nth(index)
        if card.locator(".book-card__title").inner_text().strip() == title:
            return card
    return None


def go_library(page: Page) -> None:
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    page.wait_for_timeout(300)


def overflow_x(page: Page) -> float:
    return page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")


def batch_row(page: Page, title: str) -> Any:
    return page.locator("[data-testid=batch-row]", has_text=title).first


def counter_value(page: Page, name: str) -> str:
    return page.evaluate(
        "(name) => (document.querySelector(`[data-counter=${name}]`)?.textContent || '').trim()", name
    )


def wait_counters(page: Page, expected: dict[str, int], timeout: int = 30000) -> bool:
    script = """(expected) => {
        for (const [name, value] of Object.entries(expected)) {
            const node = document.querySelector(`[data-counter=${name}]`);
            if (!node || node.textContent.trim() !== String(value)) return false;
        }
        return true;
    }"""
    try:
        page.wait_for_function(script, arg=expected, timeout=timeout)
        return True
    except Exception:
        return False


def wait_badge(page: Page, title: str, badge: str, timeout: int = 30000) -> bool:
    script = """([title, badge]) => [...document.querySelectorAll('[data-testid=batch-row]')].some(
        (row) => row.textContent.includes(title) && [...row.querySelectorAll('.badge')].some((node) => node.textContent.includes(badge))
    )"""
    try:
        page.wait_for_function(script, arg=[title, badge], timeout=timeout)
        return True
    except Exception:
        return False


def wait_thumb(page: Page, timeout: int = 15000) -> bool:
    """Espera a que la miniatura del candidato (descargada por fetch y pintada como blob:) tenga imagen real."""
    script = """() => {
        const img = document.querySelector('img.candidate__thumb');
        return Boolean(img && img.complete && img.naturalWidth > 0);
    }"""
    try:
        page.wait_for_function(script, timeout=timeout)
        return True
    except Exception:
        return False


def start_batch_then_pause(page: Page) -> None:
    """Pulsa «Iniciar búsqueda» y, en cuanto «Pausar» esté habilitado, púlsalo desde la propia página."""
    page.evaluate(
        """() => {
            const dialog = document.querySelector('[role=dialog]');
            if (!dialog) return;
            const find = (label) => [...dialog.querySelectorAll('button')].find((node) => (node.textContent || '').trim() === label);
            const start = find('Iniciar búsqueda');
            if (start) start.click();
            const tryPause = () => {
                const pause = find('Pausar');
                if (pause && !pause.disabled) { pause.click(); return; }
                requestAnimationFrame(tryPause);
            };
            requestAnimationFrame(tryPause);
        }"""
    )


# ---------------------------------------------------------------- escritorio ---
def test_desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 · Metadatos, series y portadas con Open Library ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[dict[str, str]] = []
    messages: list[str] = []
    watch_errors(page, errors, messages)
    mock = OpenLibraryMock()
    mock.attach(page)

    # 0. Datos limpios y CSP de producción.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    csp = page.locator('meta[http-equiv="Content-Security-Policy"]').get_attribute("content") or ""
    check(
        "connect-src 'self' blob: data: https: http:" in csp and "img-src 'self' data: blob:" in csp,
        "La CSP de producción permite consultar Open Library por https y pintar sus portadas",
    )
    check("script-src 'self' 'wasm-unsafe-eval'" in csp, "La CSP mantiene solo scripts propios")

    # 1. Importar los EPUB de prueba.
    import_files(
        page,
        ["el-nombre-del-viento.epub", "el-juego-del-angel.epub", "la-sombra-del-viento.epub", "cuaderno-de-faros.epub"],
    )
    check(page.locator(".shelf-section--all .book-card").count() == 4, "Se importan los cuatro EPUB de prueba")

    # 2. Ficha sin metadatos de Internet: portada generada y sección plegada con resumen.
    open_book_from_library(page, "El nombre del viento")
    check(text_of(page, ".detail__cover-caption") == "Portada generada por Pliego", "Sin metadatos, la ficha usa la portada generada por Pliego")
    toggle = page.locator("[data-testid=metadata-toggle]")
    check(page.locator("[data-testid=metadata-panel]").count() == 0, "La sección «Metadatos y series» empieza plegada: sin panel no hay tabla de campos")
    check(toggle.count() == 1 and toggle.inner_text().strip() == "Ver metadatos y series", "La cabecera plegada ofrece el botón «Ver metadatos y series»")
    check(toggle.get_attribute("aria-expanded") == "false" and toggle.get_attribute("aria-controls") == "metadata-panel", "El botón declara que el panel está plegado (aria-expanded=false)")
    check(text_of(page, "[data-testid=metadata-summary]") == "Sin metadatos aplicados", "Plegada, la cabecera resume «Sin metadatos aplicados»")
    shot(page, "233-metadatos-plegados.png", anchor=".detail-metadata", offset=150)
    toggle.click()
    page.wait_for_selector("[data-testid=metadata-panel]", timeout=5000)
    page.wait_for_timeout(250)
    check(toggle.inner_text().strip() == "Ocultar" and toggle.get_attribute("aria-expanded") == "true", "Al pulsar, el botón cambia a «Ocultar» y aria-expanded pasa a true")
    rows = table_rows(page)
    expected_fields = {"title", "subtitle", "authors", "publisher", "publicationDate", "language", "isbn", "description", "pageCount", "category", "cover", "series"}
    check(set(rows) == expected_fields, f"La tabla tiene los doce campos editables en línea ({sorted(rows)})")
    check(all(rows[field]["lock"] == "Bloquear" and rows[field]["pressed"] == "false" for field in rows), "Todos los campos empiezan sin bloquear")
    check(all(page.locator(f"[data-testid=metadata-edit-{field}]").count() == 1 for field in expected_fields - {"cover"}), "Cada campo editable tiene su botón de lápiz")
    check(page.locator("[data-testid=metadata-edit-cover]").count() == 0, "La portada no se edita a mano")
    check(text_of(page, ".metadata-attribution") == "Campos editados en Pliego.", "Sin fuentes de Open Library, la tabla dice que los campos se editan en Pliego")
    shot(page, "234-metadatos-desplegados.png", anchor=".detail-metadata", offset=150)
    toggle.click()
    page.wait_for_selector("[data-testid=metadata-panel]", state="detached", timeout=5000)
    check(toggle.inner_text().strip() == "Ver metadatos y series" and toggle.get_attribute("aria-expanded") == "false", "Al pulsar «Ocultar» la sección vuelve a plegarse")

    # 3. Buscar por ISBN: un único candidato al 100 % con desglose y miniatura.
    page.get_by_role("button", name="Buscar metadatos en Internet").click()
    page.wait_for_selector("[data-testid=metadata-candidate]", timeout=20000)
    dialog = page.locator("[role=dialog]")
    check(dialog.count() == 1, "«Buscar metadatos en Internet» abre el diálogo de candidatos")
    check(mock.search_calls == [], "La búsqueda por ISBN no llama a search.json (va directa a la edición)")
    candidates = dialog.locator("[data-testid=metadata-candidate]")
    check(candidates.count() == 1, "La edición de Open Library devuelve un único candidato")
    candidate = candidates.first
    candidate_text = " ".join(candidate.inner_text().split())
    check(text_of(page, "[data-testid=candidate-score]") == "100 %", "El candidato por ISBN puntúa 100 %")
    check("El Nombre del Viento" in candidate_text, "El candidato muestra el título de Open Library")
    check("Patrick Rothfuss" in candidate_text, "El candidato muestra la autoría")
    check(
        "Debolsillo" in candidate_text and "2024" in candidate_text and "Español" in candidate_text and "880 págs." in candidate_text,
        "El candidato muestra editorial, año, idioma y páginas",
    )
    check("Serie: The Kingkiller Chronicle · Libro 1" in candidate_text, "El candidato muestra la serie y la posición que trae Open Library")
    check(candidate.locator("[data-signal=isbn]").count() == 1 and "100/100" in candidate.locator("[data-signal=isbn]").inner_text(), "El desglose incluye la señal de ISBN exacto")
    check("Coincidencia alta: se aplica tal cual." in candidate_text, "Con 100 % la decisión es aplicarla tal cual")
    check(
        "/b/id/15768272-S.jpg" in mock.cover_calls and wait_thumb(page),
        "La miniatura de la portada se descarga de covers.openlibrary.org y se pinta en el candidato",
    )
    check(text_of(page, ".metadata-search__attribution") == "Datos: Open Library", "El diálogo atribuye los datos a Open Library")
    shot(page, "180-metadatos-candidatos.png")

    # 4. Aplicar: título, portada, tabla campo → valor → fuente y IndexedDB.
    dialog.get_by_role("button", name="Aplicar metadatos").click()
    toast = wait_toast(page)
    check(toast.startswith("Metadatos aplicados:") and "campos" in toast, f"Aplicar avisa de los campos aplicados ({toast})")
    settle(page)
    check(page.locator("[role=dialog]").count() == 0, "El diálogo se cierra tras aplicar")
    check(text_of(page, ".detail__title") == "El Nombre del Viento", "La ficha toma el título de Open Library")
    check("Patrick Rothfuss" in text_of(page, ".detail__author"), "La ficha conserva la autoría")
    check(text_of(page, ".detail__cover-caption") == "Portada de Open Library", "La ficha indica que la portada viene de Open Library")
    summary = text_of(page, "[data-testid=metadata-summary]")
    check(
        summary.startswith("Serie: The Kingkiller Chronicle · 1"),
        f"Plegada, la cabecera resume serie y posición ({summary})",
    )
    open_metadata_panel(page)
    rows = table_rows(page)
    check(
        {"title", "authors", "publisher", "publicationDate", "language", "isbn", "description", "pageCount", "cover", "series"} <= set(rows),
        f"La tabla campo → valor → fuente tiene los campos aplicados ({sorted(rows)})",
    )
    check(rows.get("publisher", {}).get("value") == "Debolsillo" and "Open Library" in rows.get("publisher", {}).get("source", ""), "La fila de editorial muestra «Debolsillo» y su fuente Open Library")
    check(rows.get("publicationDate", {}).get("value") == "2024", "La fila de año muestra 2024")
    check(rows.get("pageCount", {}).get("value") == "880", "La fila de páginas muestra 880")
    check(rows.get("cover", {}).get("value") == "Portada descargada", "La fila de portada indica que se descargó")
    check(rows.get("series", {}).get("value") == "The Kingkiller Chronicle · Libro 1", "La fila de serie muestra la serie y la posición")
    check(rows.get("series", {}).get("lock") == "Bloquear", "Cada campo ofrece bloquearlo")
    check(
        text_of(page, ".metadata-attribution") == "Datos: Open Library · portadas desde covers.openlibrary.org",
        "La tabla atribuye los datos a Open Library y las portadas a covers.openlibrary.org",
    )
    books = store_records(page, "books")
    book = next((item for item in books if item.get("title") == "El Nombre del Viento"), None)
    check(book is not None and book.get("metadataStatus") == "matched", "IndexedDB guarda el libro como «matched»")
    check(book is not None and book.get("metadataConfidence") == 100, "IndexedDB guarda la confianza de la coincidencia")
    check(book is not None and str(book.get("coverRef", "")).startswith("coverfile:"), "La portada descargada queda referenciada como coverfile:")
    check(book is not None and str(book.get("coverSourceUrl", "")).startswith("https://covers.openlibrary.org/"), "El libro recuerda la URL de origen de la portada")
    check(book is not None and "OL8479867W" in str(book.get("workId", "")), "El libro queda enlazado a su obra de Open Library")
    covers = store_records(page, "coverFiles")
    check(len(covers) == 1, "Se guarda una única portada descargada")
    if covers:
        cover = covers[0]
        check(re.fullmatch(r"[0-9a-f]{64}", str(cover.get("sha256", ""))) is not None, "La portada se guarda con su sha256")
        check(cover.get("width", 0) >= 200 and cover.get("height", 0) >= 300, f"La portada descargada es una imagen real de tamaño suficiente ({cover.get('width')}×{cover.get('height')})")
        check(cover.get("thumbBlob") is not None and cover.get("blob") is not None, "La portada guarda la imagen y su miniatura")
    check(len(store_records(page, "works")) == 1, "Se crea la obra canónica")
    check(len(store_records(page, "editions")) == 1, "Se crea la edición")
    series_rows = store_records(page, "series")
    check(len(series_rows) == 1 and series_rows[0].get("name") == "The Kingkiller Chronicle", "Se crea la serie con el nombre de Open Library")
    links = store_records(page, "workSeries")
    check(
        len(links) == 1 and links[0].get("position") == 1 and links[0].get("source") == "provider" and links[0].get("kind") == "series",
        "Se guarda el vínculo obra ↔ serie con posición real 1 y origen del proveedor",
    )
    field_sources = [row for row in store_records(page, "fieldSources") if book is not None and row.get("bookId") == book.get("id")]
    check(len(field_sources) >= 8, f"Se guarda la procedencia de cada campo ({len(field_sources)} campos)")
    external = [row.get("type") for row in store_records(page, "externalIds") if book is not None and row.get("bookId") == book.get("id")]
    check({"isbn", "work", "cover"} <= set(external), f"Se guardan los identificadores externos ({sorted(set(external))})")
    shot(page, "181-metadatos-tabla.png", anchor="[data-testid=metadata-table]")

    # 5. Biblioteca: tarjeta con la portada descargada y sección «Tus series».
    go_library(page)
    card = library_card(page, "El Nombre del Viento")
    check(card is not None, "La biblioteca muestra el título de Open Library")
    if card is not None:
        cover_img = card.locator(".book-card__cover img")
        loaded = cover_img.count() == 1 and cover_img.first.evaluate("(img) => img.complete && img.naturalWidth > 0")
        check(loaded, "La tarjeta de la biblioteca usa la portada descargada")
    check(page.locator("[data-testid=library-series]").count() == 1, "La biblioteca muestra la sección «Tus series»")
    check(page.locator("[data-testid=library-series] [data-testid=series-card]").count() == 1, "La serie aparece como tarjeta")
    check("The Kingkiller Chronicle" in text_of(page, "[data-testid=series-card]"), "La tarjeta de serie muestra su nombre")

    # 6. Serie en la ficha: sin total fiable no hay insignia; al editarla se bloquea.
    open_book_from_library(page, "El Nombre del Viento")
    check(page.locator("[data-testid=series-panel]").count() == 1, "La ficha tiene el panel «Serie»")
    check(page.locator("#series-name").input_value() == "The Kingkiller Chronicle", "El editor de serie parte del nombre de Open Library")
    check(page.locator("#series-position").input_value() == "1", "El editor de serie parte de la posición 1")
    check(page.locator("#series-total").input_value() == "", "Sin total conocido, el campo de total queda vacío")
    check(page.locator(".detail__eyebrow [data-testid=series-badge]").count() == 0, "Sin total fiable no se inventa la insignia «Libro X de Y»")
    page.locator("#series-name").fill("Crónica del asesino de reyes")
    page.locator("#series-total").fill("3")
    page.get_by_role("button", name="Guardar serie").click()
    toast = wait_toast(page)
    check(
        toast == "Serie guardada: Crónica del asesino de reyes · 1 de 3 publicados. Campo bloqueado.",
        f"Guardar la serie avisa de la etiqueta derivada y del bloqueo ({toast})",
    )
    settle(page)
    check(text_of(page, ".detail__eyebrow [data-testid=series-badge]") == "Libro 1 de 3", "Con total fiable la ficha muestra la insignia «Libro 1 de 3»")
    open_metadata_panel(page)
    rows = table_rows(page)
    check(rows.get("series", {}).get("value") == "Crónica del asesino de reyes · 1 de 3 publicados", "La fila de serie refleja el cambio manual")
    check("Manual" in rows.get("series", {}).get("source", ""), "La fila de serie pasa a tener fuente «Manual»")
    check(rows.get("series", {}).get("pressed") == "true" and rows.get("series", {}).get("lock") == "Bloqueado", "El campo de serie queda bloqueado")
    check(page.locator(".series-editor__link").count() == 1 and "Ver serie" in page.locator(".series-editor__link").inner_text(), "El editor de serie enlaza con «Ver serie»")
    shot(page, "182-serie-manual.png", anchor="[data-testid=series-panel]")

    # 7. Volver a aplicar un candidato no pisa la serie bloqueada.
    page.get_by_role("button", name="Buscar metadatos en Internet").click()
    page.wait_for_selector("[data-testid=metadata-candidate]", timeout=20000)
    check(text_of(page, "[data-testid=candidate-score]") == "100 %", "Al buscar de nuevo el candidato por ISBN sigue en 100 %")
    page.locator("[role=dialog]").get_by_role("button", name="Aplicar metadatos").click()
    toast = wait_toast(page)
    check("1 campo bloqueado sin tocar" in toast, f"Aplicar respeta el campo bloqueado y lo avisa ({toast})")
    settle(page)
    check(page.locator("#series-name").input_value() == "Crónica del asesino de reyes", "La serie manual sigue en la ficha tras aplicar metadatos")
    books = store_records(page, "books")
    book = next((item for item in books if item.get("title") == "El Nombre del Viento"), None)
    check(book is not None and "series" in (book.get("lockedFields") or []), "IndexedDB guarda «series» entre los campos bloqueados")
    links = store_records(page, "workSeries")
    check(
        len(links) == 1 and links[0].get("source") == "manual" and links[0].get("position") == 1 and links[0].get("totalBooks") == 3,
        "El vínculo de serie sigue siendo el manual, con posición 1 y total 3",
    )
    series_rows = store_records(page, "series")
    stored_series = [(row.get("name"), row.get("normalizedName")) for row in series_rows]
    check(
        stored_series == [("Crónica del asesino de reyes", "cronica del asesino de reyes")],
        f"La serie se canoniza por su nombre normalizado y la anterior sin libros se retira ({stored_series})",
    )

    # 8. Segundo libro de la serie: vista de serie con hueco y etiquetas.
    go_library(page)
    import_files(page, ["el-temor-de-un-hombre-sabio.epub"])
    check(page.locator(".shelf-section--all .book-card").count() == 5, "Se añade el quinto libro a la biblioteca")
    open_book_from_library(page, "El temor de un hombre sabio")
    page.locator("#series-name").fill("Crónica del asesino de reyes")
    page.locator("#series-position").fill("3")
    page.locator("#series-total").fill("3")
    page.get_by_role("button", name="Guardar serie").click()
    toast = wait_toast(page)
    check(toast == "Serie guardada: Crónica del asesino de reyes · 3 de 3 publicados. Campo bloqueado.", f"El segundo libro se une a la misma serie ({toast})")
    settle(page)
    check(text_of(page, ".detail__eyebrow [data-testid=series-badge]") == "Libro 3 de 3", "El segundo libro muestra la insignia «Libro 3 de 3»")
    page.locator(".series-editor__link").click()
    page.wait_for_selector("[data-testid=series-view]", timeout=10000)
    page.wait_for_timeout(300)
    check(text_of(page, ".page-head__title") == "Crónica del asesino de reyes", "La vista de serie muestra el nombre de la serie")
    subtitle = text_of(page, ".page-head__subtitle")
    check(subtitle == "Patrick Rothfuss · 2 de 3 libros en tu biblioteca", f"La vista de serie resume autoría y progreso ({subtitle})")
    badges = text_of(page, ".series-view__badges")
    check("3 publicados" in badges, "Sin serie terminada, la etiqueta derivada es «3 publicados» (no «Trilogía»)")
    check("Falta 1 libro" in badges, "La vista de serie avisa de que falta un libro")
    entries = page.locator("[data-testid=series-entry]")
    check(entries.count() == 2, "La vista de serie lista los dos libros que tienes")
    check(
        entries.count() == 2 and entries.nth(0).get_attribute("data-position") == "1" and entries.nth(1).get_attribute("data-position") == "3",
        "Los libros se ordenan por su posición real (1 y 3)",
    )
    check("El Nombre del Viento" in text_of(page, "[data-testid=series-entry]"), "El primer libro de la serie es «El Nombre del Viento»")
    gaps = page.locator("[data-testid=series-gap]")
    check(gaps.count() == 1 and "Te falta el 2" in gaps.first.inner_text(), "La vista de serie marca el hueco con «Te falta el 2»")
    check("Datos: Open Library" in text_of(page, ".series-view-page .metadata-attribution"), "La vista de serie atribuye los datos a Open Library")
    shot(page, "183-serie-hueco.png")

    # 9. Biblioteca con serie de dos libros e insignia en la tarjeta.
    go_library(page)
    series_card = page.locator("[data-testid=series-card]").first
    check("Crónica del asesino de reyes" in series_card.inner_text(), "La tarjeta de serie muestra el nombre canonizado")
    check("3 publicados · 2 de 3 libros" in " ".join(series_card.inner_text().split()), "La tarjeta de serie resume etiqueta y libros en la biblioteca")
    check("Patrick Rothfuss" in series_card.inner_text(), "La tarjeta de serie muestra la autoría principal")
    card = library_card(page, "El Nombre del Viento")
    badge_text = " ".join(card.locator(".book-card__series").inner_text().split()) if card is not None and card.locator(".book-card__series").count() else ""
    check(badge_text == "Libro 1 de 3", f"La tarjeta de biblioteca lleva la insignia «Libro 1 de 3» ({badge_text})")
    shot(page, "184-biblioteca-series.png")

    # 10. Lote: selección de los que no tienen metadatos, pausa y contadores.
    page.get_by_role("button", name="Metadatos en lote").click()
    page.wait_for_selector("[data-testid=metadata-batch]", timeout=8000)
    dialog = page.locator("[role=dialog]")
    check(dialog.locator("[data-testid=batch-row]").count() == 5, "El panel de lote lista los cinco libros de la biblioteca")
    missing_button = dialog.get_by_role("button", name="Todos los que no tienen metadatos (4)")
    check(missing_button.count() == 1, "El panel de lote cuenta los cuatro libros sin metadatos")
    missing_button.click()
    page.wait_for_timeout(200)
    check(text_of(page, "[data-testid=batch-selected-count]") == "4 seleccionados", "Seleccionar los que no tienen metadatos marca cuatro libros")
    mock.fail_mode = True
    mock.delay_ms = 600
    start_batch_then_pause(page)
    try:
        page.wait_for_function(
            "() => (document.querySelector('[data-testid=batch-counters]')?.textContent || '').includes('En pausa')",
            timeout=20000,
        )
        paused = True
    except Exception:
        paused = False
    check(paused, "«Pausar» deja la cola en pausa")
    page.wait_for_function("() => (document.querySelector('[data-counter=running]')?.textContent || '').trim() === '0'", timeout=30000)
    page.wait_for_function("() => (document.querySelector('[data-counter=queued]')?.textContent || '').trim() === '2'", timeout=15000)
    check(counter_value(page, "running") == "0" and counter_value(page, "queued") == "2", "Al pausar, los trabajos en curso terminan y los demás quedan en cola")
    queued_badges = page.locator("[data-testid=batch-row] .badge", has_text="En cola").count()
    check(queued_badges == 2, f"Las filas en cola muestran su estado ({queued_badges})")
    check(dialog.get_by_role("button", name="Reanudar").count() == 1, "En pausa, el panel ofrece «Reanudar»")
    shot(page, "185-lote-pausa.png")
    mock.delay_ms = 0
    dialog.get_by_role("button", name="Reanudar").click()
    page.wait_for_function(
        "() => ['queued', 'running'].every((name) => (document.querySelector(`[data-counter=${name}]`)?.textContent || '').trim() === '0')",
        timeout=30000,
    )
    check(
        wait_counters(page, {"applied": 0, "review": 1, "notFound": 2, "failed": 1}, timeout=15000),
        f"El lote reparte los resultados: 1 a revisión, 2 sin coincidencias y 1 fallido (applied {counter_value(page, 'applied')}, review {counter_value(page, 'review')}, notFound {counter_value(page, 'notFound')}, failed {counter_value(page, 'failed')})",
    )
    check("Datos: Open Library" in text_of(page, ".batch-foot__attribution"), "El panel de lote atribuye los datos a Open Library")
    shot(page, "186-lote-contadores.png")

    # 11. Fallo de red simulado (400) y reintento manual.
    failed_row = batch_row(page, "La sombra del viento")
    failed_text = " ".join(failed_row.inner_text().split())
    check("Falló" in failed_text and "error 400" in failed_text, f"El libro con error 400 queda como fallido con su motivo ({failed_text})")
    check(mock.failed_requests == 1, "Un 400 no se reintenta solo ni abre el circuito")
    mock.fail_mode = False
    failed_row.get_by_role("button", name="Reintentar").click()
    check(wait_badge(page, "La sombra del viento", "Aplicado"), "«Reintentar» aplica los metadatos cuando Open Library responde")
    books = store_records(page, "books")
    shadow = next((item for item in books if "sombra del viento" in str(item.get("title", "")).lower()), None)
    check(shadow is not None and shadow.get("metadataStatus") == "matched", "IndexedDB marca el libro reintentado como «matched»")
    check(
        wait_counters(page, {"applied": 1, "review": 1, "notFound": 2, "failed": 0}, timeout=15000),
        "Los contadores del lote se actualizan tras el reintento",
    )

    # 12. Revisión del candidato al 94 %.
    review_row = batch_row(page, "El juego del ángel")
    review_text = " ".join(review_row.inner_text().split())
    check("Por revisar · 94 %" in review_text, f"El candidato al 94 % queda «Por revisar» con su porcentaje ({review_text})")
    review_row.get_by_role("button", name="Revisar").click()
    page.wait_for_selector(".detail__title", timeout=10000)
    page.wait_for_selector(".metadata-search__from-review", timeout=10000)
    page.wait_for_selector("[data-testid=metadata-candidate]", timeout=10000)
    dialog = page.locator("[role=dialog]")
    candidate = dialog.locator("[data-testid=metadata-candidate]").first
    candidate_text = " ".join(candidate.inner_text().split())
    check("Este es el candidato que guardó la búsqueda en lote" in text_of(page, ".metadata-search__from-review"), "«Revisar» abre la ficha con el candidato guardado")
    check(text_of(page, "[data-testid=candidate-score]") == "94 %", "El candidato guardado conserva su 94 %")
    check("Coincidencia media: revísala antes de aplicar." in candidate_text, "Entre 70 % y 94 % la decisión es revisarla antes de aplicar")
    year_signal = candidate.locator("[data-signal=year]")
    check(year_signal.count() == 1 and "+5/10" in year_signal.inner_text(), f"El desglose explica el año (±3 años → +5/10) ({' '.join(year_signal.inner_text().split()) if year_signal.count() else 'sin señal'})")
    check(
        "/b/id/12341254-S.jpg" in mock.cover_calls and wait_thumb(page),
        "El candidato a revisar muestra su miniatura real",
    )
    shot(page, "187-metadatos-revision.png")
    dialog.get_by_role("button", name="Aplicar metadatos").click()
    toast = wait_toast(page)
    check(toast.startswith("Metadatos aplicados:"), f"Aplicar el candidato revisado avisa de los campos ({toast})")
    settle(page)
    check(text_of(page, ".detail__title") == "El Juego del Ángel", "Tras aplicar la revisión, la ficha toma el título de Open Library")
    check(text_of(page, ".detail__cover-caption") == "Portada de Open Library", "La portada del candidato revisado se descarga y se usa en la ficha")
    check("Por revisar" not in text_of(page, ".detail__eyebrow"), "Al aplicar la revisión desaparece la insignia «Por revisar»")
    details = " ".join(page.locator(".detail-list").inner_text().split())
    check("Booket" in details and "2016" in details and "688" in details, f"Los detalles muestran editorial, año y páginas aplicados ({details[:120]})")
    shot(page, "189-metadatos-revision-aplicada.png")

    # 13. Recargar: la ficha, la portada y la cola sobreviven.
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".detail__title", timeout=10000)
    page.wait_for_timeout(300)
    check(text_of(page, ".detail__title") == "El Juego del Ángel", "Tras recargar, la ficha conserva el título aplicado")
    check(text_of(page, ".detail__cover-caption") == "Portada de Open Library", "Tras recargar, la ficha conserva la portada descargada")
    go_library(page)
    card = library_card(page, "El Juego del Ángel")
    if card is not None:
        cover_img = card.locator(".book-card__cover img")
        loaded = cover_img.count() == 1 and cover_img.first.evaluate("(img) => img.complete && img.naturalWidth > 0")
    else:
        loaded = False
    check(loaded, "Tras recargar, la biblioteca sigue mostrando la portada descargada")
    page.get_by_role("button", name="Metadatos en lote").click()
    page.wait_for_selector("[data-testid=metadata-batch]", timeout=8000)
    check(page.locator("[data-testid=batch-row]").count() == 5, "Tras recargar, el panel de lote conserva los cinco libros")
    check(
        wait_counters(page, {"applied": 2, "review": 0, "notFound": 2, "failed": 0}, timeout=10000),
        f"Tras recargar, los trabajos persisten y la revisión aplicada cuenta como aplicada (applied {counter_value(page, 'applied')}, review {counter_value(page, 'review')})",
    )
    check("Aplicado" in " ".join(batch_row(page, "El Juego del Ángel").inner_text().split()), "El trabajo revisado aparece como «Aplicado»")
    shot(page, "188-lote-persistente.png")
    dialog = page.locator("[role=dialog]")
    dialog.get_by_role("button", name="Cerrar", exact=True).last.click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)

    # 14. Sección plegada, edición manual en línea con bloqueo automático, categoría y serie de Open Library (Sharpe), etiquetas y filtro.
    go_library(page)
    open_book_from_library(page, "Cuaderno de faros")
    check(page.locator("[data-testid=metadata-panel]").count() == 0, "Un libro sin metadatos abre la sección «Metadatos y series» plegada")
    check(text_of(page, "[data-testid=metadata-summary]") == "Sin metadatos aplicados", f"El resumen plegado dice «Sin metadatos aplicados» ({text_of(page, '[data-testid=metadata-summary]')})")
    open_metadata_panel(page)
    rows = table_rows(page)
    check(rows.get("title", {}).get("value") == "Cuaderno de faros", f"La fila de título muestra el título del EPUB ({rows.get('title', {}).get('value')})")
    check("Propio del libro" in rows.get("title", {}).get("source", ""), "Sin datos de Internet, la fuente dice «Propio del libro»")
    check(rows.get("category", {}).get("value") == "—" and rows.get("series", {}).get("value") == "—", "Categoría y serie empiezan vacías")

    # 14a. Desplegable de categorías en español: cuarenta y una opciones con «Sin categoría».
    page.locator("[data-testid=metadata-edit-category]").click()
    category_select = page.locator("[data-testid=metadata-edit-input-category]")
    options = [text.strip() for text in category_select.locator("option").all_inner_texts()]
    check(len(options) == 41 and options[0] == "Sin categoría", f"El desplegable ofrece «Sin categoría» y cuarenta categorías ({len(options)})")
    check(
        {"Novela", "Poesía", "Ciencia ficción", "Novela negra", "Aventuras", "Clásicos", "Cómic", "Pedagogía", "Guías de viaje", "Otros"} <= set(options),
        "Las categorías incluyen la lista aprobada en español",
    )
    category_select.select_option(label="Novela")
    page.locator("[data-testid=metadata-save-category]").click()
    toast = wait_toast(page)
    check(toast == "«Categoría» guardado a mano y bloqueado.", f"Guardar la categoría a mano avisa del bloqueo automático ({toast})")
    settle(page)
    rows = table_rows(page)
    check(rows["category"]["value"] == "Novela" and rows["category"]["pressed"] == "true" and "Manual" in rows["category"]["source"], "La categoría elegida a mano queda guardada, con fuente «Manual» y bloqueada")
    page.locator("[data-testid=metadata-table] tr[data-field=category] .lock-btn").click()
    toast = wait_toast(page)
    check(toast == "«Categoría» desbloqueado.", f"El candado se puede quitar a mano ({toast})")
    settle(page)
    rows = table_rows(page)
    check(rows["category"]["pressed"] == "false" and rows["category"]["lock"] == "Bloquear", "Desbloquear devuelve el campo a «Bloquear»")
    page.locator("[data-testid=metadata-edit-category]").click()
    page.locator("[data-testid=metadata-edit-input-category]").select_option(label="Sin categoría")
    page.locator("[data-testid=metadata-save-category]").click()
    wait_toast(page)
    settle(page)
    rows = table_rows(page)
    check(rows["category"]["value"] == "—" and rows["category"]["source"] == "—", "Guardar «Sin categoría» vacía el campo y retira su fuente")

    # 14b. Edición en línea del título y la editorial, con bloqueo automático.
    page.locator("[data-testid=metadata-edit-title]").click()
    title_input = page.locator("[data-testid=metadata-edit-input-title]")
    check(title_input.count() == 1 and title_input.input_value() == "Cuaderno de faros", "El lápiz abre el título en línea con su valor actual")
    title_input.fill("Sharpe y el Tigre de Bengala")
    page.wait_for_timeout(200)
    shot(page, "235-metadatos-edicion-campo.png", anchor="[data-testid=metadata-table] tr[data-field=title]", offset=180)
    page.locator("[data-testid=metadata-save-title]").click()
    toast = wait_toast(page)
    check(toast == "«Título» guardado a mano y bloqueado.", f"Guardar el título a mano avisa del bloqueo automático ({toast})")
    settle(page)
    rows = table_rows(page)
    check(rows["title"]["value"] == "Sharpe y el Tigre de Bengala" and rows["title"]["pressed"] == "true" and rows["title"]["lock"] == "Bloqueado", "El título escrito a mano queda bloqueado")
    check("Manual" in rows["title"]["source"], "La fuente del título pasa a «Manual»")
    check(text_of(page, ".detail__title") == "Sharpe y el Tigre de Bengala", "La ficha muestra el título escrito a mano")
    books = store_records(page, "books")
    faros = next((item for item in books if item.get("title") == "Sharpe y el Tigre de Bengala"), None)
    check(faros is not None and "title" in (faros.get("lockedFields") or []), "IndexedDB guarda «title» entre los campos bloqueados")
    check(faros is not None and faros.get("metadataStatus") == "matched", "Editar un campo a mano marca el libro con metadatos propios")
    manual_sources = [row for row in store_records(page, "fieldSources") if faros is not None and row.get("bookId") == faros.get("id") and row.get("field") == "title"]
    check(len(manual_sources) == 1 and manual_sources[0].get("source") == "manual" and manual_sources[0].get("confidence") == 100, "La procedencia del título queda como manual al 100 %")
    page.locator("[data-testid=metadata-edit-publisher]").click()
    page.locator("[data-testid=metadata-edit-input-publisher]").fill("Edhasa")
    page.locator("[data-testid=metadata-save-publisher]").click()
    toast = wait_toast(page)
    check(toast == "«Editorial» guardado a mano y bloqueado.", f"La editorial también se edita en línea y se bloquea ({toast})")
    settle(page)
    page.locator("[data-testid=metadata-edit-authors]").click()
    page.locator("[data-testid=metadata-edit-input-authors]").fill("Bernard Cornwell")
    page.locator("[data-testid=metadata-save-authors]").click()
    toast = wait_toast(page)
    check(toast == "«Autoría» guardado a mano y bloqueado.", f"La autoría se edita en línea y se bloquea ({toast})")
    settle(page)
    page.locator("[data-testid=metadata-edit-publicationDate]").click()
    page.locator("[data-testid=metadata-edit-input-publicationDate]").fill("2003")
    page.locator("[data-testid=metadata-save-publicationDate]").click()
    toast = wait_toast(page)
    check(toast == "«Año de publicación» guardado a mano y bloqueado.", f"El año se edita en línea y se bloquea ({toast})")
    settle(page)
    rows = table_rows(page)
    check(rows["authors"]["value"] == "Bernard Cornwell" and rows["publicationDate"]["value"] == "2003", f"La tabla muestra la autoría y el año escritos a mano ({rows['authors']['value']}, {rows['publicationDate']['value']})")
    check("Bernard Cornwell" in text_of(page, ".detail__author"), f"El encabezado de la ficha muestra la autoría escrita a mano ({text_of(page, '.detail__author')})")

    # 14c. Buscar por título (sin ISBN): la edición española de Edhasa no trae serie ni categoría.
    page.get_by_role("button", name="Buscar metadatos en Internet").click()
    page.wait_for_selector("[data-testid=metadata-candidate]", timeout=20000)
    dialog = page.locator("[role=dialog]")
    candidates = dialog.locator("[data-testid=metadata-candidate]")
    check(candidates.count() == 2, f"La búsqueda por título devuelve los dos candidatos de «Sharpe y el Tigre de Bengala» ({candidates.count()})")
    first_text = " ".join(candidates.nth(0).inner_text().split())
    check(
        "Edhasa" in first_text and "2003" in first_text and "432 págs." in first_text and "Español" in first_text and "Bernard Cornwell" in first_text,
        "El primer candidato es la edición de Edhasa de 2003: 432 páginas, español, Bernard Cornwell",
    )
    check(
        candidates.nth(0).locator("[data-testid=candidate-category]").count() == 0 and "Serie:" not in first_text,
        "Open Library no da serie ni categoría para esa edición: el candidato no inventa nada",
    )
    second_category = candidates.nth(1).locator("[data-testid=candidate-category]")
    second_text = " ".join(second_category.first.inner_text().split()) if second_category.count() else ""
    check(second_text == "Categoría sugerida: Historia", f"El segundo candidato infiere «Historia» de sus subjects ({second_text})")
    shot(page, "236-sharpe-candidatos.png")
    check(dialog.get_by_role("button", name="Aplicar metadatos").is_enabled(), "Con título, autoría y año escritos a mano la coincidencia supera el umbral y el candidato se puede aplicar")
    dialog.get_by_role("button", name="Aplicar metadatos").click()
    toast = wait_toast(page)
    check(
        toast.startswith("Metadatos aplicados:") and "4 campos bloqueados sin tocar" in toast,
        f"Aplicar la edición de Edhasa respeta los cuatro campos bloqueados ({toast})",
    )
    settle(page)
    rows = table_rows(page)
    check(rows["publisher"]["value"] == "Edhasa" and rows["title"]["value"] == "Sharpe y el Tigre de Bengala", "Los campos bloqueados conservan lo escrito a mano")
    check(rows["publicationDate"]["value"] == "2003" and rows["pageCount"]["value"] == "432" and rows["language"]["value"] == "Español", f"Aplicar rellena año, páginas e idioma ({rows['publicationDate']['value']}, {rows['pageCount']['value']}, {rows['language']['value']})")
    check("Bernard Cornwell" in rows["authors"]["value"], f"Aplicar rellena la autoría ({rows['authors']['value']})")
    check(rows["isbn"]["value"] == "9788435035439", f"El ISBN de la edición queda en la ficha ({rows['isbn']['value']})")
    check(
        rows["cover"]["value"] == "Portada descargada" and text_of(page, ".detail__cover-caption") == "Portada de Open Library",
        f"La portada de Edhasa se descarga y se usa en la ficha ({rows['cover']['value']} / {text_of(page, '.detail__cover-caption')})",
    )
    check(rows["category"]["value"] == "—" and rows["series"]["value"] == "—", "Sin señal en Open Library, categoría y serie siguen vacías")
    check(text_of(page, "[data-testid=metadata-summary]") == "Sin serie ni categoría", f"Plegada, la cabecera resume «Sin serie ni categoría» ({text_of(page, '[data-testid=metadata-summary]')})")
    books = store_records(page, "books")
    faros = next((item for item in books if item.get("title") == "Sharpe y el Tigre de Bengala"), None)
    check(faros is not None and faros.get("category") is None and "OL21365386W" in str(faros.get("workId", "")), "IndexedDB guarda la obra OL21365386W sin categoría inventada")

    # 14d. Caso real «Sharpe's Tiger»: serie y posición desde las ediciones y categoría desde los subjects.
    page.locator("[data-testid=metadata-edit-title]").click()
    page.locator("[data-testid=metadata-edit-input-title]").fill("Sharpe's Tiger")
    page.locator("[data-testid=metadata-save-title]").click()
    wait_toast(page)
    settle(page)
    page.locator("[data-testid=metadata-edit-isbn]").click()
    page.locator("[data-testid=metadata-edit-input-isbn]").fill("")
    page.locator("[data-testid=metadata-save-isbn]").click()
    wait_toast(page)
    settle(page)
    rows = table_rows(page)
    check(rows["isbn"]["value"] == "—", "Vaciar el ISBN a mano deja el campo sin valor")
    check(text_of(page, ".detail__title") == "Sharpe's Tiger", "La ficha ya muestra «Sharpe's Tiger»")
    page.locator("[data-testid=metadata-edit-language]").click()
    page.locator("[data-testid=metadata-edit-input-language]").select_option(label="Sin idioma")
    page.locator("[data-testid=metadata-save-language]").click()
    toast = wait_toast(page)
    check(toast == "«Idioma» guardado a mano y bloqueado.", f"El idioma se puede vaciar a mano ({toast})")
    settle(page)
    rows = table_rows(page)
    check(rows["language"]["value"] == "—", "Sin idioma, la fila queda vacía")
    page.get_by_role("button", name="Buscar metadatos en Internet").click()
    page.wait_for_selector("[data-testid=metadata-candidate]", timeout=20000)
    dialog = page.locator("[role=dialog]")
    candidates = dialog.locator("[data-testid=metadata-candidate]")
    check(candidates.count() >= 1, f"La búsqueda por «Sharpe's Tiger» devuelve candidatos ({candidates.count()})")
    target = candidates.filter(has_text="Serie: Sharpe's Adventures · Libro 1").first
    check(target.count() == 1, "Entre los candidatos hay uno con «Serie: Sharpe's Adventures · Libro 1»")
    target.click()
    page.wait_for_timeout(250)
    check(target.locator("input").first.is_checked(), "Al pulsar el candidato queda seleccionado")
    target_text = " ".join(target.inner_text().split())
    check("Sharpe's Tiger" in target_text and "Bernard Cornwell" in target_text, f"El candidato con serie es la obra «Sharpe's Tiger» de Bernard Cornwell ({target_text[:160]})")
    tiger_category = target.locator("[data-testid=candidate-category]")
    tiger_category_text = " ".join(tiger_category.first.inner_text().split()) if tiger_category.count() else ""
    check(tiger_category_text == "Categoría sugerida: Historia", f"Ese candidato infiere «Historia» de los subjects ({tiger_category_text})")
    check("OL33010672M" in mock.edition_record_calls, "La serie se busca en la ficha de la edición (/books/OL33010672M.json)")
    check("OL23309W" in mock.work_editions_calls, "Y en las ediciones de la obra (/works/OL23309W/editions.json)")
    shot(page, "236b-sharpe-tiger-candidatos.png")
    check(dialog.get_by_role("button", name="Aplicar metadatos").is_enabled(), "El candidato con serie supera el umbral de revisión y se puede aplicar")
    dialog.get_by_role("button", name="Aplicar metadatos").click()
    toast = wait_toast(page)
    check(toast.startswith("Metadatos aplicados:") and "4 campos bloqueados sin tocar" in toast, f"Aplicar el candidato de Sharpe avisa de los campos bloqueados ({toast})")
    check("sin portada válida" in toast, f"Sin una portada descargable para esa edición, el aviso lo dice ({toast})")
    settle(page)
    rows = table_rows(page)
    check(rows["series"]["value"] == "Sharpe's Adventures · Libro 1" and "Open Library" in rows["series"]["source"], f"La fila de serie muestra «Sharpe's Adventures · Libro 1» con fuente Open Library ({rows['series']['value']})")
    check(rows["category"]["value"] == "Historia" and "Open Library" in rows["category"]["source"], f"La categoría inferida «Historia» se aplica con fuente Open Library ({rows['category']['value']})")
    check(rows["pageCount"]["value"] == "384", f"Aplicar actualiza las páginas de la edición de Sharpe ({rows['pageCount']['value']})")
    check(rows["publicationDate"]["value"] == "2003" and rows["publicationDate"]["pressed"] == "true", f"El año bloqueado a mano no se pisa ({rows['publicationDate']['value']})")
    check(text_of(page, "[data-testid=metadata-summary]") == "Serie: Sharpe's Adventures · 1 · Historia", f"El resumen plegado queda «Serie: Sharpe's Adventures · 1 · Historia» ({text_of(page, '[data-testid=metadata-summary]')})")
    check(page.locator("#series-name").input_value() == "Sharpe's Adventures" and page.locator("#series-position").input_value() == "1", f"El panel «Serie» de la ficha muestra «Sharpe's Adventures» en la posición 1 ({page.locator('#series-name').input_value()} · {page.locator('#series-position').input_value()})")
    books = store_records(page, "books")
    tiger = next((item for item in books if item.get("title") == "Sharpe's Tiger"), None)
    check(tiger is not None and tiger.get("category") == "Historia", "IndexedDB guarda la categoría «Historia» en el libro")
    check(tiger is not None and "OL23309W" in str(tiger.get("workId", "")), "El libro queda enlazado a la obra OL23309W")
    series_rows = store_records(page, "series")
    check(any(row.get("name") == "Sharpe's Adventures" for row in series_rows), f"Se crea la serie «Sharpe's Adventures» ({[row.get('name') for row in series_rows]})")
    links = [row for row in store_records(page, "workSeries") if "OL23309W" in str(row.get("workId", ""))]
    check(
        len(links) == 1 and links[0].get("position") == 1 and links[0].get("source") == "provider" and links[0].get("kind") == "series",
        "Se guarda el vínculo obra ↔ serie con posición 1 y origen del proveedor",
    )
    shot(page, "237-sharpe-serie-categoria.png", anchor=".detail-metadata", offset=140)

    # 14e. Etiquetas: añadir, crear con Enter, sin duplicados, quitar, autocompletar y renombrar.
    page.get_by_role("button", name="Añadir etiqueta").click()
    tag_input = page.locator("[data-testid=tag-input]")
    check(tag_input.count() == 1 and tag_input.evaluate("(el) => document.activeElement === el"), "«Añadir etiqueta» abre el campo y le da el foco")
    tag_input.fill("Favoritos")
    tag_submit = page.locator(".tag-add button[type=submit]")
    check(tag_submit.inner_text().strip() == "Crear “Favoritos”", f"Con un nombre nuevo, el botón propone «Crear “Favoritos”» ({tag_submit.inner_text().strip()})")
    shot(page, "238-etiquetas-creando.png", anchor=".tag-editor", offset=220)
    tag_submit.click()
    toast = wait_toast(page)
    check(toast == "Etiqueta «Favoritos» creada y añadida.", f"Crear una etiqueta avisa con un aviso ({toast})")
    settle(page)
    chips = page.locator("[data-testid=tag-chip]")
    check(chips.count() == 1 and "Favoritos" in chips.first.inner_text(), "La etiqueta aparece como chip en la ficha")
    tag_input.fill("clásicos")
    check(tag_submit.inner_text().strip() == "Crear “Clásicos”", f"El nombre se limpia: «clásicos» se propone como «Clásicos» ({tag_submit.inner_text().strip()})")
    tag_input.press("Enter")
    toast = wait_toast(page)
    check(toast == "Etiqueta «Clásicos» creada y añadida.", f"Enter también crea la etiqueta ({toast})")
    settle(page)
    check(chips.count() == 2, "La ficha tiene ya dos etiquetas")
    tag_input.fill("FAVORITOS")
    check(tag_submit.inner_text().strip() == "Añadir", "Un nombre existente cambia el botón a «Añadir»")
    tag_submit.click()
    toast = wait_toast(page)
    check(toast == "«Favoritos» ya estaba en el libro.", f"Añadir una etiqueta repetida no duplica y lo avisa ({toast})")
    settle(page)
    check(chips.count() == 2 and len(store_records(page, "tags")) == 2, "Sin mayúsculas ni acentos no se crean duplicados: dos en la ficha y dos en el catálogo")
    page.get_by_role("button", name="Quitar la etiqueta Clásicos").click()
    toast = wait_toast(page)
    check(toast == "Etiqueta «Clásicos» quitada del libro.", f"Quitar una etiqueta avisa con un aviso ({toast})")
    settle(page)
    check(chips.count() == 1 and len(store_records(page, "tags")) == 2, "La etiqueta sale del libro pero sigue en el catálogo")
    tag_input.fill("clas")
    page.wait_for_selector("[data-testid=tag-suggestion]", timeout=4000)
    suggestions = [text.strip() for text in page.locator("[data-testid=tag-suggestion]").all_inner_texts()]
    check(suggestions == ["Clásicos"], f"Al escribir «clas» autocompleta con la etiqueta existente ({suggestions})")
    page.locator("[data-testid=tag-suggestion]").first.click()
    toast = wait_toast(page)
    check(toast == "Etiqueta «Clásicos» añadida.", f"Elegir la sugerencia añade la etiqueta existente sin crear otra ({toast})")
    settle(page)
    check(chips.count() == 2 and len(store_records(page, "tags")) == 2, "Sigue habiendo dos etiquetas en el catálogo")
    page.get_by_role("button", name="Renombrar la etiqueta Clásicos").click()
    rename_input = page.get_by_label("Nuevo nombre para la etiqueta Clásicos")
    rename_input.fill("Clásicos de siempre")
    rename_input.press("Enter")
    toast = wait_toast(page)
    check(toast == "Etiqueta renombrada a «Clásicos de siempre».", f"Renombrar la etiqueta avisa con un aviso ({toast})")
    settle(page)
    check("Clásicos de siempre" in " ".join(page.locator(".tag-editor").inner_text().split()), "El chip muestra el nombre nuevo")
    page.get_by_role("button", name="Cerrar el añadido de etiquetas").click()
    page.wait_for_timeout(250)
    shot(page, "239-etiquetas-ficha.png", anchor=".tag-editor", offset=260)

    # 14f. Filtro por etiqueta en la biblioteca y búsqueda global.
    go_library(page)
    tag_filter = page.get_by_label("Filtrar por etiqueta")
    check(tag_filter.count() == 1, "La biblioteca ofrece un filtro por etiqueta")
    tag_options = [text.strip() for text in tag_filter.locator("option").all_inner_texts()]
    check(tag_options == ["Todas las etiquetas", "Clásicos de siempre (1)", "Favoritos (1)"], f"El filtro lista las etiquetas con su número de libros ({tag_options})")
    tag_filter.select_option(label="Favoritos (1)")
    page.wait_for_timeout(450)
    check(page.locator(".shelf-section--all .book-card").count() == 1, "Al filtrar por «Favoritos» queda un solo libro")
    check(text_of(page, ".shelf-section--all .book-card__title") == "Sharpe's Tiger", "El libro filtrado es «Sharpe's Tiger»")
    shot(page, "240-filtro-etiqueta.png")
    tag_filter.select_option(label="Todas las etiquetas")
    page.wait_for_timeout(450)
    check(page.locator(".shelf-section--all .book-card").count() == 5, "Al volver a «Todas las etiquetas» reaparecen los cinco libros")
    page.goto(BASE_URL + "#/search?q=favoritos", wait_until="networkidle")
    page.wait_for_timeout(700)
    search_text = " ".join(page.locator("main").inner_text().split())
    check("Sharpe's Tiger" in search_text, f"La búsqueda global encuentra el libro por su etiqueta ({search_text[:120]})")
    page.goto(BASE_URL + "#/search?q=clasicos", wait_until="networkidle")
    page.wait_for_timeout(700)
    search_text = " ".join(page.locator("main").inner_text().split())
    check("Sharpe's Tiger" in search_text, "La búsqueda global también ignora acentos al buscar por etiqueta")

    # 15. Ninguna pantalla principal habla de fases y la versión es 0.17.0.
    screens = [
        ("#/", "Biblioteca"),
        ("#/diario", "Diario"),
        ("#/collections", "Colecciones"),
        ("#/sources", "Fuentes"),
        ("#/translations", "Traducciones"),
        ("#/settings", "Ajustes"),
        ("#/settings/informacion", "Ajustes › Información"),
        ("#/settings/fuentes", "Ajustes › Fuentes"),
        ("#/search", "Búsqueda"),
    ]
    for path, name in screens:
        page.goto(BASE_URL + path, wait_until="networkidle")
        page.wait_for_timeout(550)
        body = page.locator("body").inner_text()
        check("Fase" not in body and "hoja de ruta" not in body.lower(), f"«{name}» no menciona fases ni hoja de ruta")
    check(text_of(page, ".sidebar__version") == "Pliego 0.17.0", f"El pie de la barra lateral dice «Pliego 0.17.0» ({text_of(page, '.sidebar__version')})")
    page.goto(BASE_URL + "#/settings/informacion", wait_until="networkidle")
    page.wait_for_timeout(600)
    info_text = " ".join(page.locator("main").inner_text().split())
    check("Versión 0.17.0" in info_text, f"Ajustes › Información muestra «Versión 0.17.0» ({info_text[:160]})")
    page.goto(BASE_URL + "#/sources", wait_until="networkidle")
    page.wait_for_timeout(600)
    sources_text = " ".join(page.locator("main").inner_text().split())
    check("Google Drive" in sources_text and "Box" in sources_text, "Fuentes presenta Google Drive y Box")
    check("Próximamente" not in sources_text and "pendiente de conectar" not in sources_text.lower(), "Fuentes ya no anuncia Drive ni Box como «Próximamente»")
    check("No configurada" in sources_text and "Configura tu cuenta en Ajustes › Nube" in sources_text, "Sin credenciales, Drive y Box piden configurarse en Ajustes › Nube")
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    open_book_from_library(page, "Sharpe's Tiger")
    detail_text = " ".join(page.locator("body").inner_text().split())
    check("Fase" not in detail_text and "Próximamente" not in detail_text, "La ficha del libro no menciona fases ni próximamente")
    check(page.locator("[data-testid=metadata-panel]").count() == 0, "Al volver a abrir la ficha, la sección vuelve a estar plegada")

    # 16. Cero errores de consola salvo el 400 simulado y los 404 sin fixture.
    unexpected, allowed_400, allowed_404 = classify_errors(errors)
    check(len(unexpected) == 0, f"Sin errores de consola en escritorio ({unexpected[:3]})")
    check(allowed_400 == 1, f"El único 400 de consola es el simulado de Open Library ({allowed_400})")
    check(allowed_404 >= 0, f"Los 404 de Open Library sin fixture no cuentan como error ({allowed_404})")
    context.close()


# ------------------------ aceptar cualquier % y cambiar la portada (0.17.0) ---
def test_accept_and_covers(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 · Aceptar cualquier porcentaje y cambiar la portada ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[dict[str, str]] = []
    messages: list[str] = []
    watch_errors(page, errors, messages)
    mock = OpenLibraryMock()
    mock.attach(page)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    import_files(
        page,
        [
            "el-nombre-del-viento.epub",
            "el-juego-del-angel.epub",
            "la-sombra-del-viento.epub",
            "el-temor-de-un-hombre-sabio.epub",
            "cuaderno-de-faros.epub",
        ],
    )
    check(page.locator(".shelf-section--all .book-card").count() == 5, "Se importan cinco EPUB de prueba")

    # 1. Portada desde una imagen del dispositivo.
    open_book_from_library(page, "El nombre del viento")
    page.locator("[data-testid=cover-change-open]").click()
    page.wait_for_selector("[data-testid=cover-change]", timeout=5000)
    dialog = page.locator("[role=dialog]")
    check("Cambiar portada" in text_of(page, "[role=dialog]"), "La ficha abre el diálogo «Cambiar portada»")
    check(
        dialog.locator("[data-testid=cover-tab-file]").get_attribute("aria-selected") == "true",
        "El diálogo abre en la pestaña «Desde un archivo»",
    )
    check(
        dialog.locator("[data-testid=cover-file-input]").get_attribute("accept") == "image/*,.epub,application/epub+zip",
        "El selector acepta imágenes y también archivos EPUB",
    )
    shot(page, "351-portada-archivo.png")
    dialog.locator("[data-testid=cover-file-input]").set_input_files(str(FIX / "lustre.png"))
    toast = wait_toast(page)
    check(toast == "Portada cambiada.", f"Elegir una imagen del dispositivo cambia la portada al momento ({toast})")
    page.wait_for_selector("[data-testid=cover-change]", state="detached", timeout=5000)
    settle(page)
    caption = text_of(page, ".detail__cover-caption")
    check(caption == "Portada descargada", f"La portada tomada de un archivo queda como «Portada descargada» ({caption})")
    first_cover = next(
        (item.get("coverHash") for item in store_records(page, "books") if item.get("title") == "El nombre del viento"), None
    )
    check(bool(first_cover), "IndexedDB guarda la huella de la portada elegida")

    # 2. Portada tomada de un EPUB del dispositivo.
    page.locator("[data-testid=cover-change-open]").click()
    page.wait_for_selector("[data-testid=cover-change]", timeout=5000)
    page.locator("[data-testid=cover-file-input]").set_input_files(str(FIX / "cuaderno-de-faros.epub"))
    toast = wait_toast(page)
    check(toast == "Portada cambiada.", f"Un EPUB del dispositivo también sirve: se toma su portada ({toast})")
    page.wait_for_selector("[data-testid=cover-change]", state="detached", timeout=5000)
    settle(page)
    second_cover = next(
        (item.get("coverHash") for item in store_records(page, "books") if item.get("title") == "El nombre del viento"), None
    )
    check(bool(second_cover) and second_cover != first_cover, "La portada del EPUB sustituye a la anterior")

    # 3. Portada buscada en Internet, con el porcentaje que sea.
    page.locator("[data-testid=cover-change-open]").click()
    page.wait_for_selector("[data-testid=cover-change]", timeout=5000)
    page.locator("[data-testid=cover-tab-online]").click()
    page.wait_for_selector("[data-testid=cover-result]", timeout=15000)
    results = page.locator("[data-testid=cover-result]")
    check(results.count() >= 1, f"«Buscar en Internet» ofrece portadas de Open Library ({results.count()})")
    try:
        page.wait_for_function(
            "() => { const img = document.querySelector('[data-testid=cover-result] img'); return Boolean(img && img.complete && img.naturalWidth > 0); }",
            timeout=15000,
        )
        thumb_ready = True
    except Exception:
        thumb_ready = False
    check(thumb_ready, "La portada del resultado se descarga y se ve antes de elegirla")
    check(
        text_of(page, ".cover-change__online .metadata-search__hint").startswith("Elige una portada de cualquier resultado"),
        "La pestaña de Internet aclara que vale cualquier resultado, sea cual sea su porcentaje",
    )
    apply_button = page.locator("[data-testid=cover-apply]")
    check(
        apply_button.is_enabled() and "Usar esta portada" in apply_button.inner_text(),
        "El botón «Usar esta portada» está disponible sin mirar el porcentaje",
    )
    shot(page, "352-portada-internet.png")
    apply_button.click()
    toast = wait_toast(page)
    check(toast == "Portada cambiada desde Open Library.", f"Aplicar una portada de Internet avisa del origen ({toast})")
    settle(page)
    caption = text_of(page, ".detail__cover-caption")
    check(caption == "Portada de Open Library", f"Tras buscarla en Internet, la portada es «Portada de Open Library» ({caption})")
    check(any("/b/id/" in call for call in mock.cover_calls), "La portada se descarga de covers.openlibrary.org")

    # 4. Aceptar un candidato por debajo del 70 % desde el diálogo, con el título bloqueado.
    go_library(page)
    open_book_from_library(page, "El temor de un hombre sabio")
    open_metadata_panel(page)
    page.locator("[data-testid=metadata-edit-title]").click()
    page.locator("[data-testid=metadata-edit-input-title]").fill("Tigre de bengala")
    page.locator("[data-testid=metadata-save-title]").click()
    toast = wait_toast(page)
    check(toast == "«Título» guardado a mano y bloqueado.", f"El título se escribe a mano y queda bloqueado ({toast})")
    settle(page)
    page.get_by_role("button", name="Buscar metadatos en Internet").click()
    page.wait_for_selector("[data-testid=metadata-search]", timeout=5000)
    page.wait_for_selector("[data-testid=metadata-candidate]", timeout=15000)
    search_dialog = page.locator("[role=dialog]")
    candidates = search_dialog.locator("[data-testid=metadata-candidate]")
    reject_index = -1
    for index in range(candidates.count()):
        text = " ".join(candidates.nth(index).inner_text().split())
        if "Coincidencia baja" in text:
            reject_index = index
            break
    check(reject_index >= 0, "La búsqueda de «Tigre de bengala» devuelve un candidato con coincidencia baja (menos del 70 %)")
    if reject_index >= 0:
        candidates.nth(reject_index).click()
        page.wait_for_selector("[data-testid=metadata-low-match-note]", timeout=5000)
        note = text_of(page, "[data-testid=metadata-low-match-note]")
        check("Puedes aplicarlo igualmente" in note, f"El aviso de coincidencia baja dice que se puede aplicar igualmente ({note[:90]})")
        score_text = " ".join(candidates.nth(reject_index).locator("[data-testid=candidate-score]").inner_text().split())
        check(score_text.endswith("%") and int(score_text.split("%")[0]) < 70, f"El candidato elegido tiene menos del 70 % ({score_text})")
        apply_meta = search_dialog.get_by_role("button", name="Aplicar metadatos")
        check(apply_meta.is_enabled(), "«Aplicar metadatos» está habilitado aunque la coincidencia sea baja")
        shot(page, "350-metadatos-aceptar-bajo.png")
        apply_meta.click()
        toast = wait_toast(page)
        check(
            toast.startswith("Metadatos aplicados:") and "1 campo bloqueado sin tocar" in toast,
            f"Aplicar un candidato de coincidencia baja avisa de los campos bloqueados ({toast})",
        )
        settle(page)
        check(text_of(page, ".detail__title") == "Tigre de bengala", "El título bloqueado no se toca al aceptar el candidato de coincidencia baja")
        rows = table_rows(page)
        check(
            rows["publisher"]["value"] == "Edhasa" and "Open Library" in rows["publisher"]["source"],
            f"La editorial sí se aplica con fuente Open Library ({rows['publisher']['value']})",
        )
        check(rows["title"]["pressed"] == "true" and rows["title"]["value"] == "Tigre de bengala", "El título sigue bloqueado con su valor escrito a mano")

    # 5. Lote: «Aceptar todos los de revisar» y «Aplicar de todos modos» por fila.
    go_library(page)
    open_book_from_library(page, "Cuaderno de faros")
    open_metadata_panel(page)
    page.locator("[data-testid=metadata-edit-title]").click()
    page.locator("[data-testid=metadata-edit-input-title]").fill("El tigre de Bengala")
    page.locator("[data-testid=metadata-save-title]").click()
    toast = wait_toast(page)
    check(toast == "«Título» guardado a mano y bloqueado.", f"El segundo título de prueba también queda bloqueado ({toast})")
    settle(page)
    go_library(page)
    page.get_by_role("button", name="Metadatos en lote").click()
    page.wait_for_selector("[data-testid=metadata-batch]", timeout=8000)
    batch = page.locator("[role=dialog]")
    missing_button = batch.get_by_role("button", name="Todos los que no tienen metadatos (3)")
    check(missing_button.count() == 1, "El panel de lote cuenta los tres libros sin metadatos")
    missing_button.click()
    page.wait_for_timeout(200)
    batch_row(page, "El tigre de Bengala").locator("input[type=checkbox]").check()
    page.wait_for_timeout(200)
    check(text_of(page, "[data-testid=batch-selected-count]") == "4 seleccionados", "Se pueden añadir a mano libros ya tocados a la búsqueda en lote")
    batch.get_by_role("button", name="Iniciar búsqueda").click()
    check(
        wait_counters(page, {"applied": 2, "review": 1, "notFound": 1, "failed": 0}, timeout=30000),
        f"El lote reparte los cuatro libros: dos aplicados, uno por revisar y uno sin coincidencia alta (applied {counter_value(page, 'applied')}, review {counter_value(page, 'review')}, notFound {counter_value(page, 'notFound')})",
    )
    review_row = batch_row(page, "El juego del ángel")
    check("Por revisar · 94 %" in " ".join(review_row.inner_text().split()), "El candidato al 94 % queda «Por revisar»")
    tiger_row = batch_row(page, "El tigre de Bengala")
    tiger_text = " ".join(tiger_row.inner_text().split())
    check(
        "Sin coincidencias" in tiger_text and "Aplicar de todos modos" in tiger_text,
        f"El candidato por debajo del 70 % se ofrece para aplicar de todos modos ({tiger_text[:140]})",
    )
    accept_all = page.locator("[data-testid=batch-accept-all]")
    check(
        accept_all.is_enabled() and "Aceptar todos los de revisar (1)" in accept_all.inner_text(),
        "El pie del lote ofrece «Aceptar todos los de revisar (1)»",
    )
    shot(page, "353-lote-aceptar-todo.png")
    accept_all.click()
    toast = wait_toast(page)
    check(
        toast == "Se aplicó 1 libro con su candidato. Los campos bloqueados no se han tocado.",
        f"«Aceptar todos los de revisar» aplica el candidato pendiente ({toast})",
    )
    check(
        wait_counters(page, {"applied": 3, "review": 0, "notFound": 1, "failed": 0}, timeout=15000),
        "Aceptar el de revisar lo pasa a aplicado y deja el contador de revisión a cero",
    )
    books = store_records(page, "books")
    angel = next((item for item in books if str(item.get("title", "")).lower() == "el juego del ángel"), None)
    check(angel is not None and angel.get("metadataStatus") == "matched", "El libro aceptado desde el lote queda con metadatos aplicados en IndexedDB")
    settle(page)
    tiger_row = batch_row(page, "El tigre de Bengala")
    accept_one = tiger_row.locator("[data-testid=batch-accept-job]")
    check(accept_one.count() == 1, "La fila del candidato bajo sigue ofreciendo «Aplicar de todos modos»")
    accept_one_text = " ".join(accept_one.inner_text().split()) if accept_one.count() else ""
    check(accept_one_text.startswith("Aplicar de todos modos") and "%" in accept_one_text, f"La fila ofrece «{accept_one_text}»")
    shot(page, "354-lote-aplicar-de-todos-modos.png")
    accept_one.click()
    toast = wait_toast(page)
    check(
        toast == "Candidato aplicado. Los campos bloqueados no se han tocado.",
        f"«Aplicar de todos modos» aplica el candidato de coincidencia baja ({toast})",
    )
    check(
        wait_counters(page, {"applied": 4, "review": 0, "notFound": 0, "failed": 0}, timeout=15000),
        "Tras aplicarlo, el contador de aplicados sube y el de sin coincidencias baja",
    )
    check("Aplicado" in " ".join(batch_row(page, "El tigre de Bengala").inner_text().split()), "La fila aplicada pasa a «Aplicado»")
    books = store_records(page, "books")
    tiger = next((item for item in books if item.get("title") == "El tigre de Bengala"), None)
    check(
        tiger is not None and tiger.get("publisher") == "Edhasa",
        f"IndexedDB guarda la editorial aplicada al libro del lote ({tiger.get('publisher') if tiger else 'sin libro'})",
    )
    check(tiger is not None and "title" in (tiger.get("lockedFields") or []), "El título bloqueado sigue bloqueado tras aplicar desde el lote")
    check(tiger is not None and tiger.get("metadataStatus") == "matched", "El libro del lote queda con metadatos aplicados")
    unexpected, _, allowed_404 = classify_errors(errors)
    check(len(unexpected) == 0, f"Sin errores de consola al aceptar porcentajes y cambiar portadas ({unexpected[:3]})")
    check(allowed_404 >= 0, f"Los 404 de Open Library sin fixture no cuentan como error ({allowed_404})")
    context.close()


# ------------------------------------------------------------------- móvil ---
def test_mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 · Metadatos y series ==")
    context = browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True, locale="es-ES")
    page = context.new_page()
    errors: list[dict[str, str]] = []
    messages: list[str] = []
    watch_errors(page, errors, messages)
    mock = OpenLibraryMock()
    mock.attach(page)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    import_files(page, ["el-nombre-del-viento.epub"])
    open_book_from_library(page, "El nombre del viento")

    page.get_by_role("button", name="Buscar metadatos en Internet").click()
    page.wait_for_selector("[data-testid=metadata-candidate]", timeout=20000)
    page.wait_for_timeout(300)
    box = page.locator("[role=dialog]").bounding_box()
    fits = box is not None and box["x"] >= -1 and box["x"] + box["width"] <= MOBILE["width"] + 1
    check(fits, f"En móvil el diálogo de candidatos cabe en la pantalla ({box})")
    check(overflow_x(page) <= 1, f"El diálogo de candidatos no desborda en horizontal ({overflow_x(page)})")
    check("/b/id/15768272-S.jpg" in mock.cover_calls and wait_thumb(page), "En móvil se carga la miniatura del candidato")
    shot(page, "190-movil-metadatos-candidatos.png")
    page.locator("[role=dialog]").get_by_role("button", name="Aplicar metadatos").click()
    wait_toast(page)
    settle(page)
    check(text_of(page, ".detail__title") == "El Nombre del Viento", "En móvil se aplican los metadatos a la ficha")
    check(text_of(page, "[data-testid=metadata-summary]").startswith("Serie: The Kingkiller Chronicle · 1"), f"En móvil la cabecera plegada resume serie y posición ({text_of(page, '[data-testid=metadata-summary]')})")
    open_metadata_panel(page)
    check(page.locator("[data-testid=metadata-table] tr[data-field]").count() == 12, "En móvil la tabla campo → valor → fuente muestra los doce campos")
    check(overflow_x(page) <= 1, f"La ficha en móvil con la sección desplegada no desborda en horizontal ({overflow_x(page)})")
    shot(page, "244-movil-metadatos-desplegados.png", anchor=".detail-metadata", offset=110)
    check(overflow_x(page) <= 1, f"La ficha con la tabla de metadatos no desborda en horizontal ({overflow_x(page)})")
    shot(page, "191-movil-metadatos-tabla.png", anchor="[data-testid=metadata-table]")
    page.locator("#series-name").fill("Crónica del asesino de reyes")
    page.locator("#series-total").fill("3")
    page.get_by_role("button", name="Guardar serie").click()
    wait_toast(page)
    settle(page)
    check(text_of(page, ".detail__eyebrow [data-testid=series-badge]") == "Libro 1 de 3", "En móvil se guarda la serie y aparece la insignia «Libro 1 de 3»")
    check(overflow_x(page) <= 1, f"El editor de serie no desborda en horizontal ({overflow_x(page)})")

    go_library(page)
    check(overflow_x(page) <= 1, f"La biblioteca con series no desborda en horizontal ({overflow_x(page)})")
    series_card = page.locator("[data-testid=series-card]").first
    check(series_card.count() == 1, "En móvil la biblioteca muestra la tarjeta de la serie")
    series_card.click()
    page.wait_for_selector("[data-testid=series-view]", timeout=10000)
    page.wait_for_timeout(300)
    check(overflow_x(page) <= 1, f"La vista de serie no desborda en horizontal ({overflow_x(page)})")
    go_library(page)
    page.get_by_role("button", name="Metadatos en lote").click()
    page.wait_for_selector("[data-testid=metadata-batch]", timeout=8000)
    page.wait_for_timeout(300)
    box = page.locator("[role=dialog]").bounding_box()
    fits = box is not None and box["x"] >= -1 and box["x"] + box["width"] <= MOBILE["width"] + 1
    check(fits, f"En móvil el panel de lote cabe en la pantalla ({box})")
    check(overflow_x(page) <= 1, f"El panel de lote no desborda en horizontal ({overflow_x(page)})")
    shot(page, "192-movil-lote.png")
    unexpected, _, allowed_404 = classify_errors(errors)
    check(len(unexpected) == 0, f"Sin errores de consola en móvil ({unexpected[:3]})")
    context.close()


def main() -> int:
    print(f"Pliego · E2E de metadatos, series y portadas · {BASE_URL}")
    for name in (
        "el-nombre-del-viento.epub",
        "el-juego-del-angel.epub",
        "la-sombra-del-viento.epub",
        "el-temor-de-un-hombre-sabio.epub",
        "cuaderno-de-faros.epub",
    ):
        if not (FIX / name).exists():
            print(f"Falta el archivo de prueba {name}. Ejecuta python3 tests/fixtures/make_metadata_epubs.py")
            return 2
    if not (META / "isbn-9788466354028.json").exists() or not (META / "search-el-juego-del-angel.json").exists():
        print("Faltan los fixtures de Open Library en tests/fixtures/metadata/.")
        return 2
    executable = os.environ.get("FOLIO_CHROMIUM") or ("/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=executable, args=["--no-sandbox"])
        try:
            test_desktop(browser)
            test_accept_and_covers(browser)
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
