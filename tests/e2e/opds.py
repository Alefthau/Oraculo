#!/usr/bin/env python3
"""
Prueba E2E de la Fase 9: fuentes OPDS y servidores Calibre.

Recorre la compilación de producción servida bajo /Oraculo/ con Chromium
(Playwright para Python) e intercepta con `page.route` catálogos OPDS de prueba
servidos desde `tests/fixtures/opds/` (sin red externa):
  * añadir un catálogo OPDS 1.2 (Atom/XML) por URL y ver su estado real
    (conectada, protocolo, título, autenticación);
  * navegar por secciones con portadas, migas de pan y paginación;
  * buscar con la plantilla OpenSearch del catálogo;
  * descargar un EPUB y un PDF, importarlos a la biblioteca y abrirlos en el
    lector;
  * errores: URL que no es OPDS, red caída, 401 que pide credenciales, fuente
    que deja de responder;
  * autenticación básica (con usuario y contraseña) y contraseña solo en
    memoria si la bóveda está bloqueada;
  * catálogo OPDS 2.0 (JSON) y servidor Calibre (normaliza a /opds);
  * editar nombre y URL, eliminar la fuente conservando los libros, y
    persistencia tras recargar;
  * escritorio 1440x900 y móvil 390x844, sin errores de consola.

Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/opds.py

Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import base64
import os
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import Browser, BrowserContext, Page, Route, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / "tests" / "fixtures" / "opds"
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)

DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}

OPDS_HOST = "https://opds.example.test"
CALIBRE_HOST = "https://calibre.example.test:8081"
PRIVATE_HOST = "https://privado.example.test"
DOWN_HOST = "https://caido.example.test"
PRIVATE_USER = "ana"
PRIVATE_PASSWORD = "secreta"
PRIVATE_AUTH = "Basic " + base64.b64encode(f"{PRIVATE_USER}:{PRIVATE_PASSWORD}".encode()).decode()

TEXT_ROUTES = {
    "/opds": ("catalogo.xml", "application/atom+xml; charset=utf-8"),
    "/opds/": ("catalogo.xml", "application/atom+xml; charset=utf-8"),
    "/opds/catalogo.xml": ("catalogo.xml", "application/atom+xml; charset=utf-8"),
    "/opds/seccion-novela.xml": ("seccion-novela.xml", "application/atom+xml; charset=utf-8"),
    "/opds/seccion-novela-2.xml": ("seccion-novela-2.xml", "application/atom+xml; charset=utf-8"),
    "/opds/seccion-manuales.xml": ("seccion-manuales.xml", "application/atom+xml; charset=utf-8"),
    "/opds/osd.xml": ("osd.xml", "application/opensearchdescription+xml; charset=utf-8"),
    "/opds/buscar": ("busqueda.xml", "application/atom+xml; charset=utf-8"),
    "/json/catalogo.json": ("json/catalogo.json", "application/opds+json"),
    "/json/seccion-ensayo.json": ("json/seccion-ensayo.json", "application/opds+json"),
    "/json/buscar": ("json/busqueda.json", "application/opds+json"),
    "/no-opds.html": ("no-opds.html", "text/html; charset=utf-8"),
}

BINARY_ROUTES = {
    "/opds/libros/cuaderno-de-faros.epub": ("libros/cuaderno-de-faros.epub", "application/epub+zip", "cuaderno-de-faros.epub"),
    "/opds/libros/el-faro-de-hierro.epub": ("libros/cuaderno-de-faros.epub", "application/epub+zip", "el-faro-de-hierro.epub"),
    "/opds/libros/manual-de-taller.pdf": ("libros/manual-de-taller.pdf", "application/pdf", "manual-de-taller.pdf"),
    "/opds/portadas/cuaderno-de-faros.png": ("portadas/cuaderno-de-faros.png", "image/png", None),
    "/opds/portadas/manual-de-taller.png": ("portadas/manual-de-taller.png", "image/png", None),
}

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
def scroll_to_top(page: Page) -> None:
    page.evaluate(
        """() => {
            window.scrollTo(0, 0);
            document.documentElement.scrollTop = 0;
            document.body.scrollTop = 0;
            document.querySelectorAll('main, .page, .route').forEach((el) => { el.scrollTop = 0; });
        }"""
    )


def wait_toasts(page: Page, timeout: int = 8000) -> None:
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=timeout)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)


def settle(page: Page, ms: int = 300) -> None:
    wait_toasts(page)
    scroll_to_top(page)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str) -> Path:
    settle(page)
    page.wait_for_timeout(120)
    path = OUT / name
    page.screenshot(path=str(path), full_page=False)
    print(f"  captura  {path}")
    return path


def shot_view(page: Page, name: str) -> Path:
    """Captura la vista actual sin volver arriba (para estados de descarga o tarjetas)."""
    wait_toasts(page)
    page.wait_for_timeout(150)
    path = OUT / name
    page.screenshot(path=str(path), full_page=False)
    print(f"  captura  {path}")
    return path


def go(page: Page, hash_route: str, expect_selector: str) -> None:
    page.goto(f"{BASE_URL}{hash_route}", wait_until="domcontentloaded")
    page.wait_for_selector(expect_selector, timeout=12000)
    settle(page)


def watch_errors(page: Page, bucket: list[str]) -> None:
    page.on("pageerror", lambda error: bucket.append(f"pageerror: {error}"))
    def on_console(msg):
        if msg.type != "error":
            return
        # Chromium registra así las respuestas HTTP no-2xx (401, 404) y las
        # conexiones cortadas de los escenarios de error; no son errores de la app.
        if msg.text.startswith("Failed to load resource"):
            return
        bucket.append(f"console.error: {msg.text}")

    page.on("console", on_console)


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


# ------------------------------------------------------------ rutas fingidas ---
def install_routes(context: BrowserContext) -> dict:
    """Sirve los catálogos de `tests/fixtures/opds` con CORS como lo haría un servidor real."""
    state = {"fail_root": False, "stable": True}

    def fulfill(
        route: Route,
        body: bytes | str,
        content_type: str,
        status: int = 200,
        extra: dict[str, str] | None = None,
    ) -> None:
        headers = {"access-control-allow-origin": "*", "content-type": content_type}
        if extra:
            headers.update(extra)
        route.fulfill(status=status, headers=headers, body=body)

    def text_route(route: Route, name: str, content_type: str) -> None:
        fulfill(route, (FIX / name).read_bytes(), content_type)

    def handle(route: Route) -> None:
        request = route.request
        parsed = urlparse(request.url)
        host = f"{parsed.scheme}://{parsed.netloc}"
        path = parsed.path

        if request.method == "OPTIONS":
            route.fulfill(
                status=204,
                headers={
                    "access-control-allow-origin": "*",
                    "access-control-allow-headers": "authorization, accept, content-type",
                    "access-control-allow-methods": "GET, OPTIONS",
                    "access-control-max-age": "600",
                },
            )
            return

        # Catálogo privado: 401 con Basic hasta que llegan las credenciales.
        if host == PRIVATE_HOST:
            if path in ("/opds", "/opds/", "/opds/catalogo.xml"):
                if request.headers.get("authorization") == PRIVATE_AUTH:
                    text_route(route, "catalogo.xml", "application/atom+xml; charset=utf-8")
                else:
                    fulfill(
                        route,
                        "Acceso restringido",
                        "text/plain; charset=utf-8",
                        status=401,
                        extra={"www-authenticate": 'Basic realm="Biblioteca privada"'},
                    )
                return
            if path == "/opds/osd.xml":
                text_route(route, "osd.xml", "application/opensearchdescription+xml; charset=utf-8")
                return
            fulfill(route, "No encontrado", "text/plain; charset=utf-8", status=404)
            return

        if path == "/opds/inestable.xml":
            if state["stable"]:
                text_route(route, "catalogo.xml", "application/atom+xml; charset=utf-8")
            else:
                fulfill(route, "No encontrado", "text/plain; charset=utf-8", status=404)
            return

        if state["fail_root"] and path in ("/opds", "/opds/", "/opds/catalogo.xml"):
            fulfill(route, "No encontrado", "text/plain; charset=utf-8", status=404)
            return

        if path in BINARY_ROUTES:
            name, content_type, filename = BINARY_ROUTES[path]
            extra = {"content-disposition": f'attachment; filename="{filename}"'} if filename else None
            fulfill(route, (FIX / name).read_bytes(), content_type, extra=extra)
            return

        if path in TEXT_ROUTES:
            name, content_type = TEXT_ROUTES[path]
            text_route(route, name, content_type)
            return

        fulfill(route, "No encontrado", "text/plain; charset=utf-8", status=404)

    context.route(f"{OPDS_HOST}/**", handle)
    context.route(f"{CALIBRE_HOST}/**", handle)
    context.route(f"{PRIVATE_HOST}/**", handle)
    context.route(f"{DOWN_HOST}/**", lambda route: route.abort("failed"))
    return state


# --------------------------------------------------------------- acciones UI ---
def source_card(page: Page, name: str):
    """Tarjeta de fuente cuyo nombre visible coincide exactamente."""
    return page.locator(".source-card--active").filter(
        has=page.locator(".source-card__name", has_text=re.compile(rf"^{re.escape(name)}$"))
    )


def open_add_form(page: Page, provider: str):
    page.get_by_role("button", name="Añadir nueva fuente").click()
    choose = page.get_by_role("dialog", name="Añadir nueva fuente")
    choose.wait_for(timeout=6000)
    choose.locator(".source-option", has_text=provider).get_by_role("button", name="Añadir").click()
    title = "Añadir servidor Calibre" if provider == "Servidor Calibre" else "Añadir catálogo OPDS"
    form = page.get_by_role("dialog", name=title)
    form.wait_for(timeout=6000)
    page.wait_for_timeout(150)
    return form


def fill_source_form(form, name: str | None = None, url: str | None = None, username: str | None = None, password: str | None = None) -> None:
    if name is not None:
        form.locator('input[name="name"]').fill(name)
    if url is not None:
        form.locator('input[name="url"]').fill(url)
    if username is not None:
        form.locator('input[name="username"]').fill(username)
    if password is not None:
        form.locator('input[name="password"]').fill(password)


def add_source(page: Page, provider: str, name: str, url: str, username: str | None = None, password: str | None = None) -> None:
    form = open_add_form(page, provider)
    fill_source_form(form, name=name, url=url, username=username, password=password)
    form.get_by_role("button", name="Añadir fuente").click()
    form.wait_for(state="detached", timeout=12000)
    settle(page)


def open_sources(page: Page) -> None:
    go(page, "#/sources", ".sources-page")


def open_browser(page: Page, name: str) -> None:
    source_card(page, name).get_by_role("button", name="Explorar catálogo").click()
    page.wait_for_selector(".opds-page", timeout=10000)


def delete_source(page: Page, name: str) -> None:
    source_card(page, name).get_by_role("button", name="Eliminar").click()
    confirm = page.get_by_role("dialog", name=re.compile(rf"^Eliminar «{re.escape(name)}»$"))
    confirm.wait_for(timeout=6000)
    confirm.get_by_role("button", name="Eliminar fuente").click()
    page.wait_for_function(
        """(target) => !Array.from(document.querySelectorAll('.source-card__name')).some((el) => el.textContent.trim() === target)""",
        arg=name,
        timeout=10000,
    )
    settle(page)


def library_titles(page: Page) -> list[str]:
    return [t.strip() for t in page.locator(".shelf-section--all .book-card__title").all_inner_texts()]


def open_book_from_library(page: Page, title: str) -> None:
    cards = page.locator(".shelf-section--all .book-card")
    for index in range(cards.count()):
        card = cards.nth(index)
        if card.locator(".book-card__title").inner_text().strip() == title:
            card.locator(".book-card__link").click()
            page.wait_for_selector(".detail__title", timeout=8000)
            settle(page)
            return
    raise AssertionError(f"No se encontró «{title}» en la biblioteca")


def wait_covers(page: Page, minimum: int = 1, timeout: int = 10000) -> None:
    page.wait_for_function(
        """(min) => {
            const images = Array.from(document.querySelectorAll('.opds-card__cover'));
            return images.length >= min && images.every((img) => img.complete && img.naturalWidth > 0);
        }""",
        arg=minimum,
        timeout=timeout,
    )


# --------------------------------------------------------------- escritorio ---
def desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    state = install_routes(context)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    page.goto(BASE_URL, wait_until="networkidle")
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".app-header", timeout=15000)

    # 1. Fuentes: Drive y Box son cuentas reales; sin credenciales no simulan conexión.
    open_sources(page)
    check(source_card(page, "Biblioteca local").count() == 1, "La biblioteca local sigue siendo la fuente activa")
    check(page.locator(".source-card--cloud").count() == 2, "Google Drive y Box aparecen como cuentas en la nube")
    cloud_text = page.locator(".source-card--cloud").first.inner_text()
    check("No configurada" in cloud_text, "Sin credenciales, la cuenta de nube figura como «No configurada»")
    check("Configura tu cuenta en Ajustes › Nube" in cloud_text, "La tarjeta indica dónde configurar la cuenta sin simular conexión")

    # 2. Añadir un catálogo OPDS 1.2 real por URL.
    form = open_add_form(page, "Catálogo OPDS")
    form_title = form.locator(".dialog__title").inner_text()
    check(form_title == "Añadir catálogo OPDS", "El formulario de alta se titula «Añadir catálogo OPDS»")
    fill_source_form(form, name="Biblioteca de Faros", url=f"{OPDS_HOST}/opds/catalogo.xml")
    form.get_by_role("button", name="Añadir fuente").click()
    form.wait_for(state="detached", timeout=12000)
    settle(page)
    card = source_card(page, "Biblioteca de Faros")
    check(card.count() == 1, "El catálogo añadido aparece como fuente")
    card_text = card.inner_text()
    check("Conectada" in card_text, "La fuente muestra el estado real «Conectada»")
    check("Catálogo OPDS · OPDS 1.2" in card_text.upper().title().replace("Opds", "OPDS"), "La tarjeta indica el tipo y la versión OPDS detectada")
    check("Catálogo «Biblioteca de Faros»" in card_text, "La tarjeta muestra el título que anuncia el catálogo")
    check(f"{OPDS_HOST}/opds/catalogo.xml" in card_text, "La tarjeta muestra la URL del catálogo")
    check("Sin autenticación" in card_text, "La tarjeta indica que el catálogo es público")
    shot(page, "170-fuentes-opds.png")

    # 3. Navegador OPDS: raíz con secciones.
    card.get_by_role("button", name="Explorar catálogo").click()
    page.wait_for_selector(".opds-card", timeout=10000)
    page.wait_for_timeout(300)
    root_titles = [t.strip() for t in page.locator(".opds-card__title").all_inner_texts()]
    check(root_titles == ["Novela", "Manuales"], f"La raíz del catálogo muestra sus secciones ({root_titles})")
    check("Fuentes" in page.locator(".opds-crumbs").inner_text(), "El navegador tiene migas de pan con vuelta a Fuentes")
    check(page.locator(".opds-search__form").count() == 1, "El catálogo con OpenSearch ofrece buscador")
    check("OPDS 1.2 · Atom/XML" in page.locator(".opds-page").inner_text(), "El navegador muestra la versión OPDS del catálogo")

    # 4. Abrir la sección «Novela»: portadas, formatos, tamaño y formato no admitido.
    page.locator(".opds-card", has_text="Novela").get_by_role("button", name="Abrir sección").click()
    page.wait_for_selector(".opds-card[data-entry-id='urn:faros:libro:cuaderno-de-faros']", timeout=10000)
    wait_covers(page, 2)
    check(page.locator(".opds-crumbs__item.is-current").inner_text().strip() == "Novela", "Las migas de pan sitúan en la sección Novela")
    novela_text = page.locator(".opds-grid").inner_text()
    check("Cuaderno de faros" in novela_text and "Ana Ruiz" in novela_text, "La lista muestra título y autoría")
    check("EPUB" in novela_text and "PDF" in novela_text, "La lista indica los formatos disponibles")
    check("KB" in novela_text, "La lista muestra el tamaño cuando el feed lo declara")
    check("Formato no admitido" in novela_text, "Un formato no admitido se explica sin ofrecer descarga")
    check(page.locator(".opds-card__cover").count() == 2, "Las portadas enlazadas por el feed se descargan y se ven")
    check(page.locator(".opds-card", has_text="Cuentos ilustrados").get_by_role("button").count() == 0, "El formato no admitido no tiene botón de descarga")
    shot(page, "171-opds-navegador.png")

    # 5. Paginación: «Más resultados» añade la siguiente página del feed.
    page.locator(".opds-more").get_by_role("button", name="Más resultados").scroll_into_view_if_needed()
    page.locator(".opds-more").get_by_role("button", name="Más resultados").click()
    page.wait_for_selector(".opds-card[data-entry-id='urn:faros:libro:el-faro-de-hierro']", timeout=10000)
    titles = [t.strip() for t in page.locator(".opds-card__title").all_inner_texts()]
    check("El faro de hierro" in titles and len(titles) == 4, f"«Más resultados» añade la página siguiente ({len(titles)} entradas)")
    check(page.locator(".opds-more").count() == 0, "Sin enlace «next» ya no se ofrece paginar")
    settle(page)

    # 6. Búsqueda con la plantilla OpenSearch del catálogo.
    page.locator("#opds-search-input").fill("faro")
    page.locator(".opds-search__form").get_by_role("button", name="Buscar").click()
    page.wait_for_selector(".opds-crumbs__item.is-current:has-text('Búsqueda: «faro»')", timeout=10000)
    # Mientras carga el feed de búsqueda se atenúan las tarjetas del feed anterior:
    # se espera a que las tarjetas sean ya las de los resultados.
    page.wait_for_function(
        """() => {
          const t = [...document.querySelectorAll('.opds-card__title')].map((e) => e.textContent.trim());
          return t.length === 2 && t[0] === 'Cuaderno de faros' && t[1] === 'Manual de taller';
        }""",
        timeout=10000,
    )
    wait_covers(page, 2)
    search_titles = [t.strip() for t in page.locator(".opds-card__title").all_inner_texts()]
    check(search_titles == ["Cuaderno de faros", "Manual de taller"], f"La búsqueda devuelve los resultados del catálogo ({search_titles})")
    check("Resultados de la búsqueda" in page.locator(".section-head").first.inner_text(), "La cabecera identifica los resultados de búsqueda")
    shot(page, "172-opds-busqueda.png")

    # 7. Descargar un EPUB e importarlo a la biblioteca.
    epub_card = page.locator(".opds-card", has_text="Cuaderno de faros")
    epub_card.get_by_role("button", name="Descargar EPUB").click()
    page.wait_for_selector(".opds-card:has-text('Cuaderno de faros') .opds-download--done", timeout=25000)
    done_text = page.locator(".opds-card:has-text('Cuaderno de faros') .opds-download--done").inner_text()
    check("Añadido a tu biblioteca: «Cuaderno de faros»" in done_text, "La descarga del EPUB termina e importa el libro")
    check(epub_card.get_by_role("button", name="Leer", exact=True).count() == 1, "Tras importar se ofrece «Leer»")
    check(epub_card.get_by_role("button", name="Ver ficha").count() == 1, "Tras importar se ofrece «Ver ficha»")
    epub_card.scroll_into_view_if_needed()
    shot_view(page, "173-opds-descarga.png")

    # 8. Descargar un PDF.
    pdf_card = page.locator(".opds-card", has_text="Manual de taller")
    pdf_card.get_by_role("button", name="Descargar PDF").click()
    page.wait_for_selector(".opds-card:has-text('Manual de taller') .opds-download--done", timeout=25000)
    pdf_done = page.locator(".opds-card:has-text('Manual de taller') .opds-download--done").inner_text()
    check("Añadido a tu biblioteca: «Manual de taller»" in pdf_done, "La descarga del PDF termina e importa el libro")

    # 9. Leer el EPUB descargado desde el propio catálogo.
    epub_card.get_by_role("button", name="Leer", exact=True).click()
    page.wait_for_selector(".reader .reader-top", timeout=20000)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=25000)
    check("#/read/" in page.url, "«Leer» abre el lector del libro descargado")
    check(page.locator(".reader-top__title").inner_text().strip() == "Cuaderno de faros", "El lector muestra el título del EPUB importado")
    frame = page.frame_locator(".reader__stage iframe")
    frame.locator("body").wait_for(timeout=15000)
    page.wait_for_timeout(400)
    check("La costa amaneció" in frame.locator("body").inner_text(), "El EPUB descargado del catálogo se lee como cualquier otro")

    # 10. Biblioteca: los dos libros descargados están y el PDF se abre en su lector.
    go(page, "#/", ".shelf-section--all .book-card")
    titles = library_titles(page)
    check("Cuaderno de faros" in titles and "Manual de taller" in titles, f"Los libros descargados están en la biblioteca ({len(titles)})")
    open_book_from_library(page, "Manual de taller")
    check(page.locator(".detail__title").inner_text().strip() == "Manual de taller", "La ficha del PDF descargado muestra su título")
    origin_row = page.locator(".detail-list__row", has_text="Origen").inner_text()
    check("Biblioteca de Faros" in origin_row, "La ficha guarda la fuente de origen del libro")
    page.locator(".detail__actions--primary button").first.click()
    page.wait_for_selector(".reader.pdf-reader", timeout=20000)
    check(page.locator(".reader-top__title").inner_text().strip() == "Manual de taller", "El PDF descargado se abre en el lector de PDF")

    # 11. Errores al añadir fuentes: URL que no es OPDS, red caída y 401.
    open_sources(page)
    form = open_add_form(page, "Catálogo OPDS")
    fill_source_form(form, name="Página web", url=f"{OPDS_HOST}/no-opds.html")
    form.get_by_role("button", name="Añadir fuente").click()
    form.locator(".field__error").wait_for(timeout=10000)
    html_error = form.locator(".field__error").inner_text()
    check("página web" in html_error and "catálogo OPDS" in html_error, f"Una URL que no es OPDS se explica con claridad: «{html_error}»")
    check(source_card(page, "Página web").count() == 0, "La URL que no es OPDS no se guarda como fuente")
    form.get_by_role("button", name="Cancelar").click()
    form.wait_for(state="detached", timeout=5000)

    form = open_add_form(page, "Catálogo OPDS")
    fill_source_form(form, name="Catálogo caído", url=f"{DOWN_HOST}/opds")
    form.get_by_role("button", name="Añadir fuente").click()
    form.locator(".field__error").wait_for(timeout=15000)
    down_error = form.locator(".field__error").inner_text()
    check("No se pudo conectar con el catálogo" in down_error, f"Una red caída se explica con claridad: «{down_error}»")
    form.get_by_role("button", name="Cancelar").click()
    form.wait_for(state="detached", timeout=5000)

    form = open_add_form(page, "Catálogo OPDS")
    fill_source_form(form, name="Catálogo privado", url=f"{PRIVATE_HOST}/opds")
    form.get_by_role("button", name="Añadir fuente").click()
    form.locator(".field__error").wait_for(timeout=10000)
    auth_error = form.locator(".field__error").inner_text()
    check(auth_error == "Este catálogo requiere usuario y contraseña.", f"Un 401 pide credenciales: «{auth_error}»")
    fill_source_form(form, username=PRIVATE_USER, password=PRIVATE_PASSWORD)
    form.get_by_role("button", name="Añadir fuente").click()
    form.wait_for(state="detached", timeout=12000)
    settle(page)
    private_card = source_card(page, "Catálogo privado")
    check(private_card.count() == 1, "Con usuario y contraseña el catálogo privado se añade")
    private_text = private_card.inner_text()
    check("Conectada" in private_text, "El catálogo privado figura conectado tras autenticarse")
    private_in_memory = "solo en memoria" in private_text
    check("Usuario y contraseña" in private_text and ("cifrada" in private_text or private_in_memory), f"La tarjeta describe la autenticación: «{private_text.splitlines()[3] if len(private_text.splitlines()) > 3 else private_text}»")
    stored_dump = page.evaluate(
        """async () => {
            const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open('folio');
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            const tx = db.transaction('sources', 'readonly');
            const rows = await new Promise((resolve, reject) => {
                const request = tx.objectStore('sources').getAll();
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            db.close();
            return JSON.stringify(rows);
        }"""
    )
    check(PRIVATE_PASSWORD not in stored_dump, "La contraseña no se guarda en claro en IndexedDB")
    check(source_card(page, "Catálogo privado").get_by_role("button", name="Explorar catálogo").count() == 1, "El catálogo privado se puede explorar")

    # 12. Fuente que deja de responder: estado real «Con error» y recuperación.
    add_source(page, "Catálogo OPDS", "Catálogo inestable", f"{OPDS_HOST}/opds/inestable.xml")
    unstable = source_card(page, "Catálogo inestable")
    check("Conectada" in unstable.inner_text(), "El catálogo inestable empieza conectado")
    state["stable"] = False
    unstable.get_by_role("button", name="Comprobar").click()
    page.wait_for_selector(".source-card--error", timeout=10000)
    settle(page)
    failed_card = source_card(page, "Catálogo inestable")
    failed_text = failed_card.inner_text()
    check("Con error" in failed_text, "Comprobar guarda el estado real «Con error»")
    check("HTTP 404" in failed_text and "No se encontró ningún catálogo" in failed_text, "La tarjeta explica el error real del catálogo")
    failed_card.evaluate("(el) => el.scrollIntoView({ block: 'center' })")
    page.wait_for_timeout(400)
    shot_view(page, "174-opds-error.png")
    state["stable"] = True
    failed_card.get_by_role("button", name="Comprobar").click()
    page.wait_for_function(
        """() => !document.querySelector('.source-card--error')""",
        timeout=10000,
    )
    settle(page)
    check("Conectada" in source_card(page, "Catálogo inestable").inner_text(), "Al volver el catálogo, «Comprobar» lo deja conectado")

    # 13. Editar el nombre de la fuente.
    source_card(page, "Biblioteca de Faros").get_by_role("button", name="Editar").click()
    form = page.get_by_role("dialog", name="Editar fuente")
    form.wait_for(timeout=6000)
    check(form.locator('input[name="url"]').input_value() == f"{OPDS_HOST}/opds/catalogo.xml", "El formulario de edición carga la URL actual")
    form.locator('input[name="name"]').fill("Mi biblioteca de faros")
    form.get_by_role("button", name="Guardar cambios").click()
    form.wait_for(state="detached", timeout=10000)
    settle(page)
    check(source_card(page, "Mi biblioteca de faros").count() == 1, "Editar guarda el nombre nuevo de la fuente")
    check("Conectada" in source_card(page, "Mi biblioteca de faros").inner_text(), "La fuente editada sigue conectada")

    # 14. Eliminar una fuente con confirmación (los libros descargados se conservan).
    delete_source(page, "Catálogo inestable")
    check(source_card(page, "Catálogo inestable").count() == 0, "Eliminar quita la fuente de la lista")
    books_after_delete = page.evaluate(
        """async () => {
            const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open('folio');
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            const tx = db.transaction('books', 'readonly');
            const count = await new Promise((resolve, reject) => {
                const request = tx.objectStore('books').count();
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            db.close();
            return count;
        }"""
    )
    check(books_after_delete == 2, f"Eliminar la fuente no borra los libros descargados (hay {books_after_delete})")

    # 15. Catálogo OPDS 2.0 (JSON).
    add_source(page, "Catálogo OPDS", "Catálogo JSON", f"{OPDS_HOST}/json/catalogo.json")
    json_card = source_card(page, "Catálogo JSON")
    json_text = json_card.inner_text()
    check("Conectada" in json_text and "OPDS 2.0" in json_text, "Un catálogo OPDS 2.0 (JSON) se detecta y se guarda")
    open_browser(page, "Catálogo JSON")
    page.wait_for_selector(".opds-card", timeout=10000)
    wait_covers(page, 1)
    json_page_text = page.locator(".opds-page").inner_text()
    json_titles = [t.strip() for t in page.locator(".opds-card__title").all_inner_texts()]
    check("OPDS 2.0 · JSON" in json_page_text, "El navegador identifica el catálogo como OPDS 2.0 JSON")
    check(json_titles == ["Ensayo", "Cuaderno de faros (JSON)", "Manuales", "Cartas del faro (JSON)"], f"El feed JSON muestra navegación, publicaciones y grupos ({json_titles})")
    check(page.locator(".opds-card", has_text="Cuaderno de faros (JSON)").get_by_role("button", name="Descargar EPUB").count() == 1, "Las publicaciones JSON ofrecen descarga EPUB")
    page.locator("#opds-search-input").fill("faro")
    page.locator(".opds-search__form").get_by_role("button", name="Buscar").click()
    page.wait_for_selector(".opds-crumbs__item.is-current:has-text('Búsqueda: «faro»')", timeout=10000)
    page.wait_for_function(
        """() => {
          const t = [...document.querySelectorAll('.opds-card__title')].map((e) => e.textContent.trim());
          return t.length === 1 && t[0] === 'Cuaderno de faros (JSON)';
        }""",
        timeout=10000,
    )
    json_search = [t.strip() for t in page.locator(".opds-card__title").all_inner_texts()]
    check(json_search == ["Cuaderno de faros (JSON)"], f"La búsqueda templated de OPDS 2.0 devuelve resultados ({json_search})")
    open_sources(page)
    delete_source(page, "Catálogo JSON")

    # 16. Servidor Calibre: se normaliza a /opds y se explora igual.
    form = open_add_form(page, "Servidor Calibre")
    check("Calibre" in form.locator(".dialog__title").inner_text(), "El formulario de Calibre se titula «Añadir servidor Calibre»")
    fill_source_form(form, name="Calibre de casa", url=CALIBRE_HOST)
    form.get_by_role("button", name="Añadir fuente").click()
    form.wait_for(state="detached", timeout=12000)
    settle(page)
    calibre_card = source_card(page, "Calibre de casa")
    calibre_text = calibre_card.inner_text()
    check("Servidor Calibre · OPDS 1.2" in calibre_text.upper().title().replace("Opds", "OPDS"), "La fuente Calibre se muestra como servidor Calibre")
    check(f"{CALIBRE_HOST}/opds" in calibre_text, "Calibre sin ruta se normaliza a /opds")
    open_browser(page, "Calibre de casa")
    page.wait_for_selector(".opds-card", timeout=10000)
    calibre_titles = [t.strip() for t in page.locator(".opds-card__title").all_inner_texts()]
    check(calibre_titles == ["Novela", "Manuales"], "El servidor Calibre se explora con el mismo navegador OPDS")

    # 17. Persistencia tras recargar y estado real de cada fuente.
    open_sources(page)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector(".sources-page", timeout=15000)
    page.wait_for_selector(".source-card", timeout=10000)
    settle(page)
    check(source_card(page, "Mi biblioteca de faros").count() == 1, "La fuente OPDS persiste tras recargar")
    check(source_card(page, "Calibre de casa").count() == 1, "La fuente Calibre persiste tras recargar")
    check(source_card(page, "Catálogo privado").count() == 1, "La fuente con contraseña persiste tras recargar")
    main_text = source_card(page, "Mi biblioteca de faros").inner_text()
    check("Conectada" in main_text and "OPDS 1.2" in main_text, "Tras recargar se mantiene el estado y la versión OPDS")
    check("Catálogo «Biblioteca de Faros»" in main_text, "El título del catálogo no lo sustituyen las secciones ni la búsqueda")
    downloaded = source_card(page, "Mi biblioteca de faros").locator(".source-stats div", has_text="Libros descargados").locator("dd").inner_text()
    check(downloaded.strip() == "2", f"La fuente cuenta los libros descargados ({downloaded.strip()})")
    open_browser(page, "Mi biblioteca de faros")
    page.wait_for_selector(".opds-card", timeout=10000)
    check("Novela" in page.locator(".opds-page").inner_text(), "Tras recargar el catálogo se sigue explorando")

    # 18. Contraseña en memoria: tras recargar se pide volver a escribirla (si la bóveda está bloqueada).
    open_sources(page)
    open_browser(page, "Catálogo privado")
    page.wait_for_selector(".opds-error, .opds-card", timeout=10000)
    if private_in_memory:
        err_text = page.locator(".opds-error").inner_text()
        check("Este catálogo pide usuario y contraseña" in err_text, "Sin la contraseña en memoria el navegador pide credenciales")
        check("no está disponible en esta sesión" in err_text, "El mensaje explica que hay que volver a escribir la contraseña")
        edit_button = page.locator(".opds-error").get_by_role("button", name="Editar usuario y contraseña")
        check(edit_button.count() == 1, "El error ofrece editar usuario y contraseña")
        edit_button.click()
        form = page.get_by_role("dialog", name="Editar fuente")
        form.wait_for(timeout=8000)
        check(form.locator('input[name="url"]').input_value() == f"{PRIVATE_HOST}/opds", "Editar desde el error abre la fuente correcta")
        fill_source_form(form, password=PRIVATE_PASSWORD)
        form.get_by_role("button", name="Guardar cambios").click()
        form.wait_for(state="detached", timeout=12000)
        settle(page)
        check("Conectada" in source_card(page, "Catálogo privado").inner_text(), "Al reescribir la contraseña la fuente vuelve a conectar")
        open_browser(page, "Catálogo privado")
        page.wait_for_selector(".opds-card", timeout=10000)
        check("Novela" in page.locator(".opds-page").inner_text(), "Con la contraseña reescrita el catálogo privado se explora")
    else:
        page.wait_for_selector(".opds-card", timeout=10000)
        check("Novela" in page.locator(".opds-page").inner_text(), "Con la bóveda desbloqueada el catálogo privado se abre tras recargar")

    # 19. Eliminar la fuente principal: los libros siguen en la biblioteca y recuerdan su origen.
    open_sources(page)
    delete_source(page, "Mi biblioteca de faros")
    go(page, "#/", ".shelf-section--all .book-card")
    titles = library_titles(page)
    check("Cuaderno de faros" in titles and "Manual de taller" in titles, "Los libros descargados siguen en la biblioteca tras eliminar la fuente")
    open_book_from_library(page, "Cuaderno de faros")
    origin_row = page.locator(".detail-list__row", has_text="Origen").inner_text()
    check("Biblioteca de Faros" in origin_row, "Sin la fuente, la ficha recuerda el nombre del catálogo de origen")
    check(page.locator(".detail__actions--primary button").first.inner_text().strip() == "Leer", "El libro huérfano se sigue pudiendo leer")

    check(len(errors) == 0, f"Sin errores de consola en escritorio ({len(errors)} detectados)")
    for err in errors[:10]:
        print("     ", err)
    context.close()


# ------------------------------------------------------------------- móvil ---
def mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 ==")
    context = browser.new_context(
        viewport=MOBILE, device_scale_factor=1, is_mobile=True, has_touch=True, locale="es-ES"
    )
    install_routes(context)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    page.goto(BASE_URL, wait_until="networkidle")
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".app-header", timeout=15000)

    open_sources(page)
    add_source(page, "Catálogo OPDS", "Faros móvil", f"{OPDS_HOST}/opds/catalogo.xml")
    overflow = page.evaluate("() => { const el = document.querySelector('.sources-page'); return el ? el.scrollWidth - el.clientWidth : 0; }")
    check(overflow <= 1, f"Fuentes no desborda en móvil ({overflow}px)")
    card = source_card(page, "Faros móvil")
    card.scroll_into_view_if_needed()
    shot_view(page, "176-movil-fuentes-opds.png")

    open_browser(page, "Faros móvil")
    page.wait_for_selector(".opds-card", timeout=10000)
    page.locator(".opds-card", has_text="Novela").get_by_role("button", name="Abrir sección").click()
    page.wait_for_selector(".opds-card[data-entry-id='urn:faros:libro:cuaderno-de-faros']", timeout=10000)
    wait_covers(page, 2)
    page.wait_for_timeout(300)
    overflow = page.evaluate("() => { const el = document.querySelector('.opds-page'); return el ? el.scrollWidth - el.clientWidth : 0; }")
    check(overflow <= 1, f"El navegador OPDS no desborda en móvil ({overflow}px)")
    check(page.locator(".opds-card").count() == 3, "En móvil se ven las tres publicaciones de la sección")
    check(page.locator(".opds-search__form").is_visible(), "El buscador del catálogo se ve en móvil")
    shot_view(page, "177-movil-opds.png")

    check(len(errors) == 0, f"Sin errores de consola en móvil ({len(errors)} detectados)")
    for err in errors[:10]:
        print("     ", err)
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

    print("\n==============================")
    print(f"Comprobaciones superadas: {len(passed)}")
    print(f"Comprobaciones fallidas:  {len(failures)}")
    print(f"Capturas en: {OUT}")
    if failures:
        for item in failures:
            print(f"  - {item}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
