#!/usr/bin/env python3
"""
Prueba E2E de «Biblioteca compartida» (0.11.0).

Recorre la compilación de producción servida bajo /Oraculo/ con Chromium
(Playwright para Python):

  * importa libros de prueba (EPUB con portada, EPUB sin portada, PDF, un cómic
    CBZ no compartible y un EPUB de más de 25 MB);
  * abre «Compartir biblioteca» desde la biblioteca y desde Fuentes, comprueba
    el aviso público literal, los tres pasos, el enlace a la documentación de
    Cloudflare Pages, el filtro, «Seleccionar todos»/«Ninguno», el contador con
    el tamaño estimado, los libros no compartibles y el aviso de >25 MB;
  * genera el ZIP, captura la descarga `pliego-biblioteca-compartida.zip`, lo
    descomprime en una carpeta temporal y revisa su contenido real: index.html,
    LEEME.txt, opds/catalog.xml (navegación), opds/todos-N.xml (paginado),
    opds/autores.xml, opds/autor-*.xml, files/<id>.<ext> intactos y
    covers/<hash>.jpg en JPEG (sin enlace de imagen en los libros sin portada);
  * sirve la carpeta con `context.route` bajo https://mi-biblioteca.example.test
    y abre index.html: título, «Hecho con Pliego», enlace del catálogo y el
    botón «Abrir en Pliego» con su dirección calculada; pulsa ese enlace (con
    el origen de GitHub Pages servido desde la propia compilación) y llega a la
    ruta #/abrir-catalogo con el catálogo detectado;
  * abre el enlace profundo #/abrir-catalogo?url=…&nombre=…: título, versión
    OPDS, número de libros, «Añadir esta biblioteca», fuente guardada en
    Fuentes, exploración con portadas, descarga de un libro y lectura;
  * vuelve a abrir el enlace y ve «Ya tienes esta biblioteca añadida»; recarga
    y comprueba que persiste;
  * errores: URL inválida, sin url, dirección que no es OPDS, red caída y 404,
    con «Reintentar» y «Volver a la biblioteca»;
  * escritorio 1440x900 y móvil 390x844, sin errores de consola.

Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/shared_library.py

Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import os
import re
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import quote, urlparse
import xml.etree.ElementTree as ET
from playwright.sync_api import Browser, BrowserContext, Page, Route, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / "tests" / "fixtures"
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}

SHARED_HOST = "https://mi-biblioteca.example.test"
NOOPDS_HOST = "https://no-es-opds.example.test"
DOWN_HOST = "https://caido.example.test"
APP_ORIGIN = "https://alefthau.github.io"
APP_BASE_PATH = urlparse(BASE_URL).path or "/Oraculo/"
LOCAL_ORIGIN = f"{urlparse(BASE_URL).scheme}://{urlparse(BASE_URL).netloc}"
LIBRARY_NAME = "Biblioteca del faro"
ZIP_NAME = "pliego-biblioteca-compartida.zip"
CLOUDFLARE_DOCS = "https://developers.cloudflare.com/pages/get-started/direct-upload/"
PLIEGO_APP = "https://alefthau.github.io/Oraculo/"
NOTICE_PART_1 = "Todo lo que subas a esta biblioteca queda público:"
NOTICE_PART_2 = "cualquiera con el enlace puede verlo y descargarlo. Comparte solo libros que puedas dar a conocer."

ATOM = "{http://www.w3.org/2005/Atom}"
OPDS = "{http://opds-spec.org/2010/catalog}"
DC = "{http://purl.org/dc/elements/1.1/}"

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".xml": "application/atom+xml; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".epub": "application/epub+zip",
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".json": "application/json",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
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
    """Captura la vista actual sin volver arriba."""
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

    def on_console(msg) -> None:
        if msg.type != "error":
            return
        # Chromium registra así las respuestas HTTP no-2xx (404, red cortada)
        # de los escenarios de error; no son errores de la app.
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


def import_files(page: Page, files: list[Path]) -> None:
    buttons = page.locator(".app-header").get_by_role("button", name="Añadir libros")
    for index in range(buttons.count()):
        candidate = buttons.nth(index)
        if candidate.is_visible():
            candidate.click()
            break
    page.wait_for_selector(".dialog, [role=dialog]", timeout=5000)
    page.wait_for_timeout(250)
    page.locator("[role=dialog] input[type=file]").set_input_files([str(f) for f in files])
    page.wait_for_selector(".import-queue__summary, .import-summary", timeout=60000)
    page.wait_for_timeout(400)
    page.locator("[role=dialog]").get_by_role("button", name="Listo").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=5000)
    settle(page)


def flat(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def overflow_x(page: Page) -> float:
    return page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")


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


def make_oversize_epub(directory: Path) -> Path:
    """Copia un EPUB de prueba y le añade 26 MB de relleno para superar el límite de 25 MB."""
    source = FIX / "el-temor-de-un-hombre-sabio.epub"
    target = directory / "el-temor-de-un-hombre-sabio-26mb.epub"
    with zipfile.ZipFile(source) as origin, zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as copy:
        for item in origin.infolist():
            copy.writestr(item, origin.read(item.filename))
        # ZIP_STORED: el EPUB debe pesar de verdad más de 25 MB.
        info = zipfile.ZipInfo("OEBPS/relleno.bin")
        info.compress_type = zipfile.ZIP_STORED
        copy.writestr(info, b"\0" * (26 * 1024 * 1024))
    return target


# ------------------------------------------------------------ rutas fingidas ---
def serve_site(site_dir: Path):
    """Sirve la carpeta descomprimida del ZIP como lo haría un alojamiento estático."""
    root = site_dir.resolve()

    def handle(route: Route) -> None:
        request = route.request
        if request.method == "OPTIONS":
            route.fulfill(
                status=204,
                headers={
                    "access-control-allow-origin": "*",
                    "access-control-allow-headers": "accept, content-type",
                    "access-control-allow-methods": "GET, OPTIONS",
                },
            )
            return
        parsed = urlparse(request.url)
        rel = parsed.path.lstrip("/") or "index.html"
        if rel.endswith("/"):
            rel += "index.html"
        target = (root / rel).resolve()
        if not str(target).startswith(str(root)) or not target.is_file():
            route.fulfill(
                status=404,
                headers={"access-control-allow-origin": "*", "content-type": "text/plain; charset=utf-8"},
                body="No encontrado",
            )
            return
        ctype = CONTENT_TYPES.get(target.suffix.lower(), "application/octet-stream")
        route.fulfill(
            status=200,
            headers={"access-control-allow-origin": "*", "content-type": ctype},
            body=target.read_bytes(),
        )

    return handle


def install_routes(context: BrowserContext, site_dir: Path) -> None:
    context.route(f"{SHARED_HOST}/**", serve_site(site_dir))
    context.route(
        f"{NOOPDS_HOST}/**",
        lambda route: route.fulfill(
            status=200,
            headers={"access-control-allow-origin": "*", "content-type": "text/html; charset=utf-8"},
            body="<!doctype html><html><body><h1>Esto es una página web, no un catálogo</h1></body></html>",
        ),
    )
    context.route(f"{DOWN_HOST}/**", lambda route: route.abort("failed"))

    def serve_app(route: Route) -> None:
        parsed = urlparse(route.request.url)
        target = f"{LOCAL_ORIGIN}{parsed.path}"
        if parsed.query:
            target += f"?{parsed.query}"
        response = route.fetch(url=target)
        route.fulfill(response=response)

    # El origen real de GitHub Pages se sirve con la propia compilación local:
    # así se comprueba que el enlace de index.html llega de verdad a la app.
    # Playwright evalúa las rutas de la última a la primera: la genérica va antes.
    context.route(f"{APP_ORIGIN}/**", lambda route: route.fulfill(status=404, body="No encontrado"))
    context.route(f"{APP_ORIGIN}{APP_BASE_PATH}**", serve_app)


# --------------------------------------------------------------- zip checks ---
def inspect_zip(zip_path: Path, extract_dir: Path) -> dict:
    with zipfile.ZipFile(zip_path) as archive:
        names = archive.namelist()
        bad = archive.testzip()
        archive.extractall(extract_dir)
    files = sorted(n for n in names if n.startswith("files/") and not n.endswith("/"))
    covers = sorted(n for n in names if n.startswith("covers/") and not n.endswith("/"))
    opds = sorted(n for n in names if n.startswith("opds/") and not n.endswith("/"))
    return {"names": names, "bad": bad, "files": files, "covers": covers, "opds": opds}


def entry_text(entry: ET.Element, tag: str) -> str:
    node = entry.find(tag)
    return (node.text or "").strip() if node is not None else ""


def link_hrefs(entry: ET.Element, rel: str | None = None, type_prefix: str | None = None) -> list[str]:
    hrefs = []
    for link in entry.findall(f"{ATOM}link"):
        if rel is not None and link.get("rel") != rel:
            continue
        if type_prefix is not None and not (link.get("type") or "").startswith(type_prefix):
            continue
        hrefs.append(link.get("href") or "")
    return hrefs


def feed_links(feed: ET.Element, rel: str) -> list[str]:
    return [link.get("href") or "" for link in feed.findall(f"{ATOM}link") if link.get("rel") == rel]


# ------------------------------------------------------------------ deep link ---
def deep_link(catalog_url: str, name: str | None = None) -> str:
    route = f"#/abrir-catalogo?url={quote(catalog_url, safe='')}"
    if name:
        route += f"&nombre={quote(name, safe='')}"
    return route


# --------------------------------------------------------------- escritorio ---
def test_desktop(browser: Browser, tmp: Path) -> None:
    print("\n== Escritorio 1440x900 · Biblioteca compartida ==")
    context = browser.new_context(
        viewport=DESKTOP, device_scale_factor=1, locale="es-ES", accept_downloads=True
    )
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    # 0. Datos limpios y CSP de producción.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    csp = page.locator('meta[http-equiv="Content-Security-Policy"]').get_attribute("content") or ""
    check("connect-src 'self' blob: data: https: http:" in csp, "La CSP de producción permite consultar el catálogo en https")
    check("img-src 'self' data: blob:" in csp, "La CSP permite las portadas del catálogo (data/blob)")

    # 1. Importar libros: con portada, sin portada, PDF, cómic y uno de 26 MB.
    big = make_oversize_epub(tmp)
    import_files(
        page,
        [
            FIX / "cuaderno-de-faros.epub",
            FIX / "el-nombre-del-viento.epub",
            FIX / "la-sombra-del-viento.epub",
            FIX / "manual-de-taller.pdf",
            FIX / "el-faro-de-hierro.cbz",
            big,
        ],
    )
    page.wait_for_function(
        "() => document.querySelectorAll('.shelf-section--all .book-card').length === 6", timeout=20000
    )
    check(page.locator(".shelf-section--all .book-card").count() == 6, "Se importan los seis libros de prueba (incluido el de 26 MB)")

    # 2. Abrir «Compartir biblioteca» desde la cabecera de la biblioteca.
    page.get_by_role("button", name="Compartir biblioteca").first.click()
    page.wait_for_selector(".share-screen .share-list .share-item", timeout=15000)
    settle(page)
    check(page.url.endswith("#/compartir"), "El botón «Compartir biblioteca» abre la ruta #/compartir")
    check(page.locator(".share-step").count() == 3, "La pantalla explica el proceso en tres pasos")
    check(page.locator(".share-item").count() == 6, "La lista muestra los seis libros de la biblioteca")
    notice = page.locator(".share-notice").inner_text()
    notice_flat = re.sub(r"\s+", " ", notice).strip()
    check(
        NOTICE_PART_1 in notice_flat and NOTICE_PART_2 in notice_flat,
        "El aviso público aparece con el texto literal acordado",
    )
    docs = page.locator(".share-docs a")
    check(
        docs.count() == 1 and docs.get_attribute("href") == CLOUDFLARE_DOCS and docs.get_attribute("target") == "_blank",
        "La pantalla enlaza la documentación de Cloudflare Pages en una pestaña nueva",
    )
    shot(page, "210-compartir-biblioteca.png")

    # 3. Libros no compartibles y >25 MB.
    cbz = page.locator(".share-item", has_text="El faro de hierro")
    check(cbz.count() == 1 and cbz.get_attribute("data-shareable") == "false", "El cómic CBZ se lista como no compartible")
    cbz_text = cbz.inner_text()
    check(
        "Formato no admitido: Cómic (CBZ). Solo se comparten EPUB y PDF." in cbz_text,
        "El cómic explica por qué no se puede compartir",
    )
    check(cbz.locator("input[type=checkbox]").is_disabled(), "La casilla del cómic está desactivada")
    big_item = page.locator(".share-item", has_text="El temor de un hombre sabio")
    check("Supera 25 MB" in big_item.inner_text(), "El EPUB de 26 MB se marca con «Supera 25 MB»")
    big_item.scroll_into_view_if_needed()
    page.wait_for_timeout(200)
    shot_view(page, "211-compartir-no-compartibles.png")

    # 4. Filtro, «Seleccionar todos», «Ninguno» y contador con tamaño.
    page.locator("#share-filter").fill("faro")
    page.wait_for_function("() => document.querySelectorAll('.share-item').length === 2", timeout=5000)
    filtered = [t.strip() for t in page.locator(".share-item__title").all_inner_texts()]
    check(sorted(filtered) == ["Cuaderno de faros", "El faro de hierro"], f"El filtro de texto reduce la lista ({filtered})")
    page.locator("#share-filter").fill("")
    page.wait_for_function("() => document.querySelectorAll('.share-item').length === 6", timeout=5000)

    page.get_by_role("button", name="Seleccionar todos").click()
    counter = flat(page.locator(".share-counter").inner_text())
    check(counter.startswith("5 de 5 seleccionados"), f"«Seleccionar todos» marca los cinco libros compartibles ({counter})")
    check("MB" in counter, "El contador muestra el tamaño estimado de lo seleccionado")
    warning = page.locator(".share-warning")
    warning.wait_for(timeout=5000)
    warning_text = warning.inner_text()
    check(
        "1 libro supera los 25 MB y Cloudflare Pages no lo aceptará" in warning_text,
        "Al seleccionar el libro de 26 MB avisa del límite de Cloudflare Pages",
    )
    warning.get_by_role("button", name="Quitarlos de la selección").click()
    page.wait_for_selector(".share-warning", state="detached", timeout=5000)
    counter = flat(page.locator(".share-counter").inner_text())
    check(counter.startswith("4 de 5 seleccionados"), f"«Quitarlos de la selección» deja fuera el libro grande ({counter})")

    page.get_by_role("button", name="Ninguno").click()
    check(flat(page.locator(".share-counter").inner_text()).startswith("0 de 5"), "«Ninguno» vacía la selección")
    check(
        page.get_by_role("button", name="Generar biblioteca compartida").is_disabled(),
        "Sin libros seleccionados no se puede generar",
    )

    # 5. Elegir tres libros, poner nombre y generar.
    for title in ("Cuaderno de faros", "Manual de taller", "El nombre del viento"):
        page.locator(".share-item", has_text=title).locator("input[type=checkbox]").check()
    check(flat(page.locator(".share-counter").inner_text()).startswith("3 de 5 seleccionados"), "Se seleccionan tres libros a mano")
    page.locator("#share-library-name").fill(LIBRARY_NAME)
    page.wait_for_timeout(200)
    shot_view(page, "212-compartir-seleccion.png")

    with page.expect_download(timeout=60000) as download_info:
        page.get_by_role("button", name="Generar biblioteca compartida").click()
    download = download_info.value
    check(download.suggested_filename == ZIP_NAME, f"La descarga se llama {ZIP_NAME} ({download.suggested_filename})")
    zip_path = tmp / ZIP_NAME
    download.save_as(str(zip_path))
    page.wait_for_selector(".share-result", timeout=20000)
    settle(page)
    result_text = page.locator(".share-result").inner_text()
    check("Biblioteca compartida lista" in result_text, "Al terminar se muestra «Biblioteca compartida lista»")
    check("3 libros" in result_text and "ZIP de" in result_text, "El resultado resume libros y tamaño del ZIP")
    check(page.locator(".share-result__file").inner_text().strip() == ZIP_NAME, "El resultado indica el nombre del archivo")
    page.locator(".share-result").scroll_into_view_if_needed()
    page.wait_for_timeout(200)
    shot_view(page, "213-compartir-resultado.png")
    page.get_by_role("button", name="Descargar otra vez").scroll_into_view_if_needed()
    check(page.get_by_role("button", name="Descargar otra vez").count() == 1, "Se ofrece «Descargar otra vez»")

    # 5b. Simular a quien recibe la biblioteca: «Cuaderno de faros» sale de la
    # biblioteca local para descargarlo después desde el catálogo compartido.
    go(page, "#/", ".shelf-section--all .book-card")
    open_book_from_library(page, "Cuaderno de faros")
    page.get_by_role("button", name="Quitar de la biblioteca").click()
    confirm = page.get_by_role("dialog")
    confirm.wait_for(timeout=6000)
    confirm.get_by_role("button", name="Quitar libro").click()
    page.wait_for_function("() => document.querySelectorAll('.shelf-section--all .book-card').length === 5", timeout=15000)
    settle(page)
    check(page.locator(".shelf-section--all .book-card").count() == 5, "«Cuaderno de faros» se quita de la biblioteca local antes de recibirlo del catálogo")

    # 6. Revisar el contenido real del ZIP.
    site_dir = tmp / "site"
    site_dir.mkdir(parents=True, exist_ok=True)
    info = inspect_zip(zip_path, site_dir)
    names = info["names"]
    check(info["bad"] is None, "El ZIP descargado no está dañado (CRC correcto)")
    check("index.html" in names and "LEEME.txt" in names, "El ZIP trae index.html y LEEME.txt en la raíz")
    check("opds/catalog.xml" in names, "El ZIP trae opds/catalog.xml")
    check("opds/todos-1.xml" in names and "opds/autores.xml" in names, "El ZIP trae el feed de todos los libros y el de autores")
    author_feeds = [n for n in names if re.match(r"opds/autor-[a-z0-9-]+-1\.xml$", n)]
    check(len(author_feeds) == 3, f"El ZIP trae un feed por autor ({author_feeds})")
    check(
        len(info["files"]) == 3
        and sum(1 for n in info["files"] if n.endswith(".epub")) == 2
        and sum(1 for n in info["files"] if n.endswith(".pdf")) == 1,
        f"El ZIP guarda los tres archivos originales con su extensión ({info['files']})",
    )
    check(all(re.match(r"files/[A-Za-z0-9_-]+\.[a-z0-9]+$", n) for n in info["files"]), "Los nombres de archivo son seguros (sin puntos ni espacios)")
    originals = [
        (FIX / name).read_bytes()
        for name in ("cuaderno-de-faros.epub", "el-nombre-del-viento.epub", "manual-de-taller.pdf")
    ]
    intact = all((site_dir / n).read_bytes() in originals for n in info["files"])
    check(intact, "Los archivos de files/ son idénticos byte a byte a los originales")

    # Portadas: solo los libros que tienen portada real, en JPEG.
    check(len(info["covers"]) >= 1, f"El ZIP incluye portadas reales ({len(info['covers'])})")
    check(all(re.match(r"covers/[a-f0-9]+\.jpg$", n) for n in info["covers"]), "Las portadas se guardan como covers/<hash>.jpg")
    jpeg_ok = all((site_dir / n).read_bytes()[:3] == b"\xff\xd8\xff" for n in info["covers"])
    check(jpeg_ok, "Las portadas de covers/ son JPEG de verdad (cabecera FFD8FF)")

    # OPDS: navegación raíz.
    catalog_xml = ET.parse(site_dir / "opds" / "catalog.xml").getroot()
    catalog_entries = catalog_xml.findall(f"{ATOM}entry")
    catalog_titles = [entry_text(e, f"{ATOM}title") for e in catalog_entries]
    check(catalog_titles == ["Todos los libros", "Por autor"], f"El catálogo raíz es un feed de navegación ({catalog_titles})")
    check(catalog_xml.find(f"{ATOM}title").text.strip() == LIBRARY_NAME, "El título del catálogo es el nombre elegido")
    check(
        "self" in [l.get("rel") for l in catalog_xml.findall(f"{ATOM}link")]
        and feed_links(catalog_xml, "self") == ["catalog.xml"]
        and feed_links(catalog_xml, "start") == ["todos-1.xml"],
        "catalog.xml declara self=catalog.xml y start=todos-1.xml con enlaces relativos",
    )
    check(
        all(not h.startswith("http") for h in [l.get("href") for l in catalog_xml.findall(f"{ATOM}link")] + [link_hrefs(e, "subsection")[0] for e in catalog_entries]),
        "Todos los enlaces del catálogo raíz son relativos",
    )
    check(
        link_hrefs(catalog_entries[0], "subsection") == ["todos-1.xml"] and link_hrefs(catalog_entries[1], "subsection") == ["autores.xml"],
        "Las entradas de navegación apuntan a todos-1.xml y autores.xml",
    )
    check(catalog_xml.tag == f"{ATOM}feed", "El catálogo es un feed Atom/XML (OPDS 1.2)")

    # OPDS: todos los libros.
    todos_xml = ET.parse(site_dir / "opds" / "todos-1.xml").getroot()
    todos_entries = todos_xml.findall(f"{ATOM}entry")
    todos_titles = sorted(entry_text(e, f"{ATOM}title") for e in todos_entries)
    check(todos_titles == ["Cuaderno de faros", "El nombre del viento", "Manual de taller"], f"todos-1.xml lista los tres libros ({todos_titles})")
    check(feed_links(todos_xml, "self") == ["todos-1.xml"], "todos-1.xml se enlaza a sí mismo como self")
    check(feed_links(todos_xml, "start") == ["catalog.xml"] and feed_links(todos_xml, "up") == ["catalog.xml"], "todos-1.xml declara start y up hacia catalog.xml")
    check(feed_links(todos_xml, "first") == ["todos-1.xml"] and feed_links(todos_xml, "last") == ["todos-1.xml"], "todos-1.xml declara first y last (una sola página de 50)")
    check(feed_links(todos_xml, "next") == [] and feed_links(todos_xml, "previous") == [], "Con tres libros no hay enlaces next ni previous")

    # OPDS: entradas (adquisición, portadas, metadatos).
    acquisition_ok = True
    image_ok = True
    image_count = 0
    for entry in todos_entries:
        title = entry_text(entry, f"{ATOM}title")
        acquisitions = link_hrefs(entry, "http://opds-spec.org/acquisition")
        if len(acquisitions) != 1 or not acquisitions[0].startswith("../files/"):
            acquisition_ok = False
        target = (site_dir / "opds" / acquisitions[0]).resolve()
        if not target.is_file():
            acquisition_ok = False
        images = link_hrefs(entry, "http://opds-spec.org/image")
        thumbs = link_hrefs(entry, "http://opds-spec.org/image/thumbnail")
        if images:
            image_count += 1
            if not images[0].startswith("../covers/") or not thumbs or not thumbs[0].startswith("../covers/"):
                image_ok = False
            elif not (site_dir / "opds" / images[0]).resolve().is_file():
                image_ok = False
        else:
            if thumbs:
                image_ok = False
        if not entry_text(entry, f"{ATOM}updated"):
            acquisition_ok = False
        # El idioma solo se declara cuando el libro lo conoce (el PDF de prueba no lo trae).
        if title == "Cuaderno de faros" and entry_text(entry, f"{DC}language") != "es":
            acquisition_ok = False
        if "type=\"text\"" not in ET.tostring(entry, encoding="unicode"):
            acquisition_ok = False
    check(acquisition_ok, "Cada entrada tiene título, updated RFC 3339 y un enlace de adquisición relativo que existe")
    check(image_ok, "Los enlaces de portada son relativos a ../covers/ y solo aparecen cuando hay portada")
    check(image_count == len(info["covers"]), f"Hay una portada por enlace de imagen y ninguna de más ({image_count} = {len(info['covers'])})")
    check(image_count < len(todos_entries), "Los libros sin portada no llevan enlace de imagen")
    epub_entry = next(e for e in todos_entries if entry_text(e, f"{ATOM}title") == "Cuaderno de faros")
    pdf_entry = next(e for e in todos_entries if entry_text(e, f"{ATOM}title") == "Manual de taller")
    check(
        link_hrefs(epub_entry, "http://opds-spec.org/acquisition", "application/epub+zip") != [],
        "El EPUB se anuncia como application/epub+zip",
    )
    check(
        link_hrefs(pdf_entry, "http://opds-spec.org/acquisition", "application/pdf") != [],
        "El PDF se anuncia como application/pdf",
    )
    check(entry_text(epub_entry, f"{ATOM}summary") != "", "Las entradas conservan la sinopsis cuando el libro la tiene")
    check(entry_text(epub_entry, f"{DC}language") == "es", "La entrada declara el idioma (es)")

    # OPDS: autores.
    autores_xml = ET.parse(site_dir / "opds" / "autores.xml").getroot()
    autor_entries = autores_xml.findall(f"{ATOM}entry")
    autor_titles = sorted(entry_text(e, f"{ATOM}title") for e in autor_entries)
    check(
        autor_titles == ["Elena Prats", "Marta Salgado", "Patrick Rothfuss"],
        f"autores.xml agrupa por autor ({autor_titles})",
    )
    check(all(link_hrefs(e, "subsection")[0].startswith("autor-") for e in autor_entries), "Cada autor enlaza a su feed relativo autor-<slug>-1.xml")
    expected_by_author = {
        "Marta Salgado": ["Cuaderno de faros"],
        "Patrick Rothfuss": ["El nombre del viento"],
        "Elena Prats": ["Manual de taller"],
    }
    autor_ok = True
    for entry in autor_entries:
        href = link_hrefs(entry, "subsection")[0]
        autor_feed = ET.parse(site_dir / "opds" / href).getroot()
        books = sorted(entry_text(e, f"{ATOM}title") for e in autor_feed.findall(f"{ATOM}entry"))
        if books != expected_by_author.get(entry_text(entry, f"{ATOM}title")):
            autor_ok = False
        if feed_links(autor_feed, "up") != ["autores.xml"]:
            autor_ok = False
    check(autor_ok, "Cada feed de autor contiene exactamente sus libros y sube a autores.xml")

    # index.html y LEEME.txt.
    index_html = (site_dir / "index.html").read_text(encoding="utf-8")
    check("<title>Biblioteca del faro · Biblioteca compartida</title>" in index_html, "index.html lleva el nombre en el título")
    check("Hecho con Pliego" in index_html, "index.html incluye «Hecho con Pliego»")
    check(
        "<script src=" not in index_html
        and "<link rel=\"stylesheet\"" not in index_html
        and "@import" not in index_html
        and "fonts.googleapis" not in index_html
        and "url(http" not in index_html,
        "index.html es autocontenido (sin recursos externos)",
    )
    readme = (site_dir / "LEEME.txt").read_text(encoding="utf-8")
    check("Cloudflare Pages" in readme and "Upload assets" in readme, "LEEME.txt explica cómo subir la carpeta a Cloudflare Pages")
    check(CLOUDFLARE_DOCS in readme, "LEEME.txt enlaza la documentación de Cloudflare Pages")
    check("GitHub Pages" in readme, "LEEME.txt menciona la alternativa de GitHub Pages")
    check("Hecho con Pliego." in readme, "LEEME.txt termina con «Hecho con Pliego.»")
    check("index.html" in readme and "opds/catalog.xml" in readme, "LEEME.txt describe el contenido del ZIP")

    # 7. Servir la carpeta como alojamiento estático y abrir index.html.
    install_routes(context, site_dir)
    index_page = context.new_page()
    watch_errors(index_page, errors)
    index_page.goto(f"{SHARED_HOST}/", wait_until="load")
    index_page.wait_for_selector(".hero__title", timeout=10000)
    check(index_page.locator(".hero__title").inner_text().strip() == LIBRARY_NAME, "index.html muestra el nombre de la biblioteca")
    hero_meta = index_page.locator(".hero__meta").inner_text()
    check("3 libros" in hero_meta, f"index.html indica el número de libros ({hero_meta})")
    check(index_page.locator(".book").count() == 3, "index.html lista los tres libros")
    check("Hecho con Pliego" in index_page.locator(".foot").inner_text(), "El pie de index.html dice «Hecho con Pliego»")
    catalog_url = f"{SHARED_HOST}/opds/catalog.xml"
    expected_pliego = f"{PLIEGO_APP}#/abrir-catalogo?url={quote(catalog_url, safe='')}&nombre={quote(LIBRARY_NAME, safe='')}"
    index_page.wait_for_function("() => (document.querySelector('#open-pliego')?.getAttribute('href') || '').includes('abrir-catalogo?url=')", timeout=5000)
    open_href = index_page.locator("#open-pliego").get_attribute("href") or ""
    check(open_href == expected_pliego, f"«Abrir en Pliego» calcula su dirección con el catálogo de este alojamiento ({open_href})")
    check(
        index_page.locator("#catalog-link").get_attribute("href") == catalog_url
        and index_page.locator("#catalog-link").inner_text().strip() == catalog_url,
        "index.html calcula y muestra la dirección absoluta del catálogo desde el alojamiento actual",
    )
    check(index_page.locator("#copy-catalog").count() == 1 and index_page.locator("#copy-pliego").count() == 1, "index.html ofrece copiar el enlace del catálogo y el enlace para Pliego")
    check(index_page.locator(".book__link").first.get_attribute("href").startswith("files/"), "Los botones de descarga de index.html apuntan a files/")
    index_page.wait_for_timeout(300)
    index_path = OUT / "214-biblioteca-index.png"
    index_page.screenshot(path=str(index_path), full_page=False)
    print(f"  captura  {index_path}")

    # 8. Pulsar «Abrir en Pliego» en index.html y llegar a la ruta de la app.
    index_page.locator("#open-pliego").click()
    index_page.wait_for_selector(".open-catalog__card", timeout=20000)
    index_page.get_by_role("button", name="Añadir esta biblioteca").wait_for(timeout=20000)
    check(index_page.locator(".open-catalog__title").inner_text().strip() == LIBRARY_NAME, "La app muestra el título del catálogo abierto desde index.html")
    check(
        index_page.url.startswith(f"{PLIEGO_APP}#/abrir-catalogo?url="),
        f"«Abrir en Pliego» lleva a la ruta #/abrir-catalogo de la app ({index_page.url})",
    )
    badges_text = index_page.locator(".open-catalog__badges").inner_text()
    check("Catálogo OPDS 1.2" in badges_text, "La app reconoce el catálogo publicado como OPDS 1.2")
    check("3 libros" in badges_text, "La app calcula el número de libros del catálogo")
    check(index_page.get_by_role("button", name="Añadir esta biblioteca").count() == 1, "La app ofrece «Añadir esta biblioteca»")
    index_page.close()

    # 9. Abrir el enlace profundo en la app local (mismo catálogo servido por https).
    link = deep_link(catalog_url, LIBRARY_NAME)
    go(page, link, ".open-catalog__card")
    page.get_by_role("button", name="Añadir esta biblioteca").wait_for(timeout=20000)
    settle(page)
    ready_text = page.locator(".open-catalog__card").inner_text()
    check("Catálogo OPDS 1.2" in ready_text and "3 libros" in ready_text, "El enlace profundo muestra el título, la versión OPDS y los libros estimados")
    check(LIBRARY_NAME in ready_text and "mi-biblioteca.example.test" in ready_text, "La tarjeta muestra el nombre, el host y la dirección del catálogo")
    check(catalog_url in ready_text, "La tarjeta enseña la dirección del catálogo")
    shot(page, "215-abrir-catalogo-detectado.png")

    # 10. Añadir la biblioteca y explorarla.
    page.get_by_role("button", name="Añadir esta biblioteca").click()
    page.wait_for_selector(".opds-page", timeout=20000)
    page.wait_for_selector(".opds-card", timeout=15000)
    settle(page)
    nav_titles = [t.strip() for t in page.locator(".opds-card__title").all_inner_texts()]
    check(nav_titles == ["Todos los libros", "Por autor"], f"La fuente añadida abre el catálogo de navegación ({nav_titles})")
    page.locator(".opds-card", has_text="Todos los libros").get_by_role("button", name="Abrir sección").click()
    page.wait_for_function(
        "() => document.querySelectorAll('.opds-card[data-entry-id^=\"urn:pliego:book:\"]').length === 3", timeout=15000
    )
    page.wait_for_function(
        """() => {
            const covers = Array.from(document.querySelectorAll('.opds-card__cover'));
            return covers.length >= 1 && covers.every((img) => img.complete && img.naturalWidth > 0);
        }""",
        timeout=15000,
    )
    opds_titles = sorted(t.strip() for t in page.locator(".opds-card__title").all_inner_texts())
    check(opds_titles == ["Cuaderno de faros", "El nombre del viento", "Manual de taller"], f"El catálogo compartido lista los tres libros ({opds_titles})")
    opds_text = page.locator(".opds-grid").inner_text()
    check("Marta Salgado" in opds_text and "EPUB" in opds_text and "PDF" in opds_text, "Las tarjetas muestran autoría y formatos")
    cover_count = page.locator(".opds-card__cover").count()
    check(cover_count == image_count, f"Se ven las portadas reales del ZIP ({cover_count})")
    check("EPUB" in page.locator(".opds-card", has_text="Cuaderno de faros").inner_text(), "El libro compartido conserva su formato")
    page.wait_for_timeout(250)
    shot(page, "216-biblioteca-explorada.png")

    # 11. Descargar un libro del catálogo compartido y abrirlo en el lector.
    card = page.locator(".opds-card", has_text="Cuaderno de faros")
    card.get_by_role("button", name="Descargar EPUB").click()
    page.wait_for_selector(".opds-card:has-text('Cuaderno de faros') .opds-download--done", timeout=30000)
    done_text = page.locator(".opds-card:has-text('Cuaderno de faros') .opds-download--done").inner_text()
    check("Añadido a tu biblioteca: «Cuaderno de faros»" in done_text, "La descarga desde la biblioteca compartida importa el libro")
    # Un libro que ya está en la biblioteca se reconoce como duplicado.
    other = page.locator(".opds-card", has_text="El nombre del viento")
    other.get_by_role("button", name="Descargar EPUB").click()
    page.wait_for_function(
        """() => {
            const card = Array.from(document.querySelectorAll('.opds-card')).find((el) => el.textContent.includes('El nombre del viento'));
            return card && card.textContent.includes('Ya está en tu biblioteca como');
        }""",
        timeout=30000,
    )
    dup_text = flat(other.locator(".opds-download__text").inner_text())
    check("Ya está en tu biblioteca como «El nombre del viento»." in dup_text, f"Descargar un libro que ya existe avisa del duplicado: «{dup_text}»")
    card.get_by_role("button", name="Leer", exact=True).click()
    page.wait_for_selector(".reader .reader-top", timeout=20000)
    check(page.locator(".reader .reader-top").count() == 1, "El libro descargado se abre en el lector")
    page.wait_for_timeout(500)
    shot_view(page, "217-biblioteca-lector.png")

    # 12. La fuente aparece en Fuentes con su nombre.
    go(page, "#/sources", ".sources-page")
    source_names = [t.strip() for t in page.locator(".source-card--active .source-card__name").all_inner_texts()]
    check(LIBRARY_NAME in source_names, f"La biblioteca compartida queda en Fuentes como fuente OPDS ({source_names})")
    source_text = page.locator(".source-card--active", has_text=LIBRARY_NAME).inner_text()
    check("OPDS" in source_text and "mi-biblioteca.example.test" in source_text, "La tarjeta de Fuentes muestra el protocolo y el host")
    shot(page, "218-biblioteca-fuentes.png")
    check(page.get_by_role("button", name="Compartir biblioteca").count() >= 1, "Fuentes ofrece también «Compartir biblioteca»")

    # 13. El mismo enlace otra vez: ya añadida. Y persiste tras recargar.
    go(page, link, ".open-catalog__card")
    page.wait_for_function(
        "() => { const el = document.querySelector('.open-catalog__card'); return el && el.textContent.includes('Ya tienes esta biblioteca añadida'); }",
        timeout=15000,
    )
    settle(page)
    already_text = page.locator(".open-catalog__card").inner_text()
    check("Ya tienes esta biblioteca añadida" in already_text, "Abrir otra vez el enlace avisa de que la biblioteca ya está añadida")
    check(page.get_by_role("button", name="Ver esta biblioteca").count() == 1, "Se ofrece «Ver esta biblioteca» en lugar de añadirla otra vez")
    shot(page, "219-abrir-catalogo-ya-anadida.png")
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector(".open-catalog__card", timeout=15000)
    page.wait_for_function(
        "() => { const el = document.querySelector('.open-catalog__card'); return el && el.textContent.includes('Ya tienes esta biblioteca añadida'); }",
        timeout=15000,
    )
    check(True, "Tras recargar, el enlace sigue reconociendo la biblioteca ya añadida")
    page.get_by_role("button", name="Ver esta biblioteca").click()
    page.wait_for_selector(".opds-page", timeout=15000)
    check(page.locator(".opds-page").count() == 1, "«Ver esta biblioteca» entra directamente al catálogo")

    # 14. Errores: URL inválida, sin url, dirección que no es OPDS, red caída y 404.
    go(page, "#/abrir-catalogo?url=javascript%3Aalert(1)", ".open-catalog__card[role=alert]")
    invalid_text = page.locator(".open-catalog__card").inner_text()
    check("El enlace no abre ninguna biblioteca" in invalid_text and "Solo se admiten direcciones http:// o https://." in invalid_text, "Un enlace con esquema javascript: se rechaza con un mensaje claro")
    check(page.get_by_role("button", name="Volver a la biblioteca").count() == 1, "El error ofrece «Volver a la biblioteca»")
    page.get_by_role("button", name="Volver a la biblioteca").click()
    page.wait_for_selector(".library, .shelf-section--all, .library-empty", timeout=10000)
    check(page.url.endswith("#/") or page.url.rstrip("/").endswith("/Oraculo"), "«Volver a la biblioteca» lleva a la biblioteca")

    go(page, "#/abrir-catalogo", ".open-catalog__card[role=alert]")
    no_url_text = page.locator(".open-catalog__card").inner_text()
    check(
        "El enlace no trae la dirección de ninguna biblioteca (falta el parámetro «url»)." in no_url_text,
        "Sin parámetro url se explica qué falta",
    )

    go(page, deep_link(f"{NOOPDS_HOST}/catalogo.xml"), ".open-catalog__card[role=alert]")
    noopds_text = page.locator(".open-catalog__card").inner_text()
    check("La dirección no es un catálogo OPDS" in noopds_text, "Una página web que no es OPDS se rechaza como catálogo")
    check(page.get_by_role("button", name="Reintentar").count() == 1, "El error ofrece «Reintentar»")
    shot(page, "220-abrir-catalogo-error.png")

    go(page, deep_link(f"{DOWN_HOST}/opds/catalog.xml"), ".open-catalog__card[role=alert]")
    down_text = page.locator(".open-catalog__card").inner_text()
    check("No se pudo conectar con el catálogo" in down_text, "Una red caída se explica con «No se pudo conectar con el catálogo»")

    go(page, deep_link(f"{SHARED_HOST}/opds/no-existe.xml"), ".open-catalog__card[role=alert]")
    notfound_text = page.locator(".open-catalog__card").inner_text()
    check("No se encontró el catálogo" in notfound_text, "Un 404 se explica con «No se encontró el catálogo»")

    # 15. «Reintentar» recupera cuando el catálogo vuelve: se sirve la ruta buena tras el fallo.
    state = {"fail": True}

    def unstable(route: Route) -> None:
        if state["fail"]:
            route.fulfill(status=404, headers={"access-control-allow-origin": "*", "content-type": "text/plain"}, body="No encontrado")
            return
        # El mismo sitio publicado un momento después bajo /opds/inestable/.
        rel = urlparse(route.request.url).path.replace("/opds/inestable/", "/opds/").lstrip("/")
        target = site_dir / rel
        if not target.is_file():
            route.fulfill(status=404, headers={"access-control-allow-origin": "*", "content-type": "text/plain"}, body="No encontrado")
            return
        route.fulfill(
            status=200,
            headers={"access-control-allow-origin": "*", "content-type": CONTENT_TYPES.get(target.suffix.lower(), "application/octet-stream")},
            body=target.read_bytes(),
        )

    context.route(f"{SHARED_HOST}/opds/inestable/**", unstable)
    go(page, deep_link(f"{SHARED_HOST}/opds/inestable/catalog.xml"), ".open-catalog__card[role=alert]")
    state["fail"] = False
    page.get_by_role("button", name="Reintentar").click()
    page.get_by_role("button", name="Añadir esta biblioteca").wait_for(timeout=20000)
    check(page.locator(".open-catalog__title").inner_text().strip() == LIBRARY_NAME, "«Reintentar» vuelve a comprobar y muestra la biblioteca cuando responde")

    # 16. Sin errores de consola.
    check(not errors, f"Sin errores de consola ni de página en todo el recorrido ({len(errors)})")
    if errors:
        for error in errors[:8]:
            print(f"    · {error}")
    context.close()


# ------------------------------------------------------------------- móvil ---
def test_mobile(browser: Browser, tmp: Path) -> None:
    print("\n== Móvil 390x844 · Biblioteca compartida ==")
    context = browser.new_context(
        viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True, locale="es-ES", accept_downloads=True
    )
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)

    import_files(page, [FIX / "cuaderno-de-faros.epub", FIX / "manual-de-taller.pdf", FIX / "el-faro-de-hierro.cbz"])
    page.wait_for_function("() => document.querySelectorAll('.shelf-section--all .book-card').length === 3", timeout=20000)

    go(page, "#/compartir", ".share-item")
    settle(page)
    check(page.locator(".share-item").count() == 3, "En móvil se listan los tres libros")
    check(overflow_x(page) <= 1, f"La pantalla de compartir no desborda en horizontal ({overflow_x(page)})")
    check(page.locator(".share-notice").is_visible(), "El aviso público se ve en móvil")
    shot(page, "221-movil-compartir.png")

    page.get_by_role("button", name="Seleccionar todos").click()
    page.wait_for_timeout(200)
    check(flat(page.locator(".share-counter").inner_text()).startswith("2 de 2 seleccionados"), "«Seleccionar todos» marca los dos libros compartibles en móvil")
    page.locator("#share-library-name").fill(LIBRARY_NAME)
    page.wait_for_timeout(200)
    check(overflow_x(page) <= 1, f"La barra de acciones no desborda en móvil ({overflow_x(page)})")
    page.get_by_role("button", name="Generar biblioteca compartida").scroll_into_view_if_needed()
    page.wait_for_timeout(200)
    shot_view(page, "222-movil-compartir-seleccion.png")

    with page.expect_download(timeout=60000) as download_info:
        page.get_by_role("button", name="Generar biblioteca compartida").click()
    download = download_info.value
    zip_path = tmp / "movil-" / ZIP_NAME
    zip_path.parent.mkdir(parents=True, exist_ok=True)
    download.save_as(str(zip_path))
    page.wait_for_selector(".share-result", timeout=20000)
    settle(page)
    check("Biblioteca compartida lista" in page.locator(".share-result").inner_text(), "En móvil el ZIP se genera y se descarga")
    page.locator(".share-result").scroll_into_view_if_needed()
    page.wait_for_timeout(200)
    check(overflow_x(page) <= 1, f"La tarjeta de resultado no desborda en móvil ({overflow_x(page)})")
    shot_view(page, "223-movil-compartir-resultado.png")

    site_dir = tmp / "site-movil"
    site_dir.mkdir(parents=True, exist_ok=True)
    info = inspect_zip(zip_path, site_dir)
    check(len(info["files"]) == 2, "El ZIP móvil trae los dos libros seleccionados")

    install_routes(context, site_dir)
    catalog_url = f"{SHARED_HOST}/opds/catalog.xml"
    go(page, deep_link(catalog_url, LIBRARY_NAME), ".open-catalog__card")
    page.get_by_role("button", name="Añadir esta biblioteca").wait_for(timeout=20000)
    settle(page)
    check(overflow_x(page) <= 1, f"«Abrir biblioteca compartida» no desborda en móvil ({overflow_x(page)})")
    check(page.get_by_role("button", name="Añadir esta biblioteca").is_visible(), "En móvil se ve «Añadir esta biblioteca»")
    shot(page, "224-movil-abrir-catalogo.png")

    page.get_by_role("button", name="Añadir esta biblioteca").click()
    page.wait_for_selector(".opds-page", timeout=20000)
    page.wait_for_selector(".opds-card", timeout=15000)
    settle(page)
    check(overflow_x(page) <= 1, f"El catálogo añadido no desborda en móvil ({overflow_x(page)})")
    check("Todos los libros" in page.locator(".opds-page").inner_text(), "En móvil la biblioteca añadida muestra su catálogo")

    check(not errors, f"Sin errores de consola en móvil ({len(errors)})")
    if errors:
        for error in errors[:8]:
            print(f"    · {error}")
    context.close()


def main() -> int:
    print(f"Pliego · E2E de biblioteca compartida · {BASE_URL}")
    for name in (
        "cuaderno-de-faros.epub",
        "el-nombre-del-viento.epub",
        "la-sombra-del-viento.epub",
        "manual-de-taller.pdf",
        "el-faro-de-hierro.cbz",
        "el-temor-de-un-hombre-sabio.epub",
    ):
        if not (FIX / name).exists():
            print(f"Falta el archivo de prueba {name}. Ejecuta python3 tests/fixtures/make_formats.py")
            return 2
    executable = os.environ.get("FOLIO_CHROMIUM") or ("/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None)
    tmp = Path(tempfile.mkdtemp(prefix="pliego-compartida-"))
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=executable, args=["--no-sandbox"])
            try:
                test_desktop(browser, tmp)
                test_mobile(browser, tmp)
            finally:
                browser.close()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"\nResultado: {len(passed)} comprobaciones correctas, {len(failures)} fallos")
    if failures:
        print("Fallos:")
        for failure in failures:
            print(f"  - {failure}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
