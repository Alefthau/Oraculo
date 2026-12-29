#!/usr/bin/env python3
"""
Prueba E2E de la Fase 11: traducción breve (selección o párrafo) con OpenRouter,
glosario gestionable y vista bilingüe.

Recorre la compilación de producción servida bajo /Oraculo/ con Chromium
(Playwright para Python) e intercepta https://openrouter.ai/** con page.route
(simulando el servidor en la red, nunca dentro de la app) para comprobar:
  * Ajustes › Traducción: clave cifrada, modelo y idioma de destino;
  * glosario: añadir, editar, eliminar, importar CSV/JSON (fusionar y
    sustituir) y exportar JSON/CSV;
  * EPUB: menú de selección con «Traducir» (8 acciones), aviso de privacidad
    (cancelar no envía nada), carga, resultado bilingüe en el panel, petición
    con idioma, glosario relevante y texto delimitado, sin clave en el cuerpo
    ni en consola;
  * párrafo completo, vista bilingüe en el flujo del libro y persistencia;
  * traducción guardada: al recargar (con la bóveda bloqueada) se muestra con
    el distintivo «Guardada» y sin nueva petición;
  * 429 con Retry-After 1 → «Reintentando» y éxito; 429 con Retry-After 30 →
    error tipado con espera y sin reintento; fallo de red → error con pista y
    reintento manual;
  * PDF: selección y párrafo por capa de texto; PDF escaneado sin «Traducir»;
  * ficha: «Traducciones guardadas», borrar todas y borrado del libro;
  * sin clave: error con «Abrir Ajustes › Traducción» que navega a ajustes;
  * móvil 390×844: menú sin desbordamiento (8 objetivos de 44 px), hoja de
    traducción legible y sin desbordamiento horizontal;
  * cero errores de consola (solo se permite el error de recurso de Chromium
    al abortar la red en la prueba de fallo de red).
Genera las capturas 100–113 en `capturas/`.

Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/translation.py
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
import tempfile
from pathlib import Path
from typing import Any

from playwright.sync_api import Browser, Page, Route, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / "tests" / "fixtures"
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}

FAKE_KEY = "sk-or-v1-PRUEBA-TRADUCCION-0123456789abcdef"
PASSWORD = "caballo-bateria-grapa"
MODEL = "openrouter/free"

MODELS: list[dict[str, Any]] = [
    {
        "id": "openrouter/free",
        "name": "OpenRouter Free Router",
        "context_length": 32768,
        "pricing": {"prompt": "0", "completion": "0"},
    },
    {
        "id": "meta-llama/llama-3.1-8b-instruct:free",
        "name": "Llama 3.1 8B Instruct (free)",
        "context_length": 131072,
        "pricing": {"prompt": "0", "completion": "0"},
    },
]

CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, HTTP-Referer, X-Title",
    "Access-Control-Expose-Headers": "Retry-After",
    "Access-Control-Max-Age": "600",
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


def scroll_to_top(page: Page) -> None:
    page.evaluate(
        """() => {
            window.scrollTo(0, 0);
            document.documentElement.scrollTop = 0;
            document.body.scrollTop = 0;
            document.querySelectorAll('main, .page, .route, .settings-page, .detail').forEach((el) => { el.scrollTop = 0; });
        }"""
    )


def settle(page: Page, ms: int = 350) -> None:
    """Espera a que los avisos flotantes se retiren y la interfaz se asiente."""
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=7000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str, anchor: str | None = None, offset: int = 110) -> Path:
    """Captura la ventana; si se indica un ancla, desplaza la página para dejarla visible."""
    page.wait_for_timeout(200)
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


def unexpected_errors(bucket: list[dict[str, str]]) -> list[str]:
    """Errores que no sean el fallo de recurso de openrouter.ai provocado por route.abort."""
    result: list[str] = []
    for entry in bucket:
        text, url = entry["text"], entry["url"]
        allowed = ("Failed to load resource" in text and url.startswith("https://openrouter.ai")) or (
            "ERR_FAILED" in text and url.startswith("https://openrouter.ai")
        )
        if not allowed:
            result.append(f"console.error: {text}")
    return result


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


# ------------------------------------------------------------- OpenRouter ---

def translation_for(body: dict[str, Any]) -> str:
    """Traducción simulada y coherente con el texto delimitado que se envía."""
    messages = body.get("messages") or []
    user = ""
    for message in messages:
        if message.get("role") == "user":
            user = str(message.get("content") or "")
    match = re.search(r"<texto_a_traducir>([\s\S]*?)</texto_a_traducir>", user)
    source = match.group(1) if match else ""
    if "La costa amaneció" in source:
        return (
            "The coast dawned covered by a <em>thick fog</em> that erased the cliffs and left only the beating "
            "of the water against the rocks. Nobody in the village remembered such a quiet morning."
        )
    if "Cada mañana" in source:
        return "Every morning, before opening the door, the old sailor turned the compass and noted the course of the wind."
    if "La brújula de latón" in source:
        return "The brass compass rested on the workshop table, next to the rolled maps."
    if "Manual de taller" in source:
        return "Workshop manual"
    return "A thick fog covered the harbour."


def chat_payload(content: str, model: str = "meta-llama/llama-3.1-8b-instruct:free") -> str:
    return json.dumps(
        {
            "id": "gen-traduccion",
            "model": model,
            "choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 120, "completion_tokens": 24, "total_tokens": 144},
        }
    )


class MockOpenRouter:
    """Responde como el servidor de OpenRouter en la capa de red del navegador."""

    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.chat_bodies: list[dict[str, Any]] = []
        self.chat_count = 0
        self.script: list[dict[str, Any]] = []
        self.network = False
        self.pending: dict[str, Any] | None = None

    def reset(self) -> None:
        self.script = []
        self.network = False

    def handle(self, route: Route) -> None:
        request = route.request
        if request.method == "OPTIONS":
            route.fulfill(status=204, headers=CORS_HEADERS)
            return
        headers = {key.lower(): value for key, value in request.headers.items()}
        self.requests.append(
            {
                "url": request.url,
                "method": request.method,
                "headers": headers,
                "post_data": request.post_data,
            }
        )
        if request.url.endswith("/models"):
            route.fulfill(
                status=200,
                headers={**CORS_HEADERS, "Content-Type": "application/json"},
                body=json.dumps({"data": MODELS}),
            )
            return
        if request.url.endswith("/chat/completions"):
            body = json.loads(request.post_data or "{}")
            self.chat_bodies.append({"body": body, "headers": headers})
            self.chat_count += 1
            step = self.script.pop(0) if self.script else {"status": 200}
            if self.network:
                route.abort("failed")
                return
            status = int(step.get("status", 200))
            if status == 200:
                content = step.get("content") or translation_for(body)
                if step.get("hold"):
                    # Se deja la petición en el aire para ver y capturar la carga.
                    self.pending = {"route": route, "content": content}
                    return
                route.fulfill(
                    status=200,
                    headers={**CORS_HEADERS, "Content-Type": "application/json"},
                    body=chat_payload(content),
                )
                return
            extra = {"Retry-After": str(step["retry_after"])} if step.get("retry_after") else {}
            route.fulfill(
                status=status,
                headers={**CORS_HEADERS, "Content-Type": "application/json", **extra},
                body=json.dumps({"error": {"message": step.get("message", "Error de prueba"), "code": status}}),
            )
            return
        route.abort("failed")

    def release(self) -> None:
        pending = self.pending
        self.pending = None
        if not pending:
            return
        pending["route"].fulfill(
            status=200,
            headers={**CORS_HEADERS, "Content-Type": "application/json"},
            body=chat_payload(pending["content"]),
        )

    def last_chat(self) -> dict[str, Any] | None:
        return self.chat_bodies[-1] if self.chat_bodies else None


# ------------------------------------------------------------ navegación ---

def configure_openrouter(page: Page, language: str = "en") -> None:
    """Configura clave (con contraseña), modelo e idioma de destino en Ajustes."""
    page.goto(f"{BASE_URL}#/settings/traduccion", wait_until="domcontentloaded")
    page.wait_for_selector(".openrouter-key", timeout=12000)
    settle(page, 250)
    page.locator("#openrouter-api-key").fill(FAKE_KEY)
    page.locator("#openrouter-vault-password").fill(PASSWORD)
    page.get_by_role("button", name="Guardar clave").click()
    wait_saved(page)
    settle(page, 250)
    page.locator(".openrouter-model__browser").get_by_role("button", name="Cargar modelos").click()
    page.wait_for_selector(".openrouter-model__list .openrouter-model", timeout=10000)
    page.locator(f'button[data-model-id="{MODEL}"]').click()
    settle(page, 250)
    page.locator("#translation-language").select_option(language)
    page.wait_for_timeout(300)


def wait_saved(page: Page) -> None:
    page.wait_for_function(
        """() => {
            const pill = document.querySelector('.openrouter-key__status .status-pill');
            return !!pill && pill.textContent.trim() === 'Clave guardada';
        }""",
        timeout=12000,
    )


def unlock_vault(page: Page) -> None:
    page.goto(f"{BASE_URL}#/settings/traduccion", wait_until="domcontentloaded")
    page.wait_for_selector(".openrouter-key", timeout=12000)
    page.locator("#openrouter-unlock-password").fill(PASSWORD)
    page.locator(".openrouter-key__unlock").get_by_role("button", name="Desbloquear").click()
    wait_saved(page)
    settle(page, 250)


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
    for index in range(cards.count()):
        card = cards.nth(index)
        if card.locator(".book-card__title").inner_text().strip() == title:
            card.locator(".book-card__link").click()
            break
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(300)


def open_reader(page: Page) -> None:
    page.locator(".detail__actions--primary button").first.click()
    page.wait_for_selector(".reader", timeout=10000)


def wait_epub(page: Page, phrase: str = "La costa amaneció", timeout: int = 30000) -> None:
    page.wait_for_selector(".reader .reader-top", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    page.frame_locator(".reader__stage iframe").locator("body", has_text=phrase).wait_for(timeout=timeout)
    page.wait_for_timeout(600)


def wait_pdf_ready(page: Page, timeout: int = 30000) -> None:
    page.wait_for_selector(".reader.pdf-reader", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    page.wait_for_function(
        """() => Array.from(document.querySelectorAll('.pdf-page canvas')).some((c) => c.width > 0 && c.height > 0)""",
        timeout=timeout,
    )
    page.wait_for_timeout(600)


def select_epub_text(page: Page, phrase: str) -> bool:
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


def select_pdf_text(page: Page, number: int, phrase: str) -> str:
    """Selecciona el span de la capa de texto que contiene la frase indicada."""
    return page.evaluate(
        """([n, phrase]) => {
            const pageEl = document.querySelector(`.pdf-page[data-page-number="${n}"]`);
            if (!pageEl) return '';
            const spans = Array.from(pageEl.querySelectorAll('.textLayer span'));
            const span = spans.find(
                (s) => s.getAttribute('role') !== 'img' && (s.textContent || '').includes(phrase),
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
        [number, phrase],
    )


def wait_menu(page: Page) -> None:
    page.wait_for_selector(".reader-selmenu", timeout=5000)
    page.wait_for_timeout(250)


def menu_labels(page: Page) -> list[str]:
    return page.evaluate(
        "() => Array.from(document.querySelectorAll('.reader-selmenu button')).map((b) => b.getAttribute('aria-label'))"
    )


def click_translate(page: Page) -> None:
    page.locator(".reader-selmenu").get_by_role("button", name="Traducir", exact=True).click()


def sheet_detached(page: Page) -> None:
    page.wait_for_selector(".reader-sheet--translation", state="detached", timeout=6000)


def close_sheet(page: Page) -> None:
    """Cierra la hoja de traducción con su aspa (también en estados de error sin botón «Cerrar»)."""
    page.locator(".reader-sheet--translation").get_by_role("button", name="Cerrar panel", exact=True).click()
    sheet_detached(page)


def iframe_bilingual(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            if (!doc) return { count: 0, text: '', label: '', after: false };
            const nodes = Array.from(doc.querySelectorAll('.pliego-bilingual-translation'));
            const first = nodes[0];
            return {
                count: nodes.length,
                text: first ? (first.textContent || '') : '',
                label: first ? first.getAttribute('data-lang-label') || '' : '',
                after: first ? first.previousElementSibling?.tagName || '' : '',
            };
        }"""
    )


# --------------------------------------------------------------- glosario ---

def add_glossary_term(page: Page, source: str, target: str, note: str = "") -> None:
    page.locator("#glossary-source").fill(source)
    page.locator("#glossary-target").fill(target)
    page.locator("#glossary-note").fill(note)
    page.get_by_role("button", name="Añadir término", exact=True).click()
    settle(page, 300)


def glossary_items(page: Page) -> list[str]:
    return page.evaluate(
        "() => Array.from(document.querySelectorAll('.glossary__item')).map((li) => li.innerText.replace(/\\s+/g, ' ').trim())"
    )


def glossary_count(page: Page) -> str:
    return page.locator(".glossary__count").inner_text().strip()


def import_glossary_file(page: Page, name: str, content: str) -> None:
    folder = Path(tempfile.mkdtemp(prefix="pliego-glosario-"))
    path = folder / name
    path.write_text(content, encoding="utf-8")
    page.locator("#glossary-import").set_input_files(str(path))
    settle(page, 400)


# ---------------------------------------------------------------- pruebas ---

def test_desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 · Ajustes, EPUB, PDF y ficha ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES", accept_downloads=True)
    page = context.new_page()
    errors: list[dict[str, str]] = []
    all_messages: list[str] = []
    watch_errors(page, errors, all_messages)

    mock = MockOpenRouter()
    page.route("https://openrouter.ai/**", mock.handle)

    # 0. CSP de producción.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    csp = page.locator('meta[http-equiv="Content-Security-Policy"]').get_attribute("content") or ""
    check(
        "connect-src 'self' blob: data: https: http:" in csp and "script-src 'self'" in csp,
        "La CSP de producción permite catálogos OPDS por https/http y solo scripts propios",
    )

    # 1. Configurar clave, modelo e idioma de destino (inglés).
    configure_openrouter(page, "en")
    check(mock.last_chat() is None and mock.chat_count == 0, "Configurar clave y modelo no hace peticiones de chat")
    check(page.locator("#translation-language").input_value() == "en", "El idioma de destino queda en inglés")

    # 2. Glosario: añadir, editar, eliminar, importar y exportar.
    page.evaluate("() => document.querySelector('.glossary')?.scrollIntoView({ block: 'start' })")
    page.wait_for_timeout(250)
    check(glossary_count(page) == "Aún no hay términos en el glosario.", "El glosario empieza vacío")
    add_glossary_term(page, "niebla espesa", "thick fog", "En el puerto, bruma densa")
    check(len(glossary_items(page)) == 1 and "thick fog" in glossary_items(page)[0], "Se añade un término al glosario")
    check(glossary_count(page) == "1 término en el glosario.", "El contador del glosario refleja un término")
    add_glossary_term(page, "faro", "farol")
    check(len(glossary_items(page)) == 2, "Se añade un segundo término")
    page.locator('button[aria-label="Editar término faro"]').click()
    page.wait_for_timeout(200)
    check(page.locator("#glossary-target").input_value() == "farol", "Editar carga el término en el formulario")
    page.locator("#glossary-target").fill("lighthouse")
    page.get_by_role("button", name="Guardar cambios", exact=True).click()
    settle(page, 300)
    check(any("faro" in item and "lighthouse" in item for item in glossary_items(page)), "Editar un término actualiza la lista")
    page.locator('button[aria-label="Eliminar término faro"]').click()
    settle(page, 300)
    check(len(glossary_items(page)) == 1 and glossary_count(page) == "1 término en el glosario.", "Eliminar un término lo quita de la lista")

    import_glossary_file(page, "glosario.csv", "original,traduccion,notas\nfaro,lighthouse,\nniebla espesa,thick fog,En el puerto\n")
    check(len(glossary_items(page)) == 2, "Importar un CSV fusiona los términos nuevos y actualiza los existentes")
    check(any("lighthouse" in item for item in glossary_items(page)), "El CSV importado añade «faro → lighthouse»")

    # Sustituir el glosario con un JSON de un solo término y luego restaurar.
    page.locator(".glossary__replace input[type=checkbox]").check()
    import_glossary_file(page, "glosario.json", json.dumps([{"source": "faro", "target": "lighthouse"}]))
    check(len(glossary_items(page)) == 1 and glossary_count(page) == "1 término en el glosario.", "Importar con «sustituir» reemplaza el glosario completo")
    page.locator(".glossary__replace input[type=checkbox]").uncheck()
    import_glossary_file(page, "glosario.json", json.dumps([{"source": "niebla espesa", "target": "thick fog", "note": "En el puerto, bruma densa"}, {"source": "faro", "target": "lighthouse"}]))
    check(len(glossary_items(page)) == 2, "Importar un JSON vuelve a dejar los dos términos")
    check(any("bruma densa" in item for item in glossary_items(page)), "La nota del JSON se conserva en la lista")

    with page.expect_download(timeout=10000) as info:
        page.get_by_role("button", name="Exportar JSON").click()
    json_download = info.value
    json_text = Path(json_download.path()).read_text(encoding="utf-8")
    exported = json.loads(json_text)
    check(json_download.suggested_filename == "glosario-pliego.json", "Exportar JSON descarga «glosario-pliego.json»")
    check(len(exported) == 2 and any(item.get("source") == "niebla espesa" for item in exported), "El JSON exportado contiene los términos del glosario")
    settle(page, 200)
    with page.expect_download(timeout=10000) as info:
        page.get_by_role("button", name="Exportar CSV").click()
    csv_download = info.value
    csv_text = Path(csv_download.path()).read_text(encoding="utf-8")
    check(csv_download.suggested_filename == "glosario-pliego.csv" and "original,traduccion,notas" in csv_text, "Exportar CSV descarga el glosario con cabecera")
    check("niebla espesa,thick fog" in csv_text, "El CSV exportado contiene los términos")
    settle(page, 300)
    shot(page, "100-ajustes-glosario.png", anchor=".glossary", offset=120)

    # 3. Importar los libros de prueba.
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    import_files(page, ["cuaderno-de-faros.epub", "manual-de-taller.pdf", "escaneado.pdf"])
    check(page.locator(".shelf-section--all .book-card").count() == 3, "Se importan el EPUB, el PDF de taller y el PDF escaneado")

    # 4. EPUB: menú con Traducir y aviso de privacidad.
    open_book_from_library(page, "Cuaderno de faros")
    open_reader(page)
    wait_epub(page)
    check(select_epub_text(page, "niebla espesa"), "Se selecciona «niebla espesa» en el EPUB")
    wait_menu(page)
    labels = menu_labels(page)
    check(len(labels) == 8 and labels[-1] == "Traducir", f"El menú de selección ofrece «Traducir» junto a las siete acciones de anotación ({labels})")
    shot(page, "101-lector-menu-traducir.png")

    click_translate(page)
    page.wait_for_selector(".reader-tr__consent", timeout=6000)
    consent_text = page.locator(".reader-tr__consent").inner_text()
    check("OpenRouter" in consent_text and "proveedor del modelo" in consent_text, "El aviso de privacidad explica que el texto se envía a OpenRouter y al proveedor del modelo")
    check("nunca el libro completo" in consent_text, "El aviso aclara que nunca se envía el libro completo")
    shot(page, "102-traducir-consentimiento.png")
    page.locator(".reader-tr__consent").get_by_role("button", name="Cancelar", exact=True).click()
    sheet_detached(page)
    check(mock.chat_count == 0, "Cancelar el aviso de privacidad no envía nada a OpenRouter")

    # 5. Traducir la selección: carga, resultado y petición correcta.
    mock.script = [{"status": 200, "hold": True}]
    check(select_epub_text(page, "niebla espesa"), "Se vuelve a seleccionar el fragmento")
    wait_menu(page)
    click_translate(page)
    page.wait_for_selector(".reader-tr__consent", timeout=6000)
    page.locator(".reader-tr__remember input[type=checkbox]").check()
    page.locator(".reader-tr__consent").get_by_role("button", name="Enviar y traducir", exact=True).click()
    page.wait_for_selector(".reader-tr__loading", timeout=6000)
    check("Traduciendo" in page.locator(".reader-tr__loading").inner_text(), "Mientras llega la respuesta se muestra «Traduciendo…»")
    shot(page, "103-traducir-cargando.png")
    mock.release()
    page.wait_for_selector(".reader-tr__result", timeout=12000)
    quote = page.locator(".reader-tr__quote").inner_text()
    translation = page.locator(".reader-tr__translation").inner_text()
    check("niebla espesa" in quote, "El resultado muestra la cita original encima de la traducción")
    check("thick fog" in translation and "harbour" in translation, f"La traducción aparece en el panel ({translation[:60]}…)")
    check(page.locator(".reader-tr__chip--saved").count() == 0, "Una traducción recién pedida no lleva el distintivo de guardada")
    last = mock.last_chat()
    check(last is not None, "La traducción llama a POST /api/v1/chat/completions")
    if last:
        body, headers = last["body"], last["headers"]
        messages = body.get("messages") or []
        system = messages[0]["content"] if messages else ""
        user = messages[1]["content"] if len(messages) > 1 else ""
        check(headers.get("authorization") == f"Bearer {FAKE_KEY}", "La clave viaja solo como Authorization: Bearer")
        check(FAKE_KEY not in json.dumps(body), "La clave no va en el cuerpo de la petición")
        check(body.get("model") == MODEL, "La petición usa el modelo configurado en Ajustes")
        check("del Español al Inglés" in system and "Devuelve solo la traducción" in system, "El prompt de sistema fija idioma, reglas y salida sin comentarios")
        check("Idioma de origen: Español. Idioma de destino: Inglés." in user, "El prompt indica el idioma de origen y el de destino")
        check("Glosario obligatorio" in user and "«niebla espesa» → «thick fog»" in user, "El prompt incluye el glosario relevante con su nota")
        check("«faro» → «lighthouse»" not in user, "Solo se envía al modelo el glosario que aparece en el fragmento")
        check("<texto_a_traducir>niebla espesa</texto_a_traducir>" in user, "El texto va delimitado entre <texto_a_traducir> y </texto_a_traducir>")
    check(page.locator(".reader-tr__notice--glossary").count() == 0, "El modelo respetó el glosario: no se avisa de incumplimiento")
    shot(page, "104-traducir-resultado.png")

    # 6. Párrafo completo y vista bilingüe en el flujo del libro.
    mock.script = [{"status": 200, "hold": True}]
    page.locator(".reader-tr").get_by_role("radio", name="Párrafo", exact=True).click()
    page.wait_for_selector(".reader-tr__loading", timeout=6000)
    mock.release()
    page.wait_for_selector(".reader-tr__result", timeout=12000)
    paragraph_quote = page.locator(".reader-tr__quote").inner_text()
    check(
        "La costa amaneció cubierta por una niebla espesa" in paragraph_quote and "los pescadores más viejos" in paragraph_quote,
        "«Párrafo» traduce el párrafo completo que contiene la selección",
    )
    check(page.locator(".reader-tr__translation em").count() == 1, "El marcado permitido (<em>) se conserva en la traducción del párrafo")
    paragraph_user = (mock.last_chat() or {}).get("body", {}).get("messages", [{}, {}])[1].get("content", "")
    check("La costa amaneció cubierta por una niebla espesa" in paragraph_user and "rumor de la marea" in paragraph_user, "La petición del párrafo envía el párrafo entero")
    bilingual_switch = page.locator(".reader-tr__bilingual").get_by_role("switch", name="Traducción bilingüe")
    check(bilingual_switch.count() == 1 and bilingual_switch.get_attribute("aria-checked") == "false", "Tras traducir un párrafo se ofrece el interruptor «Traducción bilingüe»")
    bilingual_switch.click()
    page.wait_for_function(
        """() => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            return !!doc && doc.querySelectorAll('.pliego-bilingual-translation').length > 0;
        }""",
        timeout=12000,
    )
    bilingual = iframe_bilingual(page)
    check(bilingual["count"] == 1, "La vista bilingüe inserta la traducción bajo su párrafo en el flujo del libro")
    check("thick fog" in bilingual["text"] and "The coast dawned" in bilingual["text"], "La traducción bilingüe muestra el texto traducido")
    check(bilingual["label"] == "EN" and bilingual["after"] == "P", "La traducción lleva su etiqueta de idioma y va justo después del párrafo original")
    page.locator(".reader-tr__actions").get_by_role("button", name="Cerrar", exact=True).click()
    sheet_detached(page)
    page.wait_for_timeout(500)
    shot(page, "105-traducir-bilingue.png")

    # 7. Recargar (bóveda bloqueada): la traducción guardada sale sin nueva petición.
    page.reload(wait_until="networkidle")
    wait_epub(page)
    after_reload = iframe_bilingual(page)
    check(after_reload["count"] == 1, "La vista bilingüe se recuerda al reabrir el libro")
    before = mock.chat_count
    check(select_epub_text(page, "niebla espesa"), "Tras recargar se vuelve a seleccionar el mismo texto")
    wait_menu(page)
    click_translate(page)
    page.wait_for_selector(".reader-tr__result", timeout=10000)
    chip = page.locator(".reader-tr__chip--saved")
    check(chip.count() == 1 and "Guardada" in chip.inner_text(), "La traducción guardada se muestra al instante con el distintivo «Guardada»")
    check(mock.chat_count == before, "Reutilizar la traducción guardada no hace ninguna petición nueva")
    check("thick fog" in page.locator(".reader-tr__translation").inner_text(), "El texto de la traducción guardada es el mismo")
    shot(page, "106-traducir-guardada.png")
    page.locator(".reader-tr__actions").get_by_role("button", name="Cerrar", exact=True).click()
    sheet_detached(page)

    # 8. Desbloquear la bóveda para seguir traduciendo.
    unlock_vault(page)
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    open_book_from_library(page, "Cuaderno de faros")
    open_reader(page)
    wait_epub(page)

    # 9. 429 con Retry-After 1 → «Reintentando» y éxito.
    mock.script = [
        {"status": 429, "retry_after": 1, "message": "Rate limit exceeded: free-models-per-min."},
        {"status": 200},
    ]
    before = mock.chat_count
    check(select_epub_text(page, "cristal empañado"), "Se selecciona otra frase para probar los reintentos")
    wait_menu(page)
    click_translate(page)
    retry_seen = False
    try:
        page.wait_for_function(
            "() => (document.querySelector('.reader-tr__loading-title')?.textContent || '').includes('Reintentando')",
            timeout=8000,
        )
        retry_seen = True
    except Exception:
        retry_seen = False
    check(retry_seen, "Un 429 con Retry-After 1 muestra «Reintentando» antes de volver a intentarlo")
    if retry_seen:
        retry_text = page.locator(".reader-tr__loading").inner_text()
        check("OpenRouter pidió esperar 1 s" in retry_text, "El aviso de reintento explica la espera pedida por OpenRouter")
    shot(page, "107-traducir-reintento.png")
    page.wait_for_selector(".reader-tr__result", timeout=15000)
    check(mock.chat_count == before + 2, "Tras el 429 se reintenta una vez y se obtiene la traducción")
    page.locator(".reader-tr__actions").get_by_role("button", name="Cerrar", exact=True).click()
    sheet_detached(page)

    # 10. 429 con Retry-After 30 → error tipado, sin reintento automático.
    mock.script = [{"status": 429, "retry_after": 30, "message": "Rate limit exceeded: free-models-per-min."}]
    before = mock.chat_count
    check(select_epub_text(page, "peldaño de hierro"), "Se selecciona otra frase para el 429 largo")
    wait_menu(page)
    click_translate(page)
    page.wait_for_selector(".reader-tr__error", timeout=10000)
    error_text = page.locator(".reader-tr__error").inner_text()
    check("Límite alcanzado (429)" in error_text, "Un 429 largo se explica con el título «Límite alcanzado (429)»")
    check("OpenRouter pide esperar 30 s" in error_text, "El error indica la espera que pide OpenRouter (30 s)")
    check(page.locator(".reader-tr__error").get_by_role("button", name="Reintentar", exact=True).count() == 1, "El error ofrece «Reintentar»")
    check(mock.chat_count == before + 1, "Con una espera de 30 s no se reintenta automáticamente")
    shot(page, "108-traducir-error-429.png")
    close_sheet(page)

    # 11. Fallo de red → error con pista, y «Reintentar» funciona al volver la red.
    mock.reset()
    mock.network = True
    check(select_epub_text(page, "mecanismo girando"), "Se selecciona otra frase para el fallo de red")
    wait_menu(page)
    click_translate(page)
    page.wait_for_selector(".reader-tr__error", timeout=15000)
    network_text = page.locator(".reader-tr__error").inner_text()
    check("Fallo de red" in network_text and "conexión a Internet" in network_text, "Un fallo de red se explica con una pista de conexión")
    mock.network = False
    page.locator(".reader-tr__error").get_by_role("button", name="Reintentar", exact=True).click()
    page.wait_for_selector(".reader-tr__result", timeout=12000)
    check("thick fog" in page.locator(".reader-tr__translation").inner_text(), "«Reintentar» vuelve a pedir la traducción y la obtiene")
    page.locator(".reader-tr__actions").get_by_role("button", name="Cerrar", exact=True).click()
    sheet_detached(page)

    # 12. PDF: selección y párrafo desde la capa de texto.
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    open_book_from_library(page, "Manual de taller")
    open_reader(page)
    wait_pdf_ready(page)
    check(select_pdf_text(page, 1, "Manual de taller") != "", "Se selecciona texto de la capa de texto del PDF")
    wait_menu(page)
    check("Traducir" in menu_labels(page), "El menú del PDF también ofrece «Traducir»")
    click_translate(page)
    page.wait_for_selector(".reader-tr__result", timeout=12000)
    check(page.locator(".reader-tr__consent").count() == 0, "Con el consentimiento recordado en la sesión, el PDF ya no vuelve a preguntar")
    check("Workshop manual" in page.locator(".reader-tr__translation").inner_text(), "La selección del PDF se traduce")
    pdf_body = (mock.last_chat() or {}).get("body", {})
    check(pdf_body.get("model") == MODEL, "La traducción del PDF usa el modelo configurado")
    # Párrafo del PDF: un párrafo de dos líneas envueltas en la página 2.
    page.locator(".reader-tr__actions").get_by_role("button", name="Cerrar", exact=True).click()
    sheet_detached(page)
    page.locator(".pdf-bottom").get_by_role("button", name="Página siguiente").click()
    page.wait_for_selector('.pdf-page[data-page-number="2"] .textLayer span', timeout=12000)
    page.wait_for_timeout(900)
    selected = select_pdf_text(page, 2, "Cada mañana")
    check(bool(selected), "Se selecciona la primera línea de un párrafo de dos líneas en la página 2 del PDF")
    wait_menu(page)
    click_translate(page)
    page.wait_for_selector(".reader-tr__result", timeout=10000)
    check("Every morning" in page.locator(".reader-tr__translation").inner_text(), "La línea seleccionada del PDF se traduce como fragmento")
    check(page.locator(".reader-tr").get_by_role("radio", name="Párrafo", exact=True).count() == 1, "El panel del PDF ofrece «Fragmento» y «Párrafo» cuando el párrafo es mayor que la selección")
    page.locator(".reader-tr").get_by_role("radio", name="Párrafo", exact=True).click()
    page.wait_for_function(
        """() => !!document.querySelector('.reader-tr__result')
            && !document.querySelector('.reader-tr__loading')
            && (document.querySelector('.reader-tr__quote')?.textContent || '').includes('rumbo del viento')""",
        timeout=12000,
    )
    pdf_paragraph = " ".join(page.locator(".reader-tr__quote").inner_text().split())
    check(
        pdf_paragraph.startswith("Cada mañana, antes de abrir la puerta") and pdf_paragraph.endswith("rumbo del viento."),
        f"El párrafo del PDF une las dos líneas envueltas del mismo párrafo ({pdf_paragraph[:70]}…)",
    )
    check(
        "Capítulo 1" not in pdf_paragraph and "La brújula de latón" not in pdf_paragraph and "Desde la ventana" not in pdf_paragraph,
        "El párrafo del PDF no arrastra el titular ni los párrafos vecinos",
    )
    check("Every morning" in page.locator(".reader-tr__translation").inner_text(), "El párrafo completo del PDF se traduce")
    shot(page, "109-traducir-pdf.png")
    page.locator(".reader-tr__actions").get_by_role("button", name="Cerrar", exact=True).click()
    sheet_detached(page)
    check(page.locator(".reader-tr__bilingual").count() == 0, "El PDF no ofrece la vista bilingüe en el flujo (solo el panel)")

    # 13. Ficha: traducciones guardadas, borrar todas y borrado del libro.
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro", exact=True).click()
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(400)
    pdf_segments = [s for s in store_records(page, "translationSegments") if s.get("bookId")]
    pdf_book = next((b for b in store_records(page, "books") if b.get("title") == "Manual de taller"), None)
    check(pdf_book is not None, "El libro PDF está en IndexedDB")
    pdf_segments = [s for s in pdf_segments if pdf_book and s.get("bookId") == pdf_book.get("id")]
    check(len(pdf_segments) >= 2, f"Las traducciones del PDF se guardan en IndexedDB ({len(pdf_segments)})")
    check(page.locator(".detail-translations").count() == 1 and page.locator(".detail-translation").count() == len(pdf_segments), "La ficha del PDF lista sus traducciones guardadas")
    page.locator(".detail-translations").scroll_into_view_if_needed()
    page.wait_for_timeout(250)
    shot(page, "111-ficha-traducciones.png")
    # Borrar el libro elimina sus traducciones guardadas.
    remove_button = page.locator(".detail").get_by_role("button", name="Quitar de la biblioteca")
    remove_button.first.click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    dialog_text = page.locator("[role=dialog]").inner_text()
    check("traducciones guardadas" in dialog_text, "El diálogo de borrado avisa de que se pierden las traducciones guardadas")
    page.locator("[role=dialog]").get_by_role("button", name="Quitar libro", exact=True).click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=8000)
    settle(page, 400)
    remaining = [s for s in store_records(page, "translationSegments") if pdf_book and s.get("bookId") == pdf_book.get("id")]
    check(len(remaining) == 0, "Quitar el libro borra sus traducciones guardadas")

    # Ficha del EPUB: «Borrar todas» las traducciones guardadas.
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    open_book_from_library(page, "Cuaderno de faros")
    epub_book = next((b for b in store_records(page, "books") if b.get("title") == "Cuaderno de faros"), None)
    epub_segments = [s for s in store_records(page, "translationSegments") if epub_book and s.get("bookId") == epub_book.get("id")]
    check(len(epub_segments) >= 4, f"El EPUB guarda sus traducciones por segmento ({len(epub_segments)})")
    check(page.locator(".detail-translation").count() == len(epub_segments), "La ficha del EPUB lista todas las traducciones guardadas")
    row = page.locator(".detail-list__row", has_text="Traducciones guardadas")
    row_text = " ".join(row.first.inner_text().split()) if row.count() else ""
    check(row.count() == 1 and f"{len(epub_segments)} fragmentos" in row_text, f"La ficha muestra una fila con el número de traducciones guardadas ({row_text!r})")
    page.locator(".detail-translations").get_by_role("button", name="Borrar todas", exact=True).click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    page.locator("[role=dialog]").get_by_role("button", name="Borrar traducciones", exact=True).click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=8000)
    settle(page, 400)
    after_clear = [s for s in store_records(page, "translationSegments") if epub_book and s.get("bookId") == epub_book.get("id")]
    check(len(after_clear) == 0, "«Borrar todas» elimina las traducciones guardadas del libro")
    check(page.locator(".detail-translation").count() == 0, "La lista de traducciones queda vacía en la ficha")

    # 14. PDF escaneado: no hay texto que traducir.
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    open_book_from_library(page, "Recorte escaneado")
    open_reader(page)
    wait_pdf_ready(page)
    scanned_selected = select_pdf_text(page, 1, "a")
    check(scanned_selected == "", "El PDF escaneado no tiene capa de texto seleccionable")
    page.wait_for_timeout(500)
    check(page.locator(".reader-selmenu").count() == 0, "Sin texto no aparece el menú de selección ni «Traducir»")
    check(page.locator(".reader-selmenu button[aria-label=Traducir]").count() == 0, "El botón «Traducir» no aparece en un PDF escaneado")

    # 15. Sin clave: error que guía a Ajustes › Traducción.
    page.goto(f"{BASE_URL}#/settings/traduccion", wait_until="domcontentloaded")
    page.wait_for_selector(".openrouter-key", timeout=12000)
    settle(page, 250)
    page.locator(".openrouter-key__actions").get_by_role("button", name="Eliminar clave").click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    page.locator("[role=dialog]").get_by_role("button", name="Eliminar clave").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=8000)
    settle(page, 300)
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    open_book_from_library(page, "Cuaderno de faros")
    open_reader(page)
    wait_epub(page)
    before = mock.chat_count
    check(select_epub_text(page, "humo delgado"), "Se selecciona una frase con la clave ya eliminada")
    wait_menu(page)
    click_translate(page)
    page.wait_for_selector(".reader-tr__error", timeout=8000)
    no_key_text = page.locator(".reader-tr__error").inner_text()
    check("Sin clave de OpenRouter" in no_key_text and "Ajustes › Traducción" in no_key_text, "Sin clave, el error guía a Ajustes › Traducción")
    check(mock.chat_count == before, "Sin clave no se llama a OpenRouter")
    shot(page, "110-traducir-sin-clave.png")
    page.locator(".reader-tr__error").get_by_role("button", name="Abrir Ajustes › Traducción", exact=True).click()
    page.wait_for_selector(".openrouter-key", timeout=10000)
    check("#/settings/traduccion" in page.url, "«Abrir Ajustes › Traducción» lleva a la sección de ajustes")
    check(page.locator(".reader-sheet--translation").count() == 0, "La hoja de traducción se cierra al abrir ajustes")

    # 16. La clave y el texto de los libros nunca llegan a la consola.
    check(not any(FAKE_KEY in text for text in all_messages), "La clave no aparece en ningún mensaje de consola")
    check(not any("niebla espesa" in text for text in all_messages), "El texto seleccionado del libro no se registra en consola")
    check(FAKE_KEY not in page.content(), "La clave no está en el DOM")
    unexpected = unexpected_errors(errors)
    check(len(unexpected) == 0, f"Sin errores de consola en escritorio ({unexpected[:2]})")
    context.close()


def test_mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 ==")
    context = browser.new_context(
        viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True, locale="es-ES"
    )
    page = context.new_page()
    errors: list[dict[str, str]] = []
    all_messages: list[str] = []
    watch_errors(page, errors, all_messages)
    mock = MockOpenRouter()
    page.route("https://openrouter.ai/**", mock.handle)

    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    configure_openrouter(page, "en")
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    import_files(page, ["cuaderno-de-faros.epub"])
    open_book_from_library(page, "Cuaderno de faros")
    open_reader(page)
    wait_epub(page)

    check(select_epub_text(page, "niebla espesa"), "En móvil se selecciona texto del EPUB")
    wait_menu(page)
    menu_box = page.locator(".reader-selmenu").bounding_box()
    check(
        menu_box is not None
        and menu_box["x"] >= -1
        and menu_box["x"] + menu_box["width"] <= MOBILE["width"] + 1
        and menu_box["y"] >= 0
        and menu_box["y"] + menu_box["height"] <= MOBILE["height"] + 1,
        f"El menú con «Traducir» cabe en la pantalla del móvil ({menu_box})",
    )
    targets = page.evaluate(
        """() => Array.from(document.querySelectorAll('.reader-selmenu button')).map((b) => {
            const r = b.getBoundingClientRect();
            return { label: b.getAttribute('aria-label'), w: r.width, h: r.height };
        })"""
    )
    small = [t for t in targets if t["w"] < 44 or t["h"] < 44]
    check(len(targets) == 8 and len(small) == 0, f"Los ocho botones del menú son objetivos táctiles de al menos 44 px ({small})")
    overflow_x = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
    check(overflow_x <= 1, f"El menú de selección no desborda en horizontal en móvil ({overflow_x}px)")
    shot(page, "112-movil-menu-traducir.png")

    click_translate(page)
    page.wait_for_selector(".reader-tr__consent", timeout=6000)
    page.locator(".reader-tr__remember input[type=checkbox]").check()
    page.locator(".reader-tr__consent").get_by_role("button", name="Enviar y traducir", exact=True).click()
    page.wait_for_selector(".reader-tr__result", timeout=12000)
    sheet = page.locator(".reader-sheet__panel.reader-sheet--translation").evaluate(
        "el => el.getBoundingClientRect().toJSON()"
    )
    check(sheet["width"] <= MOBILE["width"] + 1 and sheet["bottom"] <= MOBILE["height"] + 1, "La hoja de traducción cabe en la pantalla como hoja inferior")
    check("thick fog" in page.locator(".reader-tr__translation").inner_text(), "En móvil se ve la traducción en el panel")
    overflow_x = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
    inner_overflow = page.locator(".reader-tr").evaluate("el => el.scrollWidth - el.clientWidth")
    check(overflow_x <= 1 and inner_overflow <= 1, f"La hoja de traducción no desborda en horizontal ({overflow_x}px / {inner_overflow}px)")
    actions = page.evaluate(
        """() => Array.from(document.querySelectorAll('.reader-tr__actions .btn')).map((b) => {
            const r = b.getBoundingClientRect();
            return { label: b.textContent.trim(), w: r.width, h: r.height };
        })"""
    )
    small_actions = [a for a in actions if a["h"] < 44]
    check(len(actions) >= 2 and len(small_actions) == 0, f"Las acciones del panel son táctiles de al menos 44 px de alto ({small_actions})")
    shot(page, "113-movil-traduccion.png")
    check(not any(FAKE_KEY in text for text in all_messages), "En móvil la clave no aparece en consola")
    unexpected = unexpected_errors(errors)
    check(len(unexpected) == 0, f"Sin errores de consola en móvil ({unexpected[:2]})")
    context.close()


def main() -> int:
    print(f"Pliego · E2E de traducción breve · {BASE_URL}")
    for name in ("cuaderno-de-faros.epub", "manual-de-taller.pdf", "escaneado.pdf"):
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
