#!/usr/bin/env python3
"""
Prueba E2E de la Fase 12: conexión real con Google Drive y Box.

Recorre la compilación de producción servida bajo /Oraculo/ con Chromium
(Playwright para Python) e intercepta con `page.route` las APIs oficiales, sin
red externa ni cuentas reales:
  * Google Identity Services (`accounts.google.com/gsi/client`) con un doble
    que devuelve un token de prueba solo al pulsar «Conectar»;
  * Google Drive API v3 (`www.googleapis.com/drive/v3`) con una unidad
    simulada: subcarpetas, archivos, paginación, descarga y errores 401/500;
  * OAuth de Box (`account.box.com` + `api.box.com`): autorización con `state`
    y PKCE, canje del código, refresco automático del token y revocación;
  * la descarga de Box: la API responde con una redirección a otro origen y el
    archivo lo entrega un servidor TLS local (Chromium no deja interceptar con
    `page.route` la petición que sigue a una redirección), comprobando que el
    token de Box no viaja al dominio de descarga.

Flujos comprobados:
  * Ajustes › Nube sin configurar: bóveda sin crear, tarjetas «No configurada»,
    instrucciones honestas desplegables (gratis, sin tarjeta) y validaciones
    del formulario (contraseña corta, contraseñas distintas);
  * guardar el Client ID de Google cifrado en la bóveda (se crea la bóveda),
    error real si Google cancela el permiso, conexión con GIS y estado
    «Conectada como ana@example.com»;
  * Fuentes: elegir carpeta navegando por subcarpetas, carpeta duplicada,
    explorar con paginación («Más archivos»), formatos no admitidos y
    documentos nativos de Google, importar un EPUB con barra de progreso,
    abrirlo en el lector, error 500 con «Reintentar», duplicado en una
    subcarpeta, «Cambiar carpeta», sesión caducada (401) con «Reconectar»,
    «Comprobar», «Revocar acceso» y «Desconectar»;
  * Box: credenciales cifradas, vuelta del código con `state` manipulado
    (rechazado) y luego correcto, bóveda bloqueada al volver, canje del código
    con PKCE, refresco automático del token, añadir carpeta navegando y
    pegando un enlace, 401 que se reintenta tras renovar, importar un TXT y
    duplicado, «Revocar acceso» y «Desconectar»;
  * bóveda bloqueada tras recargar (tarjetas y Ajustes › Nube), contraseña
    incorrecta y desbloqueo;
  * error de red al cargar el script de Google y reintento correcto;
  * escritorio 1440x900 y móvil 390x844, sin errores de consola.

Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/cloud.py

Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, unquote_plus, urlparse

from playwright.sync_api import Browser, BrowserContext, Page, Route, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
OPDS_FIX = ROOT / "tests" / "fixtures" / "opds"
CLOUD_FIX = ROOT / "tests" / "fixtures" / "cloud"
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)

DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}

GOOGLE_EMAIL = "ana@example.com"
GOOGLE_NAME = "Ana Ruiz"
GOOGLE_TOKEN = "test-google-token"
GOOGLE_CLIENT_ID = "1234567890-prueba.apps.googleusercontent.com"
BOX_LOGIN = "ana.box@example.com"
BOX_NAME = "Ana Box"
BOX_CLIENT_ID = "boxclientidprueba01"
BOX_CLIENT_SECRET = "boxsecretprueba01"
BOX_CODE = "test-box-code"
VAULT_PASSWORD = "boveda-segura-2026"

EPUB_BYTES = (OPDS_FIX / "libros" / "cuaderno-de-faros.epub").read_bytes()
PDF_BYTES = (OPDS_FIX / "libros" / "manual-de-taller.pdf").read_bytes()
TXT_BYTES = (CLOUD_FIX / "notas-de-bitacora.txt").read_bytes()

FOLDER_MIME = "application/vnd.google-apps.folder"
EPUB_MIME = "application/epub+zip"
PDF_MIME = "application/pdf"
TXT_MIME = "text/plain"
DOC_MIME = "application/vnd.google-apps.document"


# ------------------------------------------------------- datos simulados ---
def drive_entry(file_id: str, name: str, mime: str, size: int | None = None, modified: str = "2026-11-02T10:15:00.000Z") -> dict:
    entry = {"id": file_id, "name": name, "mimeType": mime, "modifiedTime": modified}
    if size is not None:
        entry["size"] = str(size)
    return entry


DRIVE_FOLDERS: dict[str, list[dict]] = {
    "root": [
        drive_entry("fldBiblioteca001", "Biblioteca Drive", FOLDER_MIME),
        drive_entry("fldRevistas0002", "Revistas", FOLDER_MIME),
    ],
    "fldBiblioteca001": [
        drive_entry("fldNovela0001", "Novela", FOLDER_MIME),
        drive_entry("gd-epub-1", "Cuaderno de faros.epub", EPUB_MIME, len(EPUB_BYTES)),
        drive_entry("gd-pdf-1", "Manual de taller.pdf", PDF_MIME, len(PDF_BYTES)),
        drive_entry("gd-doc-1", "Apuntes de clase", DOC_MIME),
        drive_entry("gd-zip-1", "Anexos.zip", "application/zip", 48213),
    ],
    "fldNovela0001": [
        drive_entry("gd-epub-faro", "El faro de hierro.epub", EPUB_MIME, len(EPUB_BYTES)),
    ],
    "fldRevistas0002": [
        drive_entry("gd-pdf-revista", "Manual de taller (revista).pdf", PDF_MIME, len(PDF_BYTES)),
    ],
}

# La carpeta «Biblioteca Drive» llega en dos páginas (3 + 2 elementos).
DRIVE_PAGE_SIZE = {"fldBiblioteca001": 3}

DRIVE_FOLDER_NAMES = {
    "fldBiblioteca001": "Biblioteca Drive",
    "fldNovela0001": "Novela",
    "fldRevistas0002": "Revistas",
}

DRIVE_CONTENT = {
    "gd-epub-1": (EPUB_BYTES, EPUB_MIME),
    "gd-epub-faro": (EPUB_BYTES, EPUB_MIME),
    "gd-pdf-1": (PDF_BYTES, PDF_MIME),
    "gd-pdf-revista": (PDF_BYTES, PDF_MIME),
}


def box_folder(folder_id: str, name: str) -> dict:
    return {"id": folder_id, "type": "folder", "name": name}


def box_file(file_id: str, name: str, size: int) -> dict:
    return {"id": file_id, "type": "file", "name": name, "size": size, "modified_at": "2026-11-03T09:30:00-07:00"}


BOX_ITEMS: dict[str, list[dict]] = {
    "0": [box_folder("1001", "Libros Box"), box_folder("1002", "Revistas Box")],
    "1001": [
        box_folder("1101", "Clásicos"),
        box_file("2001", "Cuaderno de faros.epub", len(EPUB_BYTES)),
        box_file("2002", "Manual de taller.pdf", len(PDF_BYTES)),
        box_file("2003", "Portada.jpg", 18240),
    ],
    "1002": [box_file("2201", "Manual de taller (Box).pdf", len(PDF_BYTES))],
    "1101": [
        box_file("2101", "Notas de bitácora.txt", len(TXT_BYTES)),
        box_file("2102", "Copia de bitácora.txt", len(TXT_BYTES)),
    ],
}

# «Libros Box» llega en dos páginas (3 + 1 elementos).
BOX_PAGE_SIZE = {"1001": 3}

BOX_FOLDER_NAMES = {"0": "Todos los archivos", "1001": "Libros Box", "1002": "Revistas Box", "1101": "Clásicos"}

BOX_FILES = {
    "2001": (EPUB_BYTES, EPUB_MIME),
    "2002": (PDF_BYTES, PDF_MIME),
    "2003": (b"\xff\xd8\xff\xe0" + b"0" * 64, "image/jpeg"),
    "2101": (TXT_BYTES, TXT_MIME),
    "2102": (TXT_BYTES, TXT_MIME),
    "2201": (PDF_BYTES, PDF_MIME),
}

GIS_STUB = """
window.google = window.google || {};
window.google.accounts = window.google.accounts || {};
window.google.accounts.oauth2 = {
  initTokenClient: function (config) {
    return {
      requestAccessToken: function () {
        var mode = window.__gisMode || 'ok';
        setTimeout(function () {
          if (mode === 'access_denied' || mode === 'popup_closed' || mode === 'invalid_client') {
            config.callback({ error: mode });
          } else {
            config.callback({
              access_token: window.__gisToken || 'test-google-token',
              expires_in: window.__gisExpiresIn || 3600,
              scope: config.scope,
              token_type: 'Bearer'
            });
          }
        }, 60);
      }
    };
  }
};
"""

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
            document.querySelectorAll('main, .page, .route, .settings-page, .detail, .cloud-page').forEach((el) => { el.scrollTop = 0; });
        }"""
    )


def shot(page: Page, name: str) -> Path:
    scroll_to_top(page)
    page.wait_for_timeout(220)
    path = OUT / name
    page.screenshot(path=str(path), full_page=False)
    print(f"  captura  {path}")
    return path


def shot_view(page: Page, name: str) -> Path:
    page.wait_for_timeout(200)
    path = OUT / name
    page.screenshot(path=str(path), full_page=False)
    print(f"  captura  {path}")
    return path


def go(page: Page, hash_route: str, expect_selector: str, timeout: int = 15000) -> None:
    page.goto(f"{BASE_URL}{hash_route}", wait_until="domcontentloaded")
    page.wait_for_selector(expect_selector, timeout=timeout)
    page.wait_for_timeout(250)


def hash_go(page: Page, hash_route: str, expect_selector: str, timeout: int = 15000) -> None:
    """Navegación interna de la SPA (sin recargar: la bóveda sigue desbloqueada)."""
    page.evaluate("(h) => { window.location.hash = h; }", hash_route)
    page.wait_for_selector(expect_selector, timeout=timeout)
    page.wait_for_timeout(250)


def wait_text(page: Page, selector: str, text: str, timeout: int = 12000) -> None:
    page.wait_for_function(
        """([sel, txt]) => Array.from(document.querySelectorAll(sel)).some((el) => (el.textContent || '').includes(txt))""",
        arg=[selector, text],
        timeout=timeout,
    )


def contains(page: Page, selector: str, text: str) -> bool:
    return bool(
        page.evaluate(
            """([sel, txt]) => Array.from(document.querySelectorAll(sel)).some((el) => (el.textContent || '').includes(txt))""",
            [selector, text],
        )
    )


def text_of(page: Page, selector: str) -> str:
    locator = page.locator(selector)
    if locator.count() == 0:
        return ""
    return locator.first.inner_text().strip()


def toast_text(page: Page) -> str:
    return " | ".join(t.strip() for t in page.locator(".toast").all_inner_texts())


def overflow(page: Page, selector: str) -> int:
    return page.evaluate(
        "(sel) => { const el = document.querySelector(sel); return el ? el.scrollWidth - el.clientWidth : 0; }",
        selector,
    )


def page_overflow(page: Page) -> int:
    """Desbordamiento horizontal real de la página (la barra de secciones de Ajustes es un carrusel a sangre)."""
    return page.evaluate(
        "() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth"
    )


def watch_errors(page: Page, bucket: list[str]) -> None:
    page.on("pageerror", lambda error: bucket.append(f"pageerror: {error}"))

    def on_console(msg):
        if msg.type != "error":
            return
        # Chromium registra así las respuestas HTTP no-2xx (401, 500) de los
        # escenarios de error y los abortos de red provocados a propósito.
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


class SlowServer:
    """Servidor local que entrega un EPUB en dos mitades con pausa, para ver la barra de progreso."""

    def __init__(self, payload: bytes, delay: float = 1.4):
        self.payload = payload
        self.delay = delay
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802
                data = owner.payload
                self.send_response(200)
                self.send_header("Content-Type", "application/epub+zip")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                half = len(data) // 2
                self.wfile.write(data[:half])
                self.wfile.flush()
                time.sleep(owner.delay)
                self.wfile.write(data[half:])
                self.wfile.flush()

            def log_message(self, format, *args):  # noqa: A002
                return

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        # TLS con certificado propio: Playwright solo deja reescribir una URL por
        # otra del mismo protocolo, y la API de Drive/Box es https.
        self._tmp = tempfile.mkdtemp(prefix="pliego-slow-")
        cert = os.path.join(self._tmp, "cert.pem")
        key = os.path.join(self._tmp, "key.pem")
        subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert,
             "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"],
            check=True, capture_output=True,
        )
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(cert, key)
        self.server.socket = tls.wrap_socket(self.server.socket, server_side=True)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def url(self) -> str:
        return f"https://127.0.0.1:{self.port}/lento/cuaderno-de-faros.epub"

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        shutil.rmtree(getattr(self, "_tmp", ""), ignore_errors=True)


class BoxDownloadServer:
    """Dominio de descarga de Box emulado en un servidor TLS local (otro origen).

    Chromium no pasa por `page.route` la petición que sigue a una redirección
    HTTP, así que la redirección de `/files/<id>/content` apunta aquí. Al ser
    otro origen, el navegador quita la cabecera Authorization y la prueba puede
    comprobar que el token no viaja al dominio de descarga.
    """

    def __init__(self, fake: FakeCloud):
        class Handler(BaseHTTPRequestHandler):
            def do_OPTIONS(self):  # noqa: N802
                self.send_response(204)
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Allow-Headers", "authorization, content-type, accept")
                self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
                self.send_header("Content-Length", "0")
                self.end_headers()

            def do_GET(self):  # noqa: N802
                fake.box_download_auth.append(self.headers.get("Authorization"))
                match = re.match(r"^/files/(\d+)/download$", urlparse(self.path).path)
                file_id = match.group(1) if match else ""
                if file_id not in BOX_FILES:
                    body = b"No encontrado"
                    self.send_response(404)
                    self.send_header("Content-Type", "text/plain; charset=utf-8")
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                data, mime = BOX_FILES[file_id]
                self.send_response(200)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, format, *args):  # noqa: A002
                return

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self._tmp = tempfile.mkdtemp(prefix="pliego-box-dl-")
        cert = os.path.join(self._tmp, "cert.pem")
        key = os.path.join(self._tmp, "key.pem")
        subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert,
             "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"],
            check=True, capture_output=True,
        )
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(cert, key)
        self.server.socket = tls.wrap_socket(self.server.socket, server_side=True)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def base(self) -> str:
        return f"https://127.0.0.1:{self.port}"

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        shutil.rmtree(getattr(self, "_tmp", ""), ignore_errors=True)


class FakeCloud:
    """Estado de las APIs simuladas (permite provocar errores reales a voluntad)."""

    def __init__(self) -> None:
        self.drive_unauthorized = False
        self.drive_fail_downloads: dict[str, int] = {}
        self.slow_download_id: str | None = None
        self.slow_url: str | None = None
        self.gis_fail_load = False
        self.gis_loads = 0
        self.box_tamper_state = False
        self.box_refresh_calls = 0
        self.box_unauthorized_once = False
        self.box_expires_in = 1
        self.box_authorize: list[dict] = []
        self.box_token_requests: list[dict] = []
        self.box_revoked: list[str] = []
        self.box_download_auth: list[str | None] = []
        self.box_download_base: str | None = None
        self.google_revoked: list[str] = []
        self.drive_requests: list[str] = []
        self.box_requests: list[str] = []
        self.box_tokens_issued = 0


# ------------------------------------------------------------ rutas fingidas ---
def _cors(content_type: str, extra: dict | None = None) -> dict:
    headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "authorization, content-type, accept",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "content-type": content_type,
    }
    if extra:
        headers.update(extra)
    return headers


def _preflight(route: Route) -> None:
    route.fulfill(
        status=204,
        headers={
            "access-control-allow-origin": "*",
            "access-control-allow-headers": "authorization, content-type, accept",
            "access-control-allow-methods": "GET, POST, OPTIONS",
            "access-control-max-age": "600",
        },
        body="",
    )


def _json(route: Route, payload: dict, status: int = 200) -> None:
    route.fulfill(status=status, headers=_cors("application/json; charset=utf-8"), body=json.dumps(payload))


def handle_google_accounts(route: Route, fake: FakeCloud) -> None:
    request = route.request
    if request.method == "OPTIONS":
        _preflight(route)
        return
    parsed = urlparse(request.url)
    if parsed.path == "/gsi/client":
        fake.gis_loads += 1
        if fake.gis_fail_load:
            route.abort("failed")
            return
        route.fulfill(
            status=200,
            headers={"content-type": "application/javascript; charset=utf-8", "cache-control": "no-store"},
            body=GIS_STUB,
        )
        return
    route.fulfill(status=404, headers=_cors("text/plain; charset=utf-8"), body="No encontrado")


def handle_google_oauth(route: Route, fake: FakeCloud) -> None:
    request = route.request
    if request.method == "OPTIONS":
        _preflight(route)
        return
    parsed = urlparse(request.url)
    if parsed.path == "/revoke":
        form = parse_qs(request.post_data or "")
        fake.google_revoked.append((form.get("token") or [""])[0])
        route.fulfill(status=200, headers=_cors("application/json; charset=utf-8"), body="{}")
        return
    route.fulfill(status=404, headers=_cors("text/plain; charset=utf-8"), body="No encontrado")


def _drive_401(route: Route) -> None:
    _json(route, {"error": {"code": 401, "message": "Invalid Credentials", "errors": [{"reason": "authError"}]}}, 401)


def handle_drive(route: Route, fake: FakeCloud) -> None:
    request = route.request
    if request.method == "OPTIONS":
        _preflight(route)
        return
    parsed = urlparse(request.url)
    path = parsed.path
    query = parse_qs(parsed.query)
    fake.drive_requests.append(f"{request.method} {path}?{parsed.query}")
    if fake.drive_unauthorized or request.headers.get("authorization") != f"Bearer {GOOGLE_TOKEN}":
        _drive_401(route)
        return
    if path == "/drive/v3/about":
        _json(route, {"user": {"displayName": GOOGLE_NAME, "emailAddress": GOOGLE_EMAIL}})
        return
    if path == "/drive/v3/files":
        q = (query.get("q") or [""])[0]
        match = re.search(r"'((?:[^'\\]|\\.)+)' in parents", q)
        folder = match.group(1).replace("\\'", "'") if match else ""
        if folder not in DRIVE_FOLDERS:
            _json(route, {"error": {"code": 404, "message": "File not found", "errors": [{"reason": "notFound"}]}}, 404)
            return
        items = DRIVE_FOLDERS[folder]
        size = DRIVE_PAGE_SIZE.get(folder, 100)
        token = (query.get("pageToken") or [None])[0]
        start = 0
        if token:
            page_match = re.match(r"^page-(\d+)$", token)
            start = int(page_match.group(1)) * size if page_match else 0
        payload: dict = {"files": items[start : start + size]}
        if start + size < len(items):
            payload["nextPageToken"] = f"page-{(start // size) + 1}"
        _json(route, payload)
        return
    match = re.match(r"^/drive/v3/files/([^/]+)$", path)
    if match:
        file_id = unquote(match.group(1))
        if (query.get("alt") or [""])[0] == "media":
            if fake.drive_fail_downloads.get(file_id, 0) > 0:
                fake.drive_fail_downloads[file_id] -= 1
                _json(route, {"error": {"code": 500, "message": "Backend Error", "errors": [{"reason": "backendError"}]}}, 500)
                return
            if fake.slow_download_id == file_id and fake.slow_url:
                print("     [stub] descarga lenta ->", fake.slow_url, flush=True)
                try:
                    route.continue_(url=fake.slow_url)
                except Exception as exc:  # noqa: BLE001
                    print("     [stub] continue_ falló:", repr(exc), flush=True)
                    raise
                return
            if file_id not in DRIVE_CONTENT:
                _json(route, {"error": {"code": 404, "message": "File not found", "errors": [{"reason": "notFound"}]}}, 404)
                return
            data, mime = DRIVE_CONTENT[file_id]
            route.fulfill(status=200, headers=_cors(mime, {"content-length": str(len(data))}), body=data)
            return
        if file_id in DRIVE_FOLDER_NAMES:
            _json(route, {"id": file_id, "name": DRIVE_FOLDER_NAMES[file_id], "mimeType": FOLDER_MIME})
            return
        _json(route, {"error": {"code": 404, "message": "File not found", "errors": [{"reason": "notFound"}]}}, 404)
        return
    route.fulfill(status=404, headers=_cors("text/plain; charset=utf-8"), body="No encontrado")


def handle_box_account(route: Route, fake: FakeCloud) -> None:
    request = route.request
    if request.method == "OPTIONS":
        _preflight(route)
        return
    parsed = urlparse(request.url)
    if parsed.path.startswith("/api/oauth2/authorize"):
        params = {k: v[0] for k, v in parse_qs(parsed.query).items()}
        fake.box_authorize.append(params)
        state = params.get("state", "")
        if fake.box_tamper_state:
            state = state + "-manipulado"
        redirect_uri = params.get("redirect_uri", BASE_URL)
        location = f"{redirect_uri}?code={BOX_CODE}&state={quote(state)}"
        route.fulfill(status=302, headers={"location": location, "cache-control": "no-store"}, body="")
        return
    route.fulfill(status=404, headers=_cors("text/plain; charset=utf-8"), body="No encontrado")


def _box_unauthorized(route: Route, message: str = "Token no válido") -> None:
    _json(route, {"type": "error", "status": 401, "code": "unauthorized", "message": message}, 401)


def handle_box_api(route: Route, fake: FakeCloud) -> None:
    request = route.request
    if request.method == "OPTIONS":
        _preflight(route)
        return
    parsed = urlparse(request.url)
    path = parsed.path
    query = parse_qs(parsed.query)
    fake.box_requests.append(f"{request.method} {path}?{parsed.query}")
    if path == "/oauth2/token" and request.method == "POST":
        form = {k: v[0] for k, v in parse_qs(request.post_data or "").items()}
        fake.box_token_requests.append(form)
        if form.get("grant_type") == "authorization_code":
            if (
                form.get("code") != BOX_CODE
                or not form.get("code_verifier")
                or form.get("client_id") != BOX_CLIENT_ID
                or form.get("client_secret") != BOX_CLIENT_SECRET
            ):
                _json(route, {"error": "invalid_grant", "error_description": "Código o verificador PKCE no válidos"}, 400)
                return
            fake.box_tokens_issued += 1
            _json(
                route,
                {
                    "access_token": f"test-box-token-{fake.box_tokens_issued}",
                    "refresh_token": f"test-box-refresh-{fake.box_tokens_issued}",
                    "expires_in": fake.box_expires_in,
                    "token_type": "bearer",
                },
            )
            return
        if form.get("grant_type") == "refresh_token":
            if (
                not form.get("refresh_token")
                or form.get("client_id") != BOX_CLIENT_ID
                or form.get("client_secret") != BOX_CLIENT_SECRET
            ):
                _json(route, {"error": "invalid_grant", "error_description": "Token de refresco no válido"}, 400)
                return
            fake.box_refresh_calls += 1
            fake.box_tokens_issued += 1
            _json(
                route,
                {
                    "access_token": f"test-box-token-{fake.box_tokens_issued}",
                    "refresh_token": f"test-box-refresh-{fake.box_tokens_issued}",
                    "expires_in": 3600,
                    "token_type": "bearer",
                },
            )
            return
        _json(route, {"error": "unsupported_grant_type", "error_description": "Tipo de concesión no admitido"}, 400)
        return
    if path == "/oauth2/revoke" and request.method == "POST":
        form = {k: v[0] for k, v in parse_qs(request.post_data or "").items()}
        fake.box_revoked.append(form.get("token", ""))
        route.fulfill(status=200, headers=_cors("application/json; charset=utf-8"), body="{}")
        return
    auth = request.headers.get("authorization", "")
    if not auth.startswith("Bearer test-box-token"):
        _box_unauthorized(route)
        return
    if path == "/2.0/users/me":
        _json(route, {"name": BOX_NAME, "login": BOX_LOGIN})
        return
    match = re.match(r"^/2\.0/folders/(\d+)/items$", path)
    if match:
        folder_id = match.group(1)
        if fake.box_unauthorized_once:
            fake.box_unauthorized_once = False
            _box_unauthorized(route, "Token caducado")
            return
        items = BOX_ITEMS.get(folder_id, [])
        try:
            offset = int((query.get("offset") or ["0"])[0] or "0")
        except ValueError:
            offset = 0
        limit = BOX_PAGE_SIZE.get(folder_id, 100)
        _json(
            route,
            {"entries": items[offset : offset + limit], "limit": limit, "offset": offset, "total_count": len(items)},
        )
        return
    match = re.match(r"^/2\.0/folders/(\d+)$", path)
    if match:
        folder_id = match.group(1)
        if folder_id not in BOX_FOLDER_NAMES:
            _json(route, {"type": "error", "status": 404, "code": "not_found", "message": "No encontrado"}, 404)
            return
        _json(route, {"id": folder_id, "type": "folder", "name": BOX_FOLDER_NAMES[folder_id]})
        return
    match = re.match(r"^/2\.0/files/(\d+)/content$", path)
    if match:
        file_id = match.group(1)
        if file_id not in BOX_FILES:
            _json(route, {"type": "error", "status": 404, "code": "not_found", "message": "No encontrado"}, 404)
            return
        if not fake.box_download_base:
            _json(route, {"type": "error", "status": 503, "code": "unavailable", "message": "Sin dominio de descarga"}, 503)
            return
        route.fulfill(
            status=302,
            headers=_cors("text/plain; charset=utf-8", {
                "location": f"{fake.box_download_base}/files/{file_id}/download",
                "cache-control": "no-store",
            }),
            body="",
        )
        return
    route.fulfill(status=404, headers=_cors("text/plain; charset=utf-8"), body="No encontrado")


def install_routes(context: BrowserContext, fake: FakeCloud) -> None:
    context.route("https://accounts.google.com/**", lambda route: handle_google_accounts(route, fake))
    context.route("https://oauth2.googleapis.com/**", lambda route: handle_google_oauth(route, fake))
    context.route("https://www.googleapis.com/**", lambda route: handle_drive(route, fake))
    context.route("https://account.box.com/**", lambda route: handle_box_account(route, fake))
    context.route("https://api.box.com/**", lambda route: handle_box_api(route, fake))


# --------------------------------------------------------------- acciones UI ---
def cloud_card(page: Page, provider: str):
    """Tarjeta de configuración en Ajustes › Nube."""
    return page.locator(f'.cloud-card[data-cloud-provider="{provider}"]')


def source_card(page: Page, provider: str):
    """Tarjeta de cuenta en la nube en Fuentes."""
    return page.locator(f'.source-card--cloud[data-cloud-provider="{provider}"]')


def open_cloud_settings_from_sources(page: Page, provider: str) -> None:
    source_card(page, provider).get_by_role("button", name="Configurar en Ajustes › Nube").click()
    page.wait_for_selector('.cloud-vault[data-vault-ui="none"]', timeout=12000)
    page.wait_for_timeout(200)


def save_google_client_id(page: Page, password: str = VAULT_PASSWORD) -> None:
    card = cloud_card(page, "googleDrive")
    card.locator("#cloud-googleDrive-client-id").fill(GOOGLE_CLIENT_ID)
    card.locator("#cloud-googleDrive-vault-password").fill(password)
    card.locator("#cloud-googleDrive-vault-confirm").fill(password)
    card.locator('button[type="submit"]').click()
    page.wait_for_selector('.cloud-vault[data-vault-ui="unlocked"]', timeout=30000)


def connect_google(page: Page, card) -> None:
    card.get_by_role("button", name="Conectar", exact=True).click()


def wait_google_connected(page: Page, card, timeout: int = 15000) -> None:
    card.locator(f'.status-pill, .badge').first.wait_for(timeout=timeout)
    wait_text(page, f'{card_selector(card)} .status-pill', f"Conectada como {GOOGLE_EMAIL}", timeout=timeout)


def card_selector(card) -> str:
    return card.evaluate("(el) => { const p = el.getAttribute('data-cloud-provider'); return el.classList.contains('cloud-card') ? '.cloud-card[data-cloud-provider=\"' + p + '\"]' : '.source-card--cloud[data-cloud-provider=\"' + p + '\"]'; }")


def folder_row(page: Page, provider: str, name: str):
    return source_card(page, provider).locator(".cloud-folder", has_text=name)


def open_folder_dialog(page: Page, provider: str, card) -> object:
    card.get_by_role("button", name="Añadir carpeta", exact=True).click()
    dialog = page.get_by_role("dialog", name=f"Añadir carpeta de {'Google Drive' if provider == 'googleDrive' else 'Box'}")
    dialog.wait_for(timeout=10000)
    dialog.locator(".cloud-picker").wait_for(timeout=10000)
    page.wait_for_timeout(200)
    return dialog


def explore_folder(page: Page, provider: str, name: str) -> None:
    folder_row(page, provider, name).get_by_role("button", name="Explorar carpeta").click()
    page.wait_for_selector(f'.cloud-page[data-cloud-browser="{provider}"]', timeout=12000)


def file_row(page: Page, file_id: str):
    return page.locator(f'.cloud-file[data-file-id="{file_id}"]')


def import_file(page: Page, file_id: str) -> None:
    file_row(page, file_id).get_by_role("button", name="Añadir a la biblioteca").click()


# --------------------------------------------------------------- escritorio ---
def desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 ==")
    # Sin service worker en este contexto: la descarga lenta se sirve desde un
    # servidor local con certificado propio y el SW no hereda ignore_https_errors.
    context = browser.new_context(
        viewport=DESKTOP, device_scale_factor=1, locale="es-ES", ignore_https_errors=True, service_workers="block"
    )
    context.add_init_script(
        """(() => {
            window.__opened = [];
            window.open = function (url) { try { window.__opened.push(String(url)); } catch (e) {} return null; };
        })();"""
    )
    fake = FakeCloud()
    slow = SlowServer(EPUB_BYTES)
    fake.slow_url = slow.url
    box_dl = BoxDownloadServer(fake)
    fake.box_download_base = box_dl.base
    install_routes(context, fake)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    page.goto(BASE_URL, wait_until="networkidle")
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".app-header", timeout=15000)

    try:
        # 1. Fuentes sin credenciales: Drive y Box piden configurarse sin simular conexión.
        go(page, "#/sources", ".sources-page")
        wait_text(page, '.source-card--cloud[data-cloud-provider="googleDrive"] .source-card__head .status-pill', "No configurada")
        check(source_card(page, "googleDrive").locator(".source-card__head .status-pill").inner_text().strip() == "No configurada", "Sin credenciales, Google Drive figura como «No configurada»")
        check(source_card(page, "box").locator(".source-card__head .status-pill").inner_text().strip() == "No configurada", "Sin credenciales, Box figura como «No configurada»")
        google_source_text = source_card(page, "googleDrive").inner_text()
        check("Configura tu cuenta en Ajustes › Nube" in google_source_text and "Client ID" in google_source_text, "La tarjeta explica que hay que guardar el Client ID en Ajustes › Nube")
        check(source_card(page, "googleDrive").locator(".cloud-folder-list").count() == 0, "Sin conectar no hay carpetas inventadas en Google Drive")
        check("Conectar" not in google_source_text, "Sin credenciales no se ofrece «Conectar» (no se puede simular la conexión)")

        # 2. El botón de la tarjeta lleva a Ajustes › Nube (bóveda sin crear).
        open_cloud_settings_from_sources(page, "googleDrive")
        check(page.locator(".settings-nav__link", has_text="Nube").count() == 1, "Ajustes tiene la sección «Nube» en la navegación")
        check(contains(page, ".cloud-vault", "Bóveda sin crear"), "Con la bóveda sin crear se explica que se crea al guardar las primeras credenciales")
        check(page.locator(".cloud-card").count() == 2, "Ajustes › Nube muestra las dos cuentas: Google Drive y Box")
        check(cloud_card(page, "googleDrive").get_attribute("data-cloud-state") == "unconfigured", "Google Drive empieza «No configurada»")
        check(cloud_card(page, "box").get_attribute("data-cloud-state") == "unconfigured", "Box empieza «No configurada»")
        check(contains(page, '.cloud-card[data-cloud-provider="googleDrive"]', "Configura tu cuenta en Ajustes › Nube: guarda tu Client ID de Google"), "Google indica exactamente qué guardar")
        check(contains(page, '.cloud-card[data-cloud-provider="box"]', "guarda tu Client ID y tu Client Secret de Box"), "Box indica exactamente qué guardar")
        check(cloud_card(page, "googleDrive").locator("#cloud-googleDrive-client-id").is_visible(), "El formulario de Google pide el Client ID")
        check(cloud_card(page, "googleDrive").locator("#cloud-googleDrive-client-secret").count() == 0, "Google no pide Client Secret (el flujo web no lo necesita)")
        check(cloud_card(page, "googleDrive").locator("#cloud-googleDrive-vault-password").is_visible(), "Al crear la bóveda se pide una contraseña")
        check(cloud_card(page, "box").locator("#cloud-box-client-secret").is_visible(), "El formulario de Box pide Client ID y Client Secret")
        check(cloud_card(page, "box").locator("#cloud-box-vault-password").is_visible(), "Box también pide crear la contraseña de la bóveda")
        check(cloud_card(page, "googleDrive").locator('button[type="submit"]').is_disabled(), "«Guardar cifrado» está desactivado sin Client ID")
        shot(page, "250-ajustes-nube-sin-configurar.png")

        # 3. Instrucciones honestas desplegables (gratis, sin tarjeta).
        google_steps = page.locator('details.cloud-steps[data-cloud-steps="googleDrive"]')
        box_steps = page.locator('details.cloud-steps[data-cloud-steps="box"]')
        check(google_steps.count() == 1 and box_steps.count() == 1, "Cada cuenta tiene sus instrucciones desplegables")
        check(not google_steps.evaluate("(el) => el.open"), "Las instrucciones de Google empiezan plegadas")
        google_summary = google_steps.locator("summary").inner_text()
        check("gratis, sin tarjeta" in google_summary and "Client ID de Google" in google_summary, f"El resumen de Google dice qué se necesita y que es gratis: «{google_summary}»")
        google_steps.locator("summary").click()
        page.wait_for_timeout(200)
        google_steps_text = google_steps.inner_text()
        check("console.cloud.google.com" in google_steps_text, "Las instrucciones de Google llevan a la consola de Google Cloud")
        check("Google Drive API" in google_steps_text, "Explican que hay que activar Google Drive API")
        check("Usuarios de prueba" in google_steps_text and "Pruebas" in google_steps_text, "Avisan de que en modo Pruebas solo entran los correos añadidos")
        check("https://alefthau.github.io" in google_steps_text, "Indican el origen autorizado de JavaScript que hay que registrar")
        check("https://alefthau.github.io/Oraculo/oauth-callback.html" in google_steps_text, "Indican la URI de redireccionamiento de la app de Windows")
        check("drive.readonly" in google_steps_text and "No crea," in google_steps_text, "Aclaran que el permiso es de solo lectura")
        check("dura una hora" in google_steps_text and "Reconectar" in google_steps_text, "Avisan de que el acceso de Google caduca y habrá que reconectar")
        shot(page, "251-nube-instrucciones-google.png")
        box_steps.locator("summary").click()
        page.wait_for_timeout(200)
        box_steps_text = box_steps.inner_text()
        check("app.box.com/developers/console" in box_steps_text and "Custom App" in box_steps_text, "Las instrucciones de Box llevan a la consola de desarrolladores")
        check("User Authentication (OAuth 2.0)" in box_steps_text, "Explican qué tipo de Custom App crear")
        check("Read all files and folders stored in Box" in box_steps_text, "Explican qué permiso de solo lectura marcar en Box")
        check("PKCE" in box_steps_text, "Aclaran que Box usa OAuth 2.0 con PKCE")
        google_steps.locator("summary").click()
        box_steps.locator("summary").click()
        page.wait_for_timeout(150)

        # 4. Validaciones del formulario antes de crear la bóveda.
        gcard = cloud_card(page, "googleDrive")
        gcard.locator("#cloud-googleDrive-client-id").fill(GOOGLE_CLIENT_ID)
        gcard.locator("#cloud-googleDrive-vault-password").fill("corta")
        gcard.locator("#cloud-googleDrive-vault-confirm").fill("corta")
        gcard.locator('button[type="submit"]').click()
        wait_text(page, '.cloud-card[data-cloud-provider="googleDrive"] .cloud-notice--danger', "al menos 8 caracteres")
        check(contains(page, '.cloud-card[data-cloud-provider="googleDrive"]', "La contraseña de la bóveda debe tener al menos 8 caracteres."), "Una contraseña corta se rechaza con un mensaje claro")
        gcard.locator("#cloud-googleDrive-vault-password").fill(VAULT_PASSWORD)
        gcard.locator("#cloud-googleDrive-vault-confirm").fill("otra-cosa-distinta")
        gcard.locator('button[type="submit"]').click()
        wait_text(page, '.cloud-card[data-cloud-provider="googleDrive"] .cloud-notice--danger', "no coinciden")
        check(contains(page, '.cloud-card[data-cloud-provider="googleDrive"]', "Las dos contraseñas de la bóveda no coinciden."), "Si las contraseñas no coinciden no se crea la bóveda")
        check(page.locator('.cloud-vault[data-vault-ui="none"]').count() == 1, "Tras los errores la bóveda sigue sin crear")

        # 5. Guardar el Client ID cifrado: se crea la bóveda y queda desbloqueada.
        gcard.locator("#cloud-googleDrive-vault-confirm").fill(VAULT_PASSWORD)
        gcard.locator('button[type="submit"]').click()
        page.wait_for_selector('.cloud-vault[data-vault-ui="unlocked"]', timeout=30000)
        page.wait_for_timeout(300)
        wait_text(page, '.cloud-card[data-cloud-provider="googleDrive"]', "Credenciales guardadas · cifradas")
        check(cloud_card(page, "googleDrive").get_attribute("data-cloud-state") == "configured", "Tras guardar el Client ID, Google Drive queda configurada")
        check(contains(page, '.cloud-card[data-cloud-provider="googleDrive"]', "Credenciales de Google Drive guardadas cifradas y bóveda creada."), "Se confirma que las credenciales se guardaron cifradas y la bóveda se creó")
        check(GOOGLE_CLIENT_ID not in page.content(), "El Client ID no se muestra en claro en ninguna parte de la página")
        check(cloud_card(page, "googleDrive").get_by_role("button", name="Conectar", exact=True).is_visible(), "Con la cuenta configurada aparece «Conectar»")
        check(cloud_card(page, "googleDrive").locator("#cloud-googleDrive-client-id").count() == 0, "Tras guardar, el formulario se oculta")
        shot(page, "252-nube-google-guardada.png")

        # 6. Google cancela el permiso: error real, sin simular conexión.
        page.evaluate("window.__gisMode = 'access_denied'")
        connect_google(page, cloud_card(page, "googleDrive"))
        wait_text(page, '[data-cloud-action-error="googleDrive"]', "Se cerró la ventana de inicio de sesión de Google sin dar permiso.")
        check(fake.gis_loads >= 1, "El script oficial de Google Identity Services se pide al pulsar «Conectar»")
        check(contains(page, '[data-cloud-action-error="googleDrive"]', "Se cerró la ventana de inicio de sesión de Google sin dar permiso."), "El error de permiso denegado se muestra con su mensaje real")
        check(cloud_card(page, "googleDrive").get_attribute("data-cloud-state") == "configured", "Si Google cancela, la cuenta sigue sin conectar")
        page.evaluate("window.__gisMode = 'ok'")

        # 7. Conectar Google: token de GIS + correo real de la cuenta (/about).
        connect_google(page, cloud_card(page, "googleDrive"))
        page.wait_for_selector('.cloud-card[data-cloud-provider="googleDrive"][data-cloud-state="connected"]', timeout=20000)
        wait_text(page, '.cloud-card[data-cloud-provider="googleDrive"] .status-pill', f"Conectada como {GOOGLE_EMAIL}")
        check(cloud_card(page, "googleDrive").locator(".status-pill").inner_text().strip() == f"Conectada como {GOOGLE_EMAIL}", f"Google Drive se conecta de verdad y muestra el correo: «Conectada como {GOOGLE_EMAIL}»")
        check(any("/drive/v3/about" in r for r in fake.drive_requests), "La cuenta se leyó de la API real (/about) con el token de acceso")
        check(cloud_card(page, "googleDrive").get_by_role("button", name="Reconectar", exact=True).is_visible(), "Conectada, la tarjeta ofrece «Reconectar»")
        check(cloud_card(page, "googleDrive").get_by_role("button", name="Desconectar", exact=True).is_visible(), "Conectada, la tarjeta ofrece «Desconectar»")
        check(cloud_card(page, "googleDrive").get_by_role("button", name="Revocar acceso", exact=True).is_visible(), "Conectada, la tarjeta ofrece «Revocar acceso»")
        shot(page, "253-nube-google-conectada.png")

        # 8. Fuentes: la tarjeta real de Google Drive.
        hash_go(page, "#/sources", ".sources-page")
        page.wait_for_selector('.source-card--cloud[data-cloud-provider="googleDrive"][data-cloud-state="connected"]', timeout=12000)
        wait_text(page, '.source-card--cloud[data-cloud-provider="googleDrive"] .source-card__head .status-pill', f"Conectada como {GOOGLE_EMAIL}")
        gsource = source_card(page, "googleDrive")
        check(gsource.get_by_role("button", name="Añadir carpeta", exact=True).is_visible(), "Conectada, Fuentes ofrece «Añadir carpeta»")
        check(gsource.get_by_role("button", name="Desconectar", exact=True).is_visible(), "Fuentes ofrece «Desconectar»")
        check(gsource.get_by_role("button", name="Revocar acceso", exact=True).is_visible(), "Fuentes ofrece «Revocar acceso»")
        check(gsource.locator(".cloud-folder-list").count() == 0, "Aún no hay carpetas añadidas")
        check(source_card(page, "box").locator(".source-card__head .status-pill").inner_text().strip() == "No configurada", "Box sigue «No configurada» sin credenciales")
        shot(page, "254-fuentes-nube-conectada.png")

        # 9. Añadir carpeta: diálogo real con la raíz de Drive.
        dialog = open_folder_dialog(page, "googleDrive", gsource)
        dialog.locator(".cloud-folder-picker__item").first.wait_for(timeout=10000)
        picker_names = [t.strip() for t in dialog.locator(".cloud-folder-picker__item span").all_inner_texts() if t.strip()]
        check(picker_names == ["Biblioteca Drive", "Revistas"], f"El selector lista las carpetas reales de la raíz de Drive ({picker_names})")
        check("Carpeta seleccionada: Mi unidad" in dialog.inner_text(), "El selector empieza en «Mi unidad»")
        check(any("'root' in parents" in unquote_plus(r) for r in fake.drive_requests), "La raíz se pide a Drive con la consulta real de hijos de «root»")
        shot_view(page, "255-nube-anadir-carpeta.png")
        dialog.locator(".cloud-folder-picker__item", has_text="Biblioteca Drive").click()
        dialog.locator(".cloud-folder-picker__item", has_text="Novela").wait_for(timeout=10000)
        check(dialog.locator(".cloud-folder-picker__item").count() == 1, "Dentro de «Biblioteca Drive» solo se ofrecen subcarpetas (Novela)")
        check("Carpeta seleccionada: Biblioteca Drive" in dialog.inner_text(), "La carpeta seleccionada se actualiza al entrar")
        crumbs = [t.strip() for t in dialog.locator(".cloud-crumbs__link").all_inner_texts()]
        check(crumbs == ["Mi unidad", "Biblioteca Drive"], f"Las migas del selector muestran la ruta ({crumbs})")
        shot_view(page, "256-nube-carpeta-subcarpetas.png")
        dialog.get_by_role("button", name="Usar esta carpeta").click()
        dialog.wait_for(state="detached", timeout=15000)
        wait_text(page, ".toast", "Carpeta «Biblioteca Drive» añadida a tus fuentes.")
        check(contains(page, ".toast", "Carpeta «Biblioteca Drive» añadida a tus fuentes."), "Al confirmar se comprueba el acceso y se añade la carpeta")
        folder_row(page, "googleDrive", "Biblioteca Drive").wait_for(timeout=8000)
        folder_text = folder_row(page, "googleDrive", "Biblioteca Drive").inner_text()
        check(f"ana@example.com · 0 libros importados" in folder_text and "comprobada" in folder_text, f"La carpeta añadida muestra cuenta, libros importados y última comprobación: «{folder_text.splitlines()[1] if len(folder_text.splitlines()) > 1 else folder_text}»")
        check(folder_row(page, "googleDrive", "Biblioteca Drive").locator(".status-pill").inner_text().strip() == "Conectada", "La carpeta añadida figura «Conectada»")

        # 10. La misma carpeta no se puede añadir dos veces.
        dialog = open_folder_dialog(page, "googleDrive", source_card(page, "googleDrive"))
        dialog.locator(".cloud-folder-picker__item", has_text="Biblioteca Drive").click()
        dialog.locator(".cloud-folder-picker__item", has_text="Novela").wait_for(timeout=10000)
        dialog.get_by_role("button", name="Usar esta carpeta").click()
        wait_text(page, ".cloud-picker .cloud-notice--danger", "Esta carpeta ya está en tus fuentes como «Biblioteca Drive».")
        check(contains(page, ".cloud-picker", "Esta carpeta ya está en tus fuentes como «Biblioteca Drive»."), "Una carpeta duplicada se rechaza con un mensaje claro")
        dialog.get_by_role("button", name="Cancelar").click()
        dialog.wait_for(state="detached", timeout=8000)
        shot(page, "257-fuentes-carpeta-anadida.png")

        # 11. Explorar la carpeta: subcarpetas, archivos y paginación.
        explore_folder(page, "googleDrive", "Biblioteca Drive")
        page.wait_for_selector(".cloud-page .cloud-file", timeout=12000)
        page.wait_for_timeout(250)
        check(text_of(page, ".cloud-page .page-header__title, .cloud-page h1") == "Biblioteca Drive", "El explorador abre la carpeta elegida")
        check(f"Cuenta: {GOOGLE_EMAIL} · Google Drive" in page.locator(".cloud-page").inner_text(), "El explorador muestra la cuenta conectada")
        check(page.locator(".cloud-folder-row").count() == 1 and "Novela" in page.locator(".cloud-folder-row").inner_text(), "El explorador lista la subcarpeta «Novela»")
        file_names = [t.strip() for t in page.locator(".cloud-file__name").all_inner_texts()]
        check(file_names == ["Cuaderno de faros.epub", "Manual de taller.pdf"], f"El explorador lista los archivos de la primera página ({file_names})")
        check("EPUB" in file_row(page, "gd-epub-1").inner_text() and "PDF" in file_row(page, "gd-pdf-1").inner_text(), "Cada archivo muestra su formato detectado")
        check(page.locator(".cloud-page__source").inner_text().find("fldBiblioteca001") >= 0, "El pie indica el ID real de la carpeta de Drive")
        check(page.get_by_role("button", name="Más archivos").is_visible(), "Con más resultados se ofrece «Más archivos»")
        shot(page, "258-nube-explorar-carpeta.png")
        page.get_by_role("button", name="Más archivos").click()
        page.wait_for_function("() => document.querySelectorAll('.cloud-file').length === 4", timeout=10000)
        check(page.locator(".cloud-file").count() == 4, "«Más archivos» pide la siguiente página y añade los 2 archivos restantes")
        doc_row = file_row(page, "gd-doc-1")
        check("Documento nativo de Google: no se puede descargar como libro. Expórtalo a EPUB o PDF." in doc_row.inner_text(), "Un Google Docs se explica sin ofrecer descarga")
        check(doc_row.get_by_role("button", name="Añadir a la biblioteca").count() == 0, "Un Google Docs no ofrece «Añadir a la biblioteca»")
        zip_row = file_row(page, "gd-zip-1")
        check("Formato no admitido por Pliego (EPUB, PDF, TXT, MD, FB2, CBZ, CBR, DOCX y RTF)." in zip_row.inner_text(), "Un ZIP se marca como formato no admitido")
        check(page.get_by_role("button", name="Más archivos").count() == 0, "Sin más páginas desaparece «Más archivos»")
        shot(page, "259-nube-paginacion.png")

        # 12. Importar un EPUB con barra de progreso real.
        fake.slow_download_id = "gd-epub-1"
        import_file(page, "gd-epub-1")
        page.wait_for_selector('.cloud-file[data-file-id="gd-epub-1"] .cloud-download__bar', timeout=8000)
        page.wait_for_timeout(500)
        progress_text = file_row(page, "gd-epub-1").inner_text()
        check("Descargando de Google Drive" in progress_text, "Al importar se muestra el progreso de la descarga")
        check("%" in progress_text and " de " in progress_text, f"El progreso indica porcentaje y bytes descargados: «{progress_text.replace(chr(10), ' ')}»")
        bar_value = page.locator('.cloud-file[data-file-id="gd-epub-1"] .cloud-download__bar').get_attribute("aria-valuenow")
        check(bar_value is not None and 0 < int(bar_value) < 100, f"La barra de progreso avanza mientras llega el archivo ({bar_value} %)")
        shot_view(page, "260-nube-importando.png")
        fake.slow_download_id = None
        page.wait_for_selector('.cloud-file[data-file-id="gd-epub-1"] .cloud-download--done', timeout=30000)
        done_text = file_row(page, "gd-epub-1").inner_text()
        check("Añadido: «Cuaderno de faros»" in done_text, f"El EPUB descargado se importa con el flujo de la biblioteca: «{done_text.splitlines()[0]}»")
        check(file_row(page, "gd-epub-1").get_by_role("button", name="Leer", exact=True).is_visible(), "Tras importar se ofrece «Leer»")
        check(file_row(page, "gd-epub-1").get_by_role("button", name="Ver ficha", exact=True).is_visible(), "Tras importar se ofrece «Ver ficha»")
        check(any("alt=media" in r for r in fake.drive_requests), "La descarga usa el endpoint real de contenido de Drive (alt=media)")
        shot_view(page, "261-nube-importado.png")
        file_row(page, "gd-epub-1").get_by_role("button", name="Leer", exact=True).click()
        page.wait_for_selector(".reader .reader-top", timeout=20000)
        page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=25000)
        check("#/read/" in page.url, "«Leer» abre el lector con el libro descargado de Drive")
        check(page.locator(".reader-top__title").inner_text().strip() == "Cuaderno de faros", "El lector muestra el título del EPUB importado de Drive")

        # 13. Error real de descarga (500) con «Reintentar».
        hash_go(page, "#/sources", ".sources-page")
        page.wait_for_selector('.source-card--cloud[data-cloud-provider="googleDrive"][data-cloud-state="connected"]', timeout=12000)
        explore_folder(page, "googleDrive", "Biblioteca Drive")
        page.wait_for_selector(".cloud-page .cloud-file", timeout=12000)
        fake.drive_fail_downloads = {"gd-pdf-1": 1}
        import_file(page, "gd-pdf-1")
        page.wait_for_selector('.cloud-file[data-file-id="gd-pdf-1"] .cloud-download--error', timeout=15000)
        error_text = file_row(page, "gd-pdf-1").inner_text()
        check("Google Drive no responde bien en este momento (HTTP 500). Inténtalo de nuevo más tarde." in error_text, f"Un 500 de Drive se explica con el estado HTTP: «{error_text.splitlines()[-2] if len(error_text.splitlines()) > 1 else error_text}»")
        check(file_row(page, "gd-pdf-1").get_by_role("button", name="Reintentar", exact=True).is_visible(), "Tras un error de descarga se ofrece «Reintentar»")
        shot_view(page, "262-nube-error-descarga.png")
        file_row(page, "gd-pdf-1").get_by_role("button", name="Reintentar", exact=True).click()
        page.wait_for_selector('.cloud-file[data-file-id="gd-pdf-1"] .cloud-download--done', timeout=25000)
        check("Añadido: «Manual de taller»" in file_row(page, "gd-pdf-1").inner_text(), "«Reintentar» vuelve a descargar y el PDF se importa")
        check(fake.drive_fail_downloads.get("gd-pdf-1", 0) == 0, "El reintento fue una petición real nueva a Drive")

        # 14. Subcarpeta «Novela»: el mismo EPUB con otro nombre es un duplicado.
        page.locator(".cloud-folder-row", has_text="Novela").click()
        page.wait_for_selector('.cloud-file[data-file-id="gd-epub-faro"]', timeout=12000)
        check(text_of(page, ".opds-crumbs__item.is-current") == "Novela", "Se navega a la subcarpeta y las migas lo indican")
        import_file(page, "gd-epub-faro")
        page.wait_for_selector('.cloud-file[data-file-id="gd-epub-faro"] .cloud-download--duplicate', timeout=20000)
        duplicate_text = file_row(page, "gd-epub-faro").inner_text()
        check("Ya está en tu biblioteca como «Cuaderno de faros»." in duplicate_text, f"Un archivo idéntico se detecta como duplicado: «{duplicate_text.splitlines()[-1]}»")
        check(file_row(page, "gd-epub-faro").get_by_role("button", name="Leer", exact=True).count() == 0, "Un duplicado no crea otro libro ni ofrece leerlo de nuevo")
        shot_view(page, "263-nube-duplicado.png")

        # 15. «Cambiar carpeta» desde el propio explorador.
        page.get_by_role("button", name="Cambiar carpeta", exact=True).click()
        change_dialog = page.get_by_role("dialog", name="Cambiar carpeta de Google Drive")
        change_dialog.wait_for(timeout=10000)
        change_dialog.locator(".cloud-folder-picker__item", has_text="Revistas").wait_for(timeout=10000)
        check("Cambiar carpeta de Google Drive" in change_dialog.locator(".dialog__title").inner_text(), "«Cambiar carpeta» abre el selector en modo cambio")
        change_dialog.locator(".cloud-folder-picker__item", has_text="Revistas").click()
        wait_text(page, '.cloud-picker[data-cloud-picker="googleDrive"]', "Carpeta seleccionada: Revistas")
        wait_text(page, '.cloud-picker[data-cloud-picker="googleDrive"] .cloud-picker__state', "Esta carpeta no tiene subcarpetas")
        check("Esta carpeta no tiene subcarpetas" in change_dialog.inner_text(), "Una carpeta sin subcarpetas se explica en el selector")
        shot_view(page, "264-nube-cambiar-carpeta.png")
        change_dialog.get_by_role("button", name="Usar esta carpeta").click()
        change_dialog.wait_for(state="detached", timeout=15000)
        wait_text(page, ".toast", "Carpeta cambiada a «Revistas».")
        check(contains(page, ".toast", "Carpeta cambiada a «Revistas»."), "Cambiar de carpeta comprueba el acceso y renombra la fuente")
        hash_go(page, "#/sources", ".sources-page")
        page.wait_for_timeout(400)
        check(folder_row(page, "googleDrive", "Revistas").count() == 1 and folder_row(page, "googleDrive", "Biblioteca Drive").count() == 0, "Fuentes muestra la carpeta nueva y ya no la anterior")

        # 16. Sesión caducada (401 real): aviso claro y «Reconectar».
        fake.drive_unauthorized = True
        explore_folder(page, "googleDrive", "Revistas")
        page.wait_for_selector(".cloud-browser__error", timeout=12000)
        banner = page.locator(".cloud-browser__error").inner_text()
        check("La sesión de la nube ha caducado" in banner, "Con un 401 de Drive el explorador avisa de que la sesión caducó")
        check("El acceso a Google Drive ha caducado o se ha revocado. Pulsa «Reconectar» para renovarlo." in banner, "El aviso explica el motivo y qué hacer")
        check(page.locator(".cloud-browser__error").get_by_role("button", name="Reconectar", exact=True).is_visible(), "El aviso de caducidad ofrece «Reconectar»")
        check(page.locator(".cloud-file").count() == 0, "Con la sesión caducada no se inventan archivos")
        shot(page, "265-nube-sesion-caducada.png")
        fake.drive_unauthorized = False
        page.locator(".cloud-browser__error").get_by_role("button", name="Reconectar", exact=True).click()
        page.wait_for_selector('.cloud-file[data-file-id="gd-pdf-revista"]', timeout=20000)
        check(page.locator(".cloud-browser__error").count() == 0, "Tras «Reconectar» desaparece el aviso")
        check("Manual de taller (revista).pdf" in file_row(page, "gd-pdf-revista").inner_text(), "Tras «Reconectar» se listan los archivos de la carpeta")
        check(contains(page, ".toast", f"Cuenta reconectada: {GOOGLE_EMAIL}."), "«Reconectar» vuelve a pedir el token a Google y confirma la cuenta")

        # 17. En Fuentes: la carpeta quedó en error y «Reconectar» la dejó conectada; «Comprobar» funciona.
        hash_go(page, "#/sources", ".sources-page")
        wait_text(page, '.source-card--cloud[data-cloud-provider="googleDrive"] .cloud-folder', "Revistas")
        check(folder_row(page, "googleDrive", "Revistas").locator(".status-pill").inner_text().strip() == "Conectada", "La carpeta vuelve a estar «Conectada» tras reconectar")
        folder_row(page, "googleDrive", "Revistas").get_by_role("button", name="Comprobar", exact=True).click()
        wait_text(page, ".toast", "«Revistas» responde: la carpeta es accesible.")
        check(contains(page, ".toast", "«Revistas» responde: la carpeta es accesible."), "«Comprobar» consulta la carpeta real y confirma el acceso")

        # 18. «Revocar acceso» abre la página oficial de permisos de Google.
        source_card(page, "googleDrive").get_by_role("button", name="Revocar acceso", exact=True).click()
        page.wait_for_timeout(300)
        opened = page.evaluate("() => window.__opened || []")
        check("https://myaccount.google.com/permissions" in opened, f"«Revocar acceso» abre la página de permisos de Google ({opened})")
        check("myaccount.google.com/permissions" in toast_text(page), "El aviso indica la dirección de la página de permisos abierta")

        # 19. «Desconectar» revoca el token y borra los tokens locales.
        source_card(page, "googleDrive").get_by_role("button", name="Desconectar", exact=True).click()
        confirm = page.get_by_role("dialog", name="¿Desconectar Google Drive?")
        confirm.wait_for(timeout=8000)
        confirm_text = confirm.inner_text()
        check("Se revocan los tokens y se borran de este dispositivo" in confirm_text, "La confirmación explica que se revocan y borran los tokens")
        check("Los libros que ya importaste siguen en tu biblioteca" in confirm_text, "La confirmación aclara que los libros importados se conservan")
        confirm.get_by_role("button", name="Desconectar", exact=True).click()
        confirm.wait_for(state="detached", timeout=10000)
        wait_text(page, '.source-card--cloud[data-cloud-provider="googleDrive"] .source-card__head .status-pill', "Sin conectar")
        check(source_card(page, "googleDrive").locator(".source-card__head .status-pill").inner_text().strip() == "Sin conectar", "Tras desconectar, Google Drive queda «Sin conectar» (las credenciales siguen guardadas)")
        check(folder_row(page, "googleDrive", "Revistas").locator(".status-pill").inner_text().strip() == "No conectada", "La carpeta añadida pasa a «No conectada»")
        check(folder_row(page, "googleDrive", "Revistas").get_by_role("button", name="Explorar carpeta").is_disabled(), "Sin conexión no se puede explorar la carpeta")
        check("test-google-token" in fake.google_revoked, "«Desconectar» revoca el token en Google (oauth2/revoke)")
        check(source_card(page, "googleDrive").get_by_role("button", name="Conectar", exact=True).is_visible(), "Tras desconectar se puede volver a conectar")
        shot(page, "266-fuentes-google-desconectada.png")

        # 20. Box: guardar Client ID y Client Secret cifrados.
        hash_go(page, "#/settings/nube", '.cloud-vault[data-vault-ui="unlocked"]')
        bcard = cloud_card(page, "box")
        bcard.locator("#cloud-box-client-id").fill(BOX_CLIENT_ID)
        bcard.locator("#cloud-box-client-secret").fill(BOX_CLIENT_SECRET)
        bcard.locator('button[type="submit"]').click()
        page.wait_for_selector('.cloud-card[data-cloud-provider="box"][data-cloud-state="configured"]', timeout=20000)
        wait_text(page, '.cloud-card[data-cloud-provider="box"]', "Credenciales guardadas · cifradas")
        check("Credenciales de Box guardadas cifradas." in cloud_card(page, "box").inner_text(), "Se confirma que las credenciales de Box se guardaron cifradas")
        check(BOX_CLIENT_SECRET not in page.content(), "El Client Secret no se vuelve a mostrar en la página")
        check(cloud_card(page, "box").get_by_role("button", name="Conectar", exact=True).is_visible(), "Con Box configurado aparece «Conectar»")
        shot(page, "267-nube-box-guardada.png")

        # 21. Box web: vuelta con `state` manipulado (anti-CSRF) y bóveda bloqueada al volver.
        fake.box_tamper_state = True
        connect_google(page, cloud_card(page, "box"))
        box_dialog = page.get_by_role("dialog", name="Completar conexión con Box")
        box_dialog.wait_for(timeout=20000)
        page.wait_for_timeout(300)
        check("#/sources" in page.url and "code=" not in page.url, "Al volver de Box, Pliego limpia el código de la URL y abre Fuentes")
        check(box_dialog.locator(".dialog__title").inner_text().strip() == "Completar conexión con Box", "La vuelta de Box pide completar la conexión")
        authorize = fake.box_authorize[-1] if fake.box_authorize else {}
        check(authorize.get("code_challenge") is not None and authorize.get("code_challenge_method") == "S256", "La autorización de Box usa PKCE con S256")
        check(authorize.get("client_id") == BOX_CLIENT_ID and authorize.get("response_type") == "code", "La autorización lleva el Client ID propio y el flujo de código")
        check(authorize.get("redirect_uri") == "http://localhost:4173/Oraculo/", f"La redirección registrada es la página actual ({authorize.get('redirect_uri')})")
        box_dialog.get_by_role("button", name="Completar conexión", exact=True).click()
        wait_text(page, '.dialog[role="dialog"] .cloud-notice--danger, [role="dialog"] .cloud-notice--danger', "La bóveda de Pliego está bloqueada")
        check(contains(page, '[role="dialog"] .cloud-notice--danger', "La bóveda de Pliego está bloqueada. Desbloquéala en Ajustes › Nube para usar la nube."), "Al volver de Box la bóveda está bloqueada y pide desbloquearla")
        check(box_dialog.locator("#box-callback-vault-password").is_visible(), "El diálogo pide la contraseña de la bóveda")
        check(box_dialog.get_by_role("button", name="Desbloquear y completar", exact=True).is_visible(), "El botón cambia a «Desbloquear y completar»")
        shot_view(page, "268-box-completar-boveda.png")
        box_dialog.locator("#box-callback-vault-password").fill(VAULT_PASSWORD)
        box_dialog.get_by_role("button", name="Desbloquear y completar", exact=True).click()
        wait_text(page, '[role="dialog"] .cloud-notice--danger', "La respuesta de Box no coincide con esta solicitud.")
        check("La respuesta de Box no coincide con esta solicitud. Pulsa «Conectar» para intentarlo de nuevo." in box_dialog.inner_text(), "Un `state` que no coincide se rechaza (protección anti-CSRF)")
        check(not any(r.get("grant_type") == "authorization_code" for r in fake.box_token_requests), "Con el `state` manipulado ni siquiera se intenta canjear el código")
        check(source_card(page, "box").locator(".source-card__head .status-pill").inner_text().strip() == "Sin conectar", "Tras el rechazo, Box sigue «Sin conectar»")
        box_dialog.get_by_role("button", name="Cancelar", exact=True).click()
        box_dialog.wait_for(state="detached", timeout=8000)

        # 22. Box web correcto: código + PKCE → tokens cifrados y cuenta real.
        fake.box_tamper_state = False
        source_card(page, "box").get_by_role("button", name="Conectar", exact=True).click()
        box_dialog = page.get_by_role("dialog", name="Completar conexión con Box")
        box_dialog.wait_for(timeout=20000)
        box_dialog.get_by_role("button", name="Completar conexión", exact=True).click()
        box_dialog.locator("#box-callback-vault-password").wait_for(timeout=8000)
        box_dialog.locator("#box-callback-vault-password").fill(VAULT_PASSWORD)
        box_dialog.get_by_role("button", name="Desbloquear y completar", exact=True).click()
        box_dialog.wait_for(state="detached", timeout=20000)
        page.wait_for_selector('.source-card--cloud[data-cloud-provider="box"][data-cloud-state="connected"]', timeout=15000)
        wait_text(page, '.source-card--cloud[data-cloud-provider="box"] .source-card__head .status-pill', f"Conectada como {BOX_LOGIN}")
        check(source_card(page, "box").locator(".source-card__head .status-pill").inner_text().strip() == f"Conectada como {BOX_LOGIN}", f"Box se conecta de verdad y muestra el correo: «Conectada como {BOX_LOGIN}»")
        code_request = next((r for r in fake.box_token_requests if r.get("grant_type") == "authorization_code"), {})
        check(bool(code_request.get("code_verifier")) and code_request.get("code") == BOX_CODE, "El código de Box se canjea con el verificador PKCE")
        check(code_request.get("client_secret") == BOX_CLIENT_SECRET and code_request.get("redirect_uri") == "http://localhost:4173/Oraculo/", "El canje envía el secreto y la redirección registrada")
        check(any("/2.0/users/me" in r for r in fake.box_requests), "La cuenta de Box se leyó de la API real (/users/me)")
        shot(page, "269-fuentes-box-conectada.png")

        # 23. Box: añadir carpeta navegando por las carpetas reales.
        box_dialog = open_folder_dialog(page, "box", source_card(page, "box"))
        box_dialog.locator(".cloud-folder-picker__item").first.wait_for(timeout=10000)
        box_names = [t.strip() for t in box_dialog.locator(".cloud-folder-picker__item span").all_inner_texts() if t.strip()]
        check(box_names == ["Libros Box", "Revistas Box"], f"El selector lista las carpetas reales de Box ({box_names})")
        check(fake.box_refresh_calls >= 1, "El token de Box (caducado a propósito) se renueva solo con el refresh token")
        check("Carpeta seleccionada: Todos los archivos" in box_dialog.inner_text(), "El selector de Box empieza en «Todos los archivos»")
        box_dialog.locator(".cloud-folder-picker__item", has_text="Libros Box").click()
        box_dialog.locator(".cloud-folder-picker__item", has_text="Clásicos").wait_for(timeout=10000)
        check(box_dialog.locator(".cloud-folder-picker__item").count() == 1, "Dentro de «Libros Box» solo se ofrecen subcarpetas (Clásicos)")
        shot_view(page, "270-box-carpeta-dialogo.png")
        box_dialog.get_by_role("button", name="Usar esta carpeta").click()
        box_dialog.wait_for(state="detached", timeout=15000)
        wait_text(page, ".toast", "Carpeta «Libros Box» añadida a tus fuentes.")
        folder_row(page, "box", "Libros Box").wait_for(timeout=8000)
        check(f"ana.box@example.com · 0 libros importados" in folder_row(page, "box", "Libros Box").inner_text(), "La carpeta de Box añadida muestra cuenta y libros importados")

        # 24. Box: pegar un enlace y rechazar algo que no es una carpeta.
        box_dialog = open_folder_dialog(page, "box", source_card(page, "box"))
        box_dialog.locator(".cloud-folder-picker__item").first.wait_for(timeout=10000)
        manual_input = box_dialog.locator("#cloud-folder-manual-box")
        manual_input.fill("no-es-una-carpeta")
        box_dialog.get_by_role("button", name="Comprobar y usar").click()
        wait_text(page, ".cloud-picker .field__error", "No parece un ID ni un enlace de carpeta de Box.")
        check("No parece un ID ni un enlace de carpeta de Box. Ejemplo: https://app.box.com/folder/123456789" in box_dialog.inner_text(), "Un texto que no es ID ni enlace de Box se rechaza antes de llamar a la API")
        manual_input.fill("https://app.box.com/folder/1002")
        box_dialog.get_by_role("button", name="Comprobar y usar").click()
        box_dialog.wait_for(state="detached", timeout=15000)
        wait_text(page, ".toast", "Carpeta «Revistas Box» añadida a tus fuentes.")
        folder_row(page, "box", "Revistas Box").wait_for(timeout=8000)
        check(source_card(page, "box").locator(".cloud-folder").count() == 2, "Box tiene ahora dos carpetas: la elegida navegando y la pegada como enlace")
        check(folder_row(page, "box", "Revistas Box").locator(".status-pill").inner_text().strip() == "Conectada", "La carpeta pegada por enlace se comprueba de verdad antes de guardarla")
        shot(page, "271-fuentes-box-carpetas.png")

        # 25. Box: explorar con paginación, formatos no admitidos, TXT importado y duplicado.
        explore_folder(page, "box", "Libros Box")
        page.wait_for_selector(".cloud-page .cloud-file", timeout=12000)
        page.wait_for_timeout(250)
        check(f"Cuenta: {BOX_LOGIN} · Box" in page.locator(".cloud-page").inner_text(), "El explorador de Box muestra la cuenta conectada")
        check(page.locator(".cloud-folder-row").count() == 1 and "Clásicos" in page.locator(".cloud-folder-row").inner_text(), "El explorador de Box lista la subcarpeta «Clásicos»")
        box_file_names = [t.strip() for t in page.locator(".cloud-file__name").all_inner_texts()]
        check(box_file_names == ["Cuaderno de faros.epub", "Manual de taller.pdf"], f"El explorador de Box lista la primera página ({box_file_names})")
        check(page.get_by_role("button", name="Más archivos").is_visible(), "Box también pagina con «Más archivos»")
        shot(page, "272-box-explorar-carpeta.png")
        page.get_by_role("button", name="Más archivos").click()
        page.wait_for_selector('.cloud-file[data-file-id="2003"]', timeout=10000)
        check("Formato no admitido por Pliego" in file_row(page, "2003").inner_text(), "Una imagen de Box se marca como formato no admitido")
        page.locator(".cloud-folder-row", has_text="Clásicos").click()
        page.wait_for_selector('.cloud-file[data-file-id="2101"]', timeout=12000)
        check(text_of(page, ".opds-crumbs__item.is-current") == "Clásicos", "Se navega a la subcarpeta de Box y las migas lo indican")
        import_file(page, "2101")
        page.wait_for_selector('.cloud-file[data-file-id="2101"] .cloud-download--done', timeout=25000)
        txt_done = file_row(page, "2101").inner_text()
        check("Añadido: «Notas de bitácora» (convertido desde TXT)" in txt_done, f"Un TXT de Box se descarga y se importa convertido a EPUB: «{txt_done.splitlines()[0]}»")
        check(all(value is None for value in fake.box_download_auth), f"El token de Box no viaja al dominio de descarga ({fake.box_download_auth})")
        import_file(page, "2102")
        page.wait_for_selector('.cloud-file[data-file-id="2102"] .cloud-download--duplicate', timeout=20000)
        check("Ya está en tu biblioteca como «Notas de bitácora»." in file_row(page, "2102").inner_text(), "Un TXT idéntico de Box se detecta como duplicado")
        shot_view(page, "273-box-importado-duplicado.png")

        # 26. Box: un 401 se reintenta solo tras renovar el token.
        hash_go(page, "#/sources", ".sources-page")
        page.wait_for_selector('.source-card--cloud[data-cloud-provider="box"][data-cloud-state="connected"]', timeout=12000)
        refreshes_before = fake.box_refresh_calls
        fake.box_unauthorized_once = True
        explore_folder(page, "box", "Revistas Box")
        page.wait_for_selector('.cloud-file[data-file-id="2201"]', timeout=15000)
        check(fake.box_refresh_calls == refreshes_before + 1, "Ante un 401 de Box se renueva el token una vez y se reintenta")
        check("Manual de taller (Box).pdf" in file_row(page, "2201").inner_text(), "Tras renovar, la carpeta de Box se lista sin pedir nada al usuario")
        check(page.locator(".cloud-browser__error").count() == 0, "La renovación automática evita mostrar un error al usuario")

        # 27. Bóveda bloqueada tras recargar: tarjetas y Ajustes › Nube.
        hash_go(page, "#/sources", ".sources-page")
        page.wait_for_selector('.source-card--cloud[data-cloud-provider="googleDrive"]', timeout=12000)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector(".sources-page", timeout=15000)
        wait_text(page, '.source-card--cloud[data-cloud-provider="googleDrive"] .source-card__head .status-pill', "Bóveda bloqueada")
        wait_text(page, '.source-card--cloud[data-cloud-provider="box"] .source-card__head .status-pill', "Bóveda bloqueada")
        check(source_card(page, "googleDrive").locator(".source-card__head .status-pill").inner_text().strip() == "Bóveda bloqueada", "Tras recargar, Google Drive figura como «Bóveda bloqueada»")
        check(source_card(page, "box").locator(".source-card__head .status-pill").inner_text().strip() == "Bóveda bloqueada", "Tras recargar, Box figura como «Bóveda bloqueada»")
        check("Escribe tu contraseña de la bóveda" in source_card(page, "googleDrive").inner_text(), "La tarjeta explica que hay que desbloquear la bóveda")
        check(source_card(page, "googleDrive").get_by_role("button", name="Desbloquear en Ajustes › Nube").is_visible(), "La tarjeta lleva a desbloquear en Ajustes › Nube")
        check(folder_row(page, "googleDrive", "Revistas").get_by_role("button", name="Explorar carpeta").is_disabled(), "Con la bóveda bloqueada no se explora ninguna carpeta")
        check("Conectada como" not in source_card(page, "box").inner_text(), "Con la bóveda bloqueada no se finge una conexión activa")
        shot(page, "274-fuentes-boveda-bloqueada.png")

        source_card(page, "googleDrive").get_by_role("button", name="Desbloquear en Ajustes › Nube").click()
        page.wait_for_selector('.cloud-vault[data-vault-ui="locked"]', timeout=12000)
        check(contains(page, ".cloud-vault", "Hay credenciales de nube cifradas en este dispositivo"), "Ajustes › Nube pide la contraseña para usar las credenciales cifradas")
        check(cloud_card(page, "googleDrive").locator("#cloud-googleDrive-client-id").count() == 0, "Con la bóveda bloqueada no se ofrece el formulario de credenciales")
        check(contains(page, '.cloud-card[data-cloud-provider="box"]', "La bóveda está bloqueada. Desbloquéala arriba para conectar, reconectar o cambiar las credenciales."), "Las tarjetas explican que hay que desbloquear arriba")
        check(cloud_card(page, "googleDrive").get_by_role("button", name="Revocar acceso", exact=True).count() == 0, "Con la bóveda bloqueada no se ofrece «Revocar acceso»")
        shot(page, "275-nube-boveda-bloqueada.png")
        page.locator("#cloud-vault-unlock").fill("contrasena-que-no-es")
        page.locator(".cloud-vault").get_by_role("button", name="Desbloquear", exact=True).click()
        wait_text(page, ".cloud-vault .field__error", "Contraseña incorrecta. Inténtalo de nuevo.")
        check(contains(page, ".cloud-vault .field__error", "Contraseña incorrecta. Inténtalo de nuevo."), "Una contraseña incorrecta no desbloquea la bóveda")
        check(page.locator('.cloud-vault[data-vault-ui="locked"]').count() == 1, "Tras fallar, la bóveda sigue bloqueada")
        page.locator("#cloud-vault-unlock").fill(VAULT_PASSWORD)
        page.locator(".cloud-vault").get_by_role("button", name="Desbloquear", exact=True).click()
        page.wait_for_selector('.cloud-vault[data-vault-ui="unlocked"]', timeout=20000)
        wait_text(page, '.cloud-card[data-cloud-provider="googleDrive"] .status-pill', "Sin conectar")
        wait_text(page, '.cloud-card[data-cloud-provider="box"] .status-pill', f"Conectada como {BOX_LOGIN}")
        check(cloud_card(page, "googleDrive").locator(".status-pill").inner_text().strip() == "Sin conectar", "Al desbloquear, Google Drive sigue «Sin conectar» (se desconectó antes) y sus credenciales cifradas se conservan")
        check(cloud_card(page, "box").locator(".status-pill").inner_text().strip() == f"Conectada como {BOX_LOGIN}", "Al desbloquear, Box vuelve a estar conectada")
        shot(page, "276-nube-boveda-desbloqueada.png")

        # 28. Box: «Revocar acceso» (página de la cuenta) y «Desconectar» (revoca los tokens).
        hash_go(page, "#/sources", ".sources-page")
        page.wait_for_selector('.source-card--cloud[data-cloud-provider="box"][data-cloud-state="connected"]', timeout=12000)
        source_card(page, "box").get_by_role("button", name="Revocar acceso", exact=True).click()
        page.wait_for_timeout(300)
        opened = page.evaluate("() => window.__opened || []")
        check("https://app.box.com/account" in opened, f"«Revocar acceso» de Box abre la página de la cuenta ({opened})")
        source_card(page, "box").get_by_role("button", name="Desconectar", exact=True).click()
        confirm = page.get_by_role("dialog", name="¿Desconectar Box?")
        confirm.wait_for(timeout=8000)
        confirm.get_by_role("button", name="Desconectar", exact=True).click()
        confirm.wait_for(state="detached", timeout=10000)
        wait_text(page, '.source-card--cloud[data-cloud-provider="box"] .source-card__head .status-pill', "Sin conectar")
        check(source_card(page, "box").locator(".source-card__head .status-pill").inner_text().strip() == "Sin conectar", "Tras desconectar, Box queda «Sin conectar»")
        check(folder_row(page, "box", "Libros Box").locator(".status-pill").inner_text().strip() == "No conectada", "Las carpetas de Box pasan a «No conectada»")
        check(len(fake.box_revoked) >= 2, f"«Desconectar» revoca el token de acceso y el de refresco en Box ({len(fake.box_revoked)} revocaciones)")
        shot(page, "277-fuentes-box-desconectada.png")

        # 29. Error de red al cargar el script de Google y reintento correcto.
        hash_go(page, "#/settings/nube", '.cloud-vault[data-vault-ui="unlocked"]')
        wait_text(page, '.cloud-card[data-cloud-provider="googleDrive"] .status-pill', "Sin conectar")
        fake.gis_fail_load = True
        cloud_card(page, "googleDrive").get_by_role("button", name="Conectar", exact=True).click()
        wait_text(page, '[data-cloud-action-error="googleDrive"]', "No se pudo cargar el inicio de sesión de Google (accounts.google.com)")
        check("No se pudo cargar el inicio de sesión de Google (accounts.google.com). Comprueba tu conexión e inténtalo de nuevo." in page.locator('[data-cloud-action-error="googleDrive"]').inner_text(), "Si el script de Google no carga (red caída) se dice con claridad")
        check(cloud_card(page, "googleDrive").get_attribute("data-cloud-state") == "configured", "Si falla la red, la cuenta no se marca como conectada")
        fake.gis_fail_load = False
        cloud_card(page, "googleDrive").get_by_role("button", name="Conectar", exact=True).click()
        page.wait_for_selector('.cloud-card[data-cloud-provider="googleDrive"][data-cloud-state="connected"]', timeout=20000)
        check(cloud_card(page, "googleDrive").locator(".status-pill").inner_text().strip() == f"Conectada como {GOOGLE_EMAIL}", "Tras recuperar la red, «Conectar» vuelve a pedir el script y conecta")

        check(len(errors) == 0, f"Sin errores de consola en escritorio ({len(errors)} detectados)")
        for err in errors[:10]:
            print("     ", err)
    finally:
        slow.close()
        box_dl.close()
        context.close()


# ------------------------------------------------------------------- móvil ---
def mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 ==")
    context = browser.new_context(viewport=MOBILE, device_scale_factor=1, is_mobile=True, has_touch=True, locale="es-ES")
    fake = FakeCloud()
    install_routes(context, fake)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    page.goto(BASE_URL, wait_until="networkidle")
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".app-header", timeout=15000)

    # 1. Ajustes › Nube en móvil: sin configurar y sin desbordar.
    hash_go(page, "#/settings/nube", '.cloud-vault[data-vault-ui="none"]')
    wait_text(page, '.cloud-card[data-cloud-provider="googleDrive"] .status-pill', "No configurada")
    check(page_overflow(page) <= 1, f"Ajustes › Nube no desborda en móvil ({page_overflow(page)}px)")
    check(overflow(page, ".settings-panel") <= 1, f"El panel de Nube no desborda en móvil ({overflow(page, '.settings-panel')}px)")
    shot(page, "280-movil-nube-sin-configurar.png")

    # 2. Guardar credenciales de Google y conectar con GIS.
    save_google_client_id(page)
    wait_text(page, '.cloud-card[data-cloud-provider="googleDrive"]', "Credenciales guardadas · cifradas")
    check(cloud_card(page, "googleDrive").get_attribute("data-cloud-state") == "configured", "En móvil se guarda el Client ID cifrado y se crea la bóveda")
    check(page_overflow(page) <= 1 and overflow(page, ".settings-panel") <= 1, f"La tarjeta configurada tampoco desborda en móvil ({page_overflow(page)}px / {overflow(page, '.settings-panel')}px)")
    connect_google(page, cloud_card(page, "googleDrive"))
    page.wait_for_selector('.cloud-card[data-cloud-provider="googleDrive"][data-cloud-state="connected"]', timeout=20000)
    check(cloud_card(page, "googleDrive").locator(".status-pill").inner_text().strip() == f"Conectada como {GOOGLE_EMAIL}", "En móvil Google Drive se conecta y muestra la cuenta")

    # 3. Fuentes: tarjeta real y selector de carpeta.
    hash_go(page, "#/sources", ".sources-page")
    page.wait_for_selector('.source-card--cloud[data-cloud-provider="googleDrive"][data-cloud-state="connected"]', timeout=12000)
    check(overflow(page, ".sources-page") <= 1, f"Fuentes con la cuenta conectada no desborda en móvil ({overflow(page, '.sources-page')}px)")
    source_card(page, "googleDrive").scroll_into_view_if_needed()
    shot_view(page, "281-movil-fuentes-nube.png")
    dialog = open_folder_dialog(page, "googleDrive", source_card(page, "googleDrive"))
    dialog.locator(".cloud-folder-picker__item").first.wait_for(timeout=10000)
    dialog.locator(".cloud-folder-picker__item", has_text="Biblioteca Drive").click()
    dialog.locator(".cloud-folder-picker__item", has_text="Novela").wait_for(timeout=10000)
    dialog_overflow = dialog.evaluate("(el) => { const box = el.querySelector('.cloud-picker') || el; return box.scrollWidth - box.clientWidth; }")
    check(dialog_overflow <= 1, f"El selector de carpetas no desborda en móvil ({dialog_overflow}px)")
    shot_view(page, "282-movil-nube-carpeta-dialogo.png")
    dialog.get_by_role("button", name="Usar esta carpeta").click()
    dialog.wait_for(state="detached", timeout=15000)
    folder_row(page, "googleDrive", "Biblioteca Drive").wait_for(timeout=8000)
    check(folder_row(page, "googleDrive", "Biblioteca Drive").locator(".status-pill").inner_text().strip() == "Conectada", "En móvil la carpeta se añade comprobando el acceso")

    # 4. Explorar e importar desde el móvil.
    explore_folder(page, "googleDrive", "Biblioteca Drive")
    page.wait_for_selector(".cloud-page .cloud-file", timeout=12000)
    check(overflow(page, ".cloud-page") <= 1, f"El explorador de la nube no desborda en móvil ({overflow(page, '.cloud-page')}px)")
    check(page.locator(".cloud-file").count() == 2, "En móvil se ven los dos archivos de la carpeta")
    shot(page, "283-movil-nube-explorar.png")
    import_file(page, "gd-epub-1")
    page.wait_for_selector('.cloud-file[data-file-id="gd-epub-1"] .cloud-download--done', timeout=25000)
    check("Añadido: «Cuaderno de faros»" in file_row(page, "gd-epub-1").inner_text(), "En móvil el EPUB de Drive se descarga y se importa")
    file_row(page, "gd-epub-1").scroll_into_view_if_needed()
    shot_view(page, "284-movil-nube-importado.png")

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
