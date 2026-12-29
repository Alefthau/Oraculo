#!/usr/bin/env python3
"""
Prueba E2E de la Fase 12: traducción completa de libros (cola persistente,
pausa/reanudación/cancelación, reintentos y EPUB traducido).

Recorre la compilación de producción servida bajo /Oraculo/ con Chromium
(Playwright para Python) e intercepta https://openrouter.ai/** con page.route
(simulando el servidor en la red, nunca dentro de la app) para comprobar:
  * ficha: botón «Traducir libro…», diálogo con estimación honesta
    (capítulos, bloques, caracteres, peticiones y tiempo), aviso de límites
    gratuitos, aviso de privacidad y confirmación obligatoria;
  * cola: el trabajo arranca, muestra «Capítulo X de N · Y %» y progreso,
    se pausa, se reanuda, reintenta un fallo de red con espera, se recarga la
    página a mitad (la bóveda se bloquea y el trabajo queda en pausa por
    cierre), se desbloquea la bóveda y se reanuda hasta completar;
  * un 429 con Retry-After 1 se espera y se reintenta; un 429 con espera
    desmesurada pausa el trabajo y avisa;
  * al completar se guarda un EPUB 3 traducido como libro nuevo enlazado al
    original (originalBookId, checksum, archivo en IndexedDB), aparece en la
    biblioteca con el distintivo «Traducido», la ficha muestra «Traducción
    de» y «Ediciones traducidas», y se abre en el lector EPUB con el texto
    traducido y su índice;
  * pantalla «Traducciones» con resumen, consumo de sesión y trabajos;
  * cancelar un segundo trabajo conserva lo traducido y luego se elimina;
  * eliminar el trabajo completado borra también el libro traducido;
  * móvil 390×844: diálogo, trabajo en curso, lector del EPUB traducido y
    pantalla «Traducciones» sin desbordamiento horizontal;
  * cero errores de consola (solo se permite el error de recurso de Chromium
    al abortar la red en la prueba de fallo de red).
Genera las capturas 130–144 en `capturas/`.

Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/full_translation.py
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

FAKE_KEY = "sk-or-v1-PRUEBA-TRADUCCION-COMPLETA-0123456789"
PASSWORD = "caballo-bateria-grapa"
MODEL = "openrouter/free"
OTHER_MODEL = "meta-llama/llama-3.1-8b-instruct:free"

MODELS: list[dict[str, Any]] = [
    {
        "id": MODEL,
        "name": "OpenRouter Free Router",
        "context_length": 32768,
        "pricing": {"prompt": "0", "completion": "0"},
    },
    {
        "id": OTHER_MODEL,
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

# Traducción simulada: palabras reconocibles para poder comprobar que el EPUB
# traducido lleva de verdad el texto traducido, sin tocar etiquetas ni atributos.
WORDS: list[tuple[str, str]] = [
    ("faro de tormenta", "storm lighthouse"),
    ("destello intermitente", "flashing beam"),
    ("carta de corrientes", "currents chart"),
    ("flechas de tinta roja", "red ink arrows"),
    ("farero", "lighthouse keeper"),
    ("faro", "lighthouse"),
    ("tormenta", "storm"),
    ("niebla", "fog"),
    ("costa", "coast"),
    ("cuaderno", "notebook"),
    ("puerto", "harbour"),
    ("noche", "night"),
    ("luz", "light"),
    ("luces", "lights"),
    ("marea", "tide"),
    ("viento", "wind"),
    ("agua", "water"),
    ("barcos", "ships"),
    ("barco", "ship"),
    ("mar", "sea"),
    ("gaviotas", "gulls"),
    ("cristal", "glass"),
    ("linterna", "lantern"),
    ("invierno", "winter"),
    ("silencio", "silence"),
    ("rocas", "rocks"),
    ("playa", "beach"),
    ("niños", "children"),
    ("vecinos", "neighbours"),
    ("cartas", "letters"),
    ("libros", "books"),
    ("cielo", "sky"),
    ("nubes", "clouds"),
    ("mapa", "map"),
    ("corrientes", "currents"),
    ("corriente", "current"),
    ("diario", "logbook"),
    ("lámpara", "lamp"),
    ("amanecer", "dawn"),
    ("anochecer", "dusk"),
    ("dirección", "direction"),
    ("palabra", "word"),
    ("fecha", "date"),
    ("norte", "north"),
    ("sur", "south"),
    ("aldea", "village"),
    ("pescadores", "fishermen"),
    ("escalera", "stairs"),
    ("aceite", "oil"),
    ("papeles", "papers"),
    ("correo", "mail"),
    ("torre", "tower"),
    ("horizonte", "horizon"),
    ("acantilado", "cliff"),
    ("acantilados", "cliffs"),
    ("muelle", "quay"),
    ("redes", "nets"),
    ("chimeneas", "chimneys"),
    ("humo", "smoke"),
    ("invierno", "winter"),
    ("nueva", "new"),
    ("segundos", "seconds"),
    ("horas", "hours"),
    ("siete", "seven"),
    ("sola", "only"),
    ("desayunar", "breakfast"),
    ("bandadas", "flocks"),
    ("olor", "smell"),
    ("sal", "salt"),
    ("color", "colour"),
    ("estaño", "tin"),
    ("lento", "slow"),
    ("referencia", "reference"),
    ("dormían", "slept"),
    ("miraban", "watched"),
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
    """Espera a que los avisos flotantes se retiren y la interfaz se asiente."""
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=8000)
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

def translate_source(source: str) -> str:
    """Traducción simulada determinista: prefijo EN y palabras cambiadas."""
    result = source
    for spanish, english in WORDS:
        result = re.sub(rf"\b{re.escape(spanish)}\b", english, result, flags=re.IGNORECASE)
    return result


def translation_for(body: dict[str, Any]) -> str:
    """Traduce cada párrafo de la tanda conservando el marcado y los saltos dobles."""
    messages = body.get("messages") or []
    user = ""
    for message in messages:
        if message.get("role") == "user":
            user = str(message.get("content") or "")
    match = re.search(r"<texto_a_traducir>([\s\S]*?)</texto_a_traducir>", user)
    source = match.group(1) if match else ""
    parts = [part.strip() for part in re.split(r"\n{2,}", source.strip()) if part.strip()]
    if not parts:
        return "EN: (empty)"
    return "\n\n".join(f"EN: {translate_source(part)}" for part in parts)


def chat_payload(content: str, model: str = MODEL) -> str:
    return json.dumps(
        {
            "id": "gen-traduccion-completa",
            "model": model,
            "choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 240, "completion_tokens": 180, "total_tokens": 420},
        }
    )


class MockOpenRouter:
    """Responde como el servidor de OpenRouter en la capa de red del navegador."""

    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.chat_bodies: list[dict[str, Any]] = []
        self.statuses: list[int] = []
        self.chat_count = 0
        self.script: list[dict[str, Any]] = []
        self.pending: dict[str, Any] | None = None

    def reset(self) -> None:
        self.script = []
        self.pending = None

    def handle(self, route: Route) -> None:
        request = route.request
        if request.method == "OPTIONS":
            route.fulfill(status=204, headers=CORS_HEADERS)
            return
        headers = {key.lower(): value for key, value in request.headers.items()}
        self.requests.append(
            {"url": request.url, "method": request.method, "headers": headers, "post_data": request.post_data}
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
            if step.get("abort"):
                self.statuses.append(0)
                route.abort("failed")
                return
            status = int(step.get("status", 200))
            self.statuses.append(status)
            if status == 200:
                content = step.get("content") or translation_for(body)
                if step.get("hold"):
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
        try:
            pending["route"].fulfill(
                status=200,
                headers={**CORS_HEADERS, "Content-Type": "application/json"},
                body=chat_payload(pending["content"]),
            )
        except Exception:
            # La petición ya se abortó (pausa o recarga): no hay nada que responder.
            pass

    def last_chat(self) -> dict[str, Any] | None:
        return self.chat_bodies[-1] if self.chat_bodies else None


# ------------------------------------------------------------ navegación ---

def wait_saved(page: Page) -> None:
    page.wait_for_function(
        """() => {
            const pill = document.querySelector('.openrouter-key__status .status-pill');
            return !!pill && pill.textContent.trim() === 'Clave guardada';
        }""",
        timeout=12000,
    )


def configure_openrouter(page: Page, language: str = "en") -> None:
    """Configura clave (con contraseña), modelo, idioma de destino y tamaño de bloque."""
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
    page.wait_for_timeout(200)
    page.locator("#translation-block-size").select_option("800")
    page.wait_for_timeout(300)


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
    page.wait_for_timeout(350)


def go_library(page: Page) -> None:
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    page.wait_for_timeout(300)


def open_reader(page: Page) -> None:
    page.locator(".detail__actions--primary button").first.click()
    page.wait_for_selector(".reader", timeout=10000)


def wait_epub(page: Page, phrase: str, timeout: int = 30000) -> None:
    page.wait_for_selector(".reader .reader-top", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    page.frame_locator(".reader__stage iframe").locator("body", has_text=phrase).wait_for(timeout=timeout)
    page.wait_for_timeout(600)


def open_reader_toc(page: Page) -> list[str]:
    page.locator(".reader-top").get_by_role("button", name="Índice", exact=True).click()
    page.wait_for_selector(".reader-toc__item", timeout=5000)
    page.wait_for_timeout(300)
    return [label.strip() for label in page.locator(".reader-toc__label").all_inner_texts()]


def reader_body_text(page: Page) -> str:
    return page.evaluate(
        """() => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            return doc && doc.body ? doc.body.innerText : '';
        }"""
    )


def open_translate_dialog(page: Page) -> None:
    page.locator(".detail__actions--primary").get_by_role("button", name="Traducir libro…", exact=True).click()
    page.wait_for_selector("[role=dialog] .translate-dialog, [role=dialog] .translate-dialog__error", timeout=15000)
    page.wait_for_timeout(350)


def dialog_facts(page: Page) -> dict[str, str]:
    return page.evaluate(
        """() => {
            const facts = {};
            document.querySelectorAll('.translate-dialog__facts div').forEach((row) => {
                const dt = row.querySelector('dt');
                const dd = row.querySelector('dd');
                if (dt && dd) facts[dt.textContent.trim()] = dd.textContent.trim();
            });
            return facts;
        }"""
    )


def confirm_start(page: Page, model: str | None = None) -> None:
    dialog = page.locator("[role=dialog]")
    if model is not None:
        dialog.locator("#translate-model").fill(model)
    dialog.locator(".translate-dialog__confirm input[type=checkbox]").check()
    dialog.get_by_role("button", name="Empezar traducción", exact=True).click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=10000)


def job_cards(page: Page, status: str | None = None) -> Any:
    selector = "[data-testid=job-card]" + (f"[data-job-status={status}]" if status else "")
    return page.locator(selector)


def wait_job_status(page: Page, status: str, timeout: int = 30000) -> None:
    page.wait_for_selector(f"[data-testid=job-card][data-job-status={status}]", timeout=timeout)


def job_text(page: Page) -> str:
    return " ".join(page.locator("[data-testid=job-card]").first.inner_text().split())


def confirm_dialog(page: Page, button_name: str) -> None:
    dialog = page.locator("[role=dialog]")
    dialog.wait_for(state="visible", timeout=5000)
    dialog.get_by_role("button", name=button_name, exact=True).click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=10000)
    page.wait_for_timeout(350)


def overflow_x(page: Page) -> float:
    return page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")


# ---------------------------------------------------------------- pruebas ---

def test_desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 · Traducción completa, cola y EPUB traducido ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES", accept_downloads=True)
    page = context.new_page()
    errors: list[dict[str, str]] = []
    all_messages: list[str] = []
    watch_errors(page, errors, all_messages)

    mock = MockOpenRouter()
    page.route("https://openrouter.ai/**", mock.handle)

    # 0. Datos limpios y CSP de producción.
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

    # 1. Clave, modelo, idioma de destino y tamaño de bloque (800 caracteres).
    configure_openrouter(page, "en")
    check(mock.chat_count == 0, "Configurar la clave y el modelo no envía nada a OpenRouter")
    check(page.locator("#translation-block-size").input_value() == "800", "El tamaño de bloque queda en 800 caracteres")

    # 2. Importar los libros de prueba.
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    import_files(page, ["cuaderno-de-faros.epub", "manual-de-taller.pdf", "escaneado.pdf"])
    check(page.locator(".shelf-section--all .book-card").count() == 3, "Se importan el EPUB, el PDF de taller y el PDF escaneado")

    # 3. Ficha: «Traducir libro…», estimación honesta, avisos y confirmación.
    open_book_from_library(page, "Cuaderno de faros")
    check(page.locator(".detail-jobs").count() == 1, "La ficha del libro muestra la sección «Traducción del libro completo»")
    check("Sin trabajos todavía" in page.locator(".detail-jobs").inner_text(), "Sin trabajos, el panel de la ficha lo explica")
    open_translate_dialog(page)
    facts = dialog_facts(page)
    dialog_text = " ".join(page.locator("[role=dialog]").inner_text().split())
    check("Traducir libro completo" in dialog_text, "El diálogo se titula «Traducir libro completo»")
    check(facts.get("Capítulos") == "4", f"La estimación muestra 4 capítulos ({facts.get('Capítulos')})")
    check(facts.get("Bloques de texto") == "23", f"La estimación muestra 23 bloques de texto ({facts.get('Bloques de texto')})")
    check(facts.get("Peticiones estimadas") == "7", f"La estimación muestra 7 peticiones ({facts.get('Peticiones estimadas')})")
    check(facts.get("Tiempo aproximado", "").endswith("min"), f"La estimación da un tiempo aproximado ({facts.get('Tiempo aproximado')})")
    check(int(facts.get("Caracteres", "0").replace(".", "").replace(",", "")) > 1000, f"La estimación cuenta los caracteres ({facts.get('Caracteres')})")
    check("Estimación aproximada" in dialog_text and "no inventa cifras de tokens" in dialog_text, "El diálogo explica que la estimación es aproximada y que no se inventan tokens")
    check("OpenRouter" in dialog_text and "proveedor del modelo" in dialog_text, "El aviso de privacidad dice que los fragmentos se envían a OpenRouter y al proveedor del modelo")
    check("Entiendo que el texto de «Cuaderno de faros» se enviará a OpenRouter" in dialog_text, "La confirmación explica qué texto se enviará y que la cola solo avanza con la app abierta")
    check("~50 peticiones al día" in dialog_text and "No hay gratuidad ilimitada" in dialog_text, "Se avisa de los límites gratuitos orientativos sin prometer gratuidad ilimitada")
    check(dialog_text.count("Cuaderno de faros") >= 2 and "Español → Inglés" in dialog_text, "El diálogo indica el libro y los idiomas de origen y destino")
    check(page.locator("[role=dialog] #translate-language").input_value() == "en", "El idioma de destino parte del configurado en Ajustes (inglés)")
    check(page.locator("[role=dialog] #translate-model").input_value() == MODEL, "El modelo parte del configurado en Ajustes")
    start_button = page.locator("[role=dialog]").get_by_role("button", name="Empezar traducción", exact=True)
    check(start_button.is_disabled(), "«Empezar traducción» está desactivado hasta confirmar")
    check(mock.chat_count == 0, "Abrir el diálogo y ver la estimación no envía nada a OpenRouter")
    shot(page, "130-dialogo-traduccion.png")

    # 4. Empezar: cola en marcha, progreso real, pausa y reanudación.
    #    Guion de respuestas: 1 OK · 2 retenida · 3 fallo de red · 4 OK · 5 retenida
    #    · 6 OK · 7 (429 con Retry-After 1) · 8-12 OK.
    mock.script = [
        {"status": 200},
        {"hold": True},
        {"abort": True},
        {"status": 200},
        {"hold": True},
        {"status": 200},
        {"status": 429, "retry_after": 1, "message": "Rate limit exceeded"},
        {"status": 200},
        {"status": 200},
        {"status": 200},
        {"status": 200},
        {"status": 200},
    ]
    confirm_start(page)
    page.wait_for_selector("[data-testid=job-card]", timeout=10000)
    page.wait_for_function(
        "() => (document.querySelector('[data-testid=job-card] [data-testid=job-progress]')?.textContent || '').includes('Capítulo')",
        timeout=15000,
    )
    page.wait_for_timeout(600)
    check(mock.chat_count >= 1, f"Confirmar y pulsar «Empezar traducción» crea el trabajo y llama a OpenRouter ({mock.chat_count} peticiones)")
    progress_running = page.locator("[data-testid=job-progress]").first.inner_text().strip()
    check(re.match(r"Capítulo 1 de 4 · \d+ %", progress_running) is not None, f"El progreso se muestra como «Capítulo X de N · Y %» ({progress_running})")
    check(page.locator("[data-testid=job-card]").first.get_attribute("data-job-status") == "running", "El trabajo aparece en marcha en la ficha")
    check("de 23 bloques" in page.locator("[data-testid=job-card]").first.inner_text(), "El trabajo indica los bloques traducidos sobre el total")
    page.locator(".detail-jobs").scroll_into_view_if_needed()
    page.wait_for_timeout(250)
    shot(page, "131-traduccion-en-curso.png")

    page.locator("[data-testid=job-card]").first.get_by_role("button", name="Pausar", exact=True).click()
    wait_job_status(page, "paused", timeout=15000)
    paused_text = job_text(page)
    check("En pausa" in paused_text and "Puedes reanudarla cuando quieras" in paused_text, "Pausar deja el trabajo en pausa con su motivo")
    check("Reanudar" in paused_text, "Un trabajo en pausa ofrece «Reanudar»")
    shot(page, "132-traduccion-pausada.png")

    page.locator("[data-testid=job-card]").first.get_by_role("button", name="Reanudar", exact=True).click()
    # El chat 3 es un fallo de red: la cola reintenta con espera y sigue con el 4.
    page.wait_for_function(
        "() => (document.querySelector('[data-testid=job-card]')?.getAttribute('data-job-status') || '') === 'running'",
        timeout=10000,
    )
    # 3: fallo de red · 4: reintento correcto (termina el capítulo 1) · 5: retenida.
    deadline = time.time() + 20
    while mock.chat_count < 5 and time.time() < deadline:
        page.wait_for_timeout(150)
    page.wait_for_timeout(500)
    check(mock.chat_count >= 5, f"Tras reanudar, la cola reintenta el fallo de red y continúa ({mock.chat_count} peticiones)")
    running_text = job_text(page)
    check("4 de 23 bloques" in running_text and "Capítulo 1 de 4" in running_text, f"El capítulo 1 queda terminado tras el reintento ({running_text[:120]}…)")
    check(mock.last_chat() is not None, "Las peticiones van a /chat/completions")
    last_headers = (mock.last_chat() or {}).get("headers", {})
    last_body = (mock.last_chat() or {}).get("body", {})
    check(last_headers.get("authorization") == f"Bearer {FAKE_KEY}", "La clave viaja solo en la cabecera Authorization")
    check(FAKE_KEY not in json.dumps(last_body), "La clave no va en el cuerpo de la petición")
    check("del Español al Inglés" in json.dumps(last_body, ensure_ascii=False), "La petición usa el prompt de la Fase 11 con los idiomas del trabajo")

    # 5. Recargar a mitad: la bóveda se bloquea y el trabajo queda en pausa por cierre.
    page.wait_for_function("() => true")
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".detail__title", timeout=10000)
    page.wait_for_selector("[data-testid=job-card][data-job-status=paused]", timeout=15000)
    page.wait_for_timeout(400)
    closed_text = job_text(page)
    check("Se pausó al cerrar la aplicación" in closed_text, "Tras recargar a mitad, el trabajo queda en pausa por cierre de la app")
    check("Capítulo 1 de 4 · 17 %" in closed_text and "4 de 23 bloques" in closed_text and "Reanudar" in closed_text, f"El progreso se conserva tras la recarga ({closed_text[:120]}…)")
    blocks_after_reload = store_records(page, "translationBlocks")
    done_after_reload = [b for b in blocks_after_reload if b.get("status") == "done"]
    check(len(done_after_reload) >= 4, f"Los bloques ya traducidos siguen guardados en IndexedDB ({len(done_after_reload)})")
    check(len(store_records(page, "translations")) >= 1, "El trabajo persiste en IndexedDB tras la recarga")
    shot(page, "133-traduccion-tras-recarga.png")

    # 6. Desbloquear la bóveda y reanudar hasta completar (con un 429 que se espera).
    unlock_vault(page)
    page.goto(BASE_URL + "#/", wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    open_book_from_library(page, "Cuaderno de faros")
    page.wait_for_selector("[data-testid=job-card][data-job-status=paused]", timeout=10000)
    page.locator("[data-testid=job-card]").first.get_by_role("button", name="Reanudar", exact=True).click()
    wait_job_status(page, "completed", timeout=40000)
    page.wait_for_timeout(500)
    completed_text = job_text(page)
    check("Completada" in completed_text and "100 %" in completed_text, "El trabajo termina en «Completada» con el 100 %")
    check("4 capítulos · 100 %" in completed_text, "El progreso final resume los capítulos traducidos")
    check("Abrir libro traducido" in completed_text and "Descargar texto" in completed_text, "Al completar se ofrece abrir el libro traducido y descargar el texto")
    check("10 peticiones · 2940 tokens (según la API)" in completed_text, "El trabajo muestra el consumo real: 10 peticiones guardadas y los tokens informados por la API")
    check("23 de 23 bloques" in completed_text, "Los 23 bloques quedan traducidos")
    check(mock.chat_count == 11, f"Se hicieron 11 peticiones en total (reintento de red y del 429 incluidos) ({mock.chat_count})")
    check(mock.statuses.count(429) == 1 and mock.statuses.count(0) == 1, f"El 429 y el fallo de red se reintentaron una vez cada uno ({mock.statuses})")
    shot(page, "134-traduccion-completada.png")

    # 7. El EPUB traducido queda guardado como libro nuevo enlazado al original.
    books = store_records(page, "books")
    original = next((b for b in books if b.get("title") == "Cuaderno de faros"), None)
    translated = next((b for b in books if b.get("title") == "Cuaderno de faros (Inglés)"), None)
    check(original is not None and translated is not None, "El libro traducido se guarda como un libro nuevo en la biblioteca")
    check(translated is not None and translated.get("originalBookId") == (original or {}).get("id"), "El libro traducido queda enlazado al original (originalBookId)")
    check(translated is not None and translated.get("format") == "epub" and translated.get("language") == "en", "El libro traducido es un EPUB en el idioma de destino")
    check(translated is not None and (translated.get("metadata") or {}).get("edition") == "Traducción automática", "El libro traducido se marca como edición de traducción automática")
    check(translated is not None and bool(translated.get("checksum")) and bool(translated.get("fileRef")), "El libro traducido guarda su checksum y su archivo")
    files = store_records(page, "files")
    translated_file = next((f for f in files if translated and f.get("id") == translated.get("fileRef")), None)
    check(translated_file is not None and translated_file.get("mimeType") == "application/epub+zip", "El archivo del EPUB traducido está en IndexedDB con su MIME de EPUB")
    check(translated_file is not None and translated_file.get("size", 0) > 2000, f"El EPUB traducido tiene contenido ({translated_file.get('size') if translated_file else 0} bytes)")
    jobs = store_records(page, "translations")
    completed_job = next((j for j in jobs if j.get("status") == "completed"), None)
    check(completed_job is not None and completed_job.get("outputBookId") == (translated or {}).get("id"), "El trabajo completado apunta al libro traducido que generó")
    check(completed_job is not None and completed_job.get("usage", {}).get("requests") == 10, f"El consumo del trabajo cuenta las peticiones reales con reintentos ({completed_job.get('usage', {}).get('requests') if completed_job else None})")
    check(completed_job is not None and completed_job.get("usage", {}).get("totalTokens") == 2940, f"El consumo suma los tokens que informó la API ({completed_job.get('usage', {}).get('totalTokens') if completed_job else None})")
    blocks = [b for b in store_records(page, "translationBlocks") if completed_job and b.get("jobId") == completed_job.get("id")]
    check(len(blocks) == 23 and all(b.get("status") == "done" for b in blocks), "Los 23 bloques del trabajo están traducidos en IndexedDB")
    check(all(str(b.get("translation", "")).startswith("EN: ") for b in blocks), "Cada bloque guarda su traducción")
    check(any("lighthouse" in str(b.get("translation", "")) for b in blocks), "La traducción conserva el vocabulario traducido (lighthouse)")

    # 8. Biblioteca: el libro traducido aparece con su distintivo.
    go_library(page)
    translated_card = page.locator(".shelf-section--all .book-card", has_text="Cuaderno de faros (Inglés)")
    check(translated_card.count() == 1, "La biblioteca muestra el libro traducido junto al original")
    check(translated_card.locator(".book-card__translated").count() == 1, "La portada del libro traducido lleva el distintivo «Traducido»")
    check("Traducido" in translated_card.locator(".book-card__translated").inner_text(), "El distintivo dice «Traducido»")
    shot(page, "135-biblioteca-traducido.png")

    # 9. Ficha del libro traducido: «Traducción de» enlaza con el original.
    open_book_from_library(page, "Cuaderno de faros (Inglés)")
    origin_text = " ".join(page.locator(".detail__origin").inner_text().split())
    check("Traducción de" in origin_text and "Cuaderno de faros" in origin_text, f"La ficha del libro traducido indica de qué libro viene ({origin_text})")
    check(page.locator(".detail__origin a").count() == 1, "«Traducción de» enlaza con el libro original")
    detail_text = " ".join(page.locator(".detail").inner_text().split())
    check("Traducción de" in detail_text and "Traducción al Inglés" in detail_text, "La ficha del libro traducido muestra su subtítulo y de qué original viene")
    check(page.locator(".detail__eyebrow").inner_text().count("Traducción") >= 1, "La ficha del libro traducido lleva el distintivo «Traducción»")
    shot(page, "136-ficha-traducido.png")

    # 10. Leer el EPUB traducido: abre en su portada; el índice lleva al capítulo 1.
    open_reader(page)
    page.wait_for_selector(".reader .reader-top", timeout=15000)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=30000)
    page.wait_for_timeout(800)
    toc = open_reader_toc(page)
    check(len(toc) == 4, f"El índice del EPUB traducido lista sus 4 capítulos ({toc})")
    check(all(label.startswith("EN: ") for label in toc), f"Los títulos del índice están traducidos ({toc[:2]})")
    check(any("lighthouse" in label or "light" in label for label in toc), "El índice usa el título traducido del primer capítulo")
    page.locator(".reader-toc__item").first.click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_epub(page, "EN: I.")
    body = reader_body_text(page)
    check("EN: I." in body and "lighthouse" in body, "El lector EPUB abre el libro traducido y muestra el texto traducido")
    check("EN: " in body and "fog" in body and "notebook" in body, "El texto traducido conserva el vocabulario traducido del original")
    check("La costa amaneció" not in body.split("\n")[0], "La primera línea del capítulo ya está traducida")
    shot(page, "137-lector-epub-traducido.png")
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro", exact=True).click()
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(300)

    # 11. Ficha del original: «Ediciones traducidas» y enlace al libro traducido.
    page.locator(".detail__origin a").click()
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(350)
    check(page.locator(".detail__title").inner_text().strip() == "Cuaderno de faros", "El enlace «Traducción de» lleva a la ficha del original")
    page.wait_for_selector(".detail-jobs__editions a", timeout=8000)
    page.wait_for_timeout(200)
    original_text = " ".join(page.locator(".detail").inner_text().split())
    check("ediciones traducidas" in original_text.lower() and "Cuaderno de faros (Inglés)" in original_text, "La ficha del original lista sus ediciones traducidas")
    editions = page.locator(".detail-jobs__editions a")
    check(editions.count() == 1 and "Cuaderno de faros (Inglés)" in editions.first.inner_text(), "La edición traducida enlaza con su ficha")

    # 12. Pantalla «Traducciones»: resumen, consumo y trabajos.
    page.goto(BASE_URL + "#/translations", wait_until="networkidle")
    page.wait_for_selector(".translations-screen", timeout=10000)
    page.wait_for_timeout(400)
    screen_text = " ".join(page.locator(".translations-screen").inner_text().split())
    check("Traducciones" in screen_text and "Trabajos" in screen_text, "La pantalla «Traducciones» muestra el resumen y los trabajos")
    check(page.locator("[data-testid=translations-completed]").inner_text().strip() == "1", "El resumen cuenta un trabajo completado")
    check(page.locator("[data-testid=translations-running]").inner_text().strip() == "0", "El resumen no cuenta trabajos en marcha cuando no los hay")
    check("Consumo de esta sesión" in screen_text and "No hay ninguna traducción ejecutándose" in screen_text, "El consumo de la sesión se muestra vacío cuando no hay nada en marcha")
    check("Límites gratuitos y privacidad" in screen_text and "~20 peticiones por minuto" in screen_text, "La pantalla explica los límites gratuitos y la privacidad")
    check(page.locator(".translations-screen [data-testid=job-card]").count() == 1, "La pantalla lista el trabajo completado")
    shot(page, "138-pantalla-traducciones.png")

    # 13. Segundo trabajo: cambiar de modelo, cancelar a mitad y comprobar que conserva lo traducido.
    go_library(page)
    open_book_from_library(page, "Cuaderno de faros")
    mock.script = [{"status": 200}, {"hold": True}, {"status": 200}, {"status": 200}, {"status": 200}, {"status": 200}, {"status": 200}, {"status": 200}]
    open_translate_dialog(page)
    check(page.locator("[role=dialog] .translate-dialog__warning--limit").count() == 0, "Con 7 peticiones no se avisa de superar el cupo diario")
    confirm_start(page, model=OTHER_MODEL)
    page.wait_for_function(
        "() => Array.from(document.querySelectorAll('[data-testid=job-card]')).some((c) => c.getAttribute('data-job-status') === 'running')",
        timeout=10000,
    )
    page.wait_for_function("() => Array.from(document.querySelectorAll('[data-testid=job-card] [data-testid=job-progress]')).some((p) => (p.textContent || '').includes('Capítulo 1 de 4 · 1'))", timeout=15000)
    page.wait_for_timeout(300)
    running_card = page.locator("[data-testid=job-card][data-job-status=running]").first
    running_card.get_by_role("button", name="Cancelar", exact=True).click()
    cancel_dialog_text = " ".join(page.locator("[role=dialog]").inner_text().split())
    check("¿Cancelar la traducción?" in cancel_dialog_text and "se conserva" in cancel_dialog_text, "Cancelar pide confirmación y explica que lo traducido se conserva")
    confirm_dialog(page, "Cancelar traducción")
    page.wait_for_selector("[data-testid=job-card][data-job-status=cancelled]", timeout=10000)
    page.wait_for_timeout(400)
    cancelled_card = page.locator("[data-testid=job-card][data-job-status=cancelled]").first
    cancelled_text = " ".join(cancelled_card.inner_text().split())
    check("Cancelada" in cancelled_text and "se conserva" in cancelled_text, "El trabajo cancelado queda como «Cancelada» y conserva lo traducido")
    check("Reanudar" in cancelled_text, "Un trabajo cancelado se puede reanudar después")
    cancelled_job = next((j for j in store_records(page, "translations") if j.get("status") == "cancelled"), None)
    cancelled_blocks = [b for b in store_records(page, "translationBlocks") if cancelled_job and b.get("jobId") == cancelled_job.get("id")]
    check(len([b for b in cancelled_blocks if b.get("status") == "done"]) >= 3, "Los bloques ya traducidos antes de cancelar siguen guardados")
    shot(page, "139-traduccion-cancelada.png")
    cancelled_card.get_by_role("button", name="Eliminar trabajo", exact=True).click()
    confirm_dialog(page, "Eliminar trabajo")
    page.wait_for_timeout(500)
    check(page.locator("[data-testid=job-card][data-job-status=cancelled]").count() == 0, "Eliminar el trabajo cancelado lo quita del panel")
    check(not any(j.get("status") == "cancelled" for j in store_records(page, "translations")), "El trabajo cancelado se borra de IndexedDB")

    # 14. Límite 429 con espera desmesurada: pausa automática con aviso.
    mock.script = [{"status": 429, "retry_after": 60, "message": "Rate limit exceeded: free-models-per-min"}]
    open_translate_dialog(page)
    confirm_start(page, model="modelo/limitado")
    page.wait_for_selector("[data-testid=job-card][data-job-status=paused]", timeout=15000)
    page.wait_for_timeout(500)
    limit_card = page.locator("[data-testid=job-card][data-job-status=paused]").first
    limit_text = " ".join(limit_card.inner_text().split())
    check("OpenRouter ha limitado las peticiones (429)" in limit_text, "Un 429 con espera desmesurada pausa el trabajo con un motivo claro")
    check("Último error:" in limit_text and "OpenRouter (429)" in limit_text, f"La tarjeta resume el error que provocó la pausa ({limit_text})")
    check(mock.chat_count == 14, f"No se insiste tras el 429: solo se hizo una petición para ese trabajo ({mock.chat_count})")
    check(page.locator("[data-testid=job-card]").first.get_by_role("button", name="Reanudar", exact=True).count() == 1, "El trabajo en pausa por límite se puede reanudar a mano")
    shot(page, "140-traduccion-limite-429.png", anchor=".detail-jobs", offset=150)
    limit_card.get_by_role("button", name="Eliminar trabajo", exact=True).click()
    confirm_dialog(page, "Eliminar trabajo")
    page.wait_for_timeout(400)
    check(page.locator("[data-testid=job-card][data-job-status=paused]").count() == 0, "El trabajo pausado por límite se puede eliminar")

    # 15. Eliminar el trabajo completado borra también el libro traducido.
    page.goto(BASE_URL + "#/translations", wait_until="networkidle")
    page.wait_for_selector(".translations-screen [data-testid=job-card]", timeout=10000)
    page.wait_for_timeout(300)
    page.locator("[data-testid=job-card][data-job-status=completed]").first.get_by_role("button", name="Eliminar trabajo", exact=True).click()
    discard_text = " ".join(page.locator("[role=dialog]").inner_text().split())
    check("¿Eliminar este trabajo de traducción?" in discard_text and "libro traducido" in discard_text, "Eliminar un trabajo completado avisa de que borrará el libro traducido")
    confirm_dialog(page, "Eliminar trabajo")
    page.wait_for_timeout(600)
    check(page.locator("[data-testid=job-card]").count() == 0, "El panel queda sin trabajos tras eliminar el completado")
    remaining_books = store_records(page, "books")
    check(not any(b.get("title") == "Cuaderno de faros (Inglés)" for b in remaining_books), "Eliminar el trabajo borra el libro traducido de la biblioteca")
    check(any(b.get("title") == "Cuaderno de faros" for b in remaining_books), "El libro original se conserva intacto")
    check(store_records(page, "translations") == [], "No quedan trabajos de traducción en IndexedDB")

    # 16. La clave y el texto de los libros nunca llegan a la consola.
    check(not any(FAKE_KEY in text for text in all_messages), "La clave no aparece en ningún mensaje de consola")
    check(not any("La costa amaneció" in text for text in all_messages), "El texto del libro no se registra en consola")
    check(FAKE_KEY not in page.content(), "La clave no está en el DOM")
    unexpected = unexpected_errors(errors)
    check(len(unexpected) == 0, f"Sin errores de consola en escritorio ({unexpected[:2]})")
    context.close()


def test_mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 ==")
    context = browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True, locale="es-ES")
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
    open_translate_dialog(page)
    dialog_box = page.locator("[role=dialog]").bounding_box()
    check(dialog_box is not None and dialog_box["x"] >= -1 and dialog_box["x"] + dialog_box["width"] <= MOBILE["width"] + 1, f"El diálogo de traducción cabe en la pantalla del móvil ({dialog_box})")
    check(overflow_x(page) <= 1, f"El diálogo no desborda en horizontal en móvil ({overflow_x(page)}px)")
    check("peticiones estimadas" in page.locator("[role=dialog]").inner_text().lower(), "En móvil se ve la estimación antes de empezar")
    shot(page, "141-movil-dialogo-traduccion.png")

    mock.script = [{"hold": True}, {"status": 200}, {"status": 200}, {"status": 200}, {"status": 200}, {"status": 200}, {"status": 200}, {"status": 200}]
    confirm_start(page)
    page.wait_for_selector("[data-testid=job-card][data-job-status=running]", timeout=10000)
    page.wait_for_timeout(500)
    card = page.locator("[data-testid=job-card]").first
    check("Capítulo 1 de 4" in card.inner_text(), "En móvil el trabajo muestra su progreso por capítulos")
    card.scroll_into_view_if_needed()
    page.wait_for_timeout(250)
    check(overflow_x(page) <= 1, f"La tarjeta del trabajo no desborda en horizontal ({overflow_x(page)}px)")
    shot(page, "142-movil-traduccion-en-curso.png")
    mock.release()
    wait_job_status(page, "completed", timeout=40000)
    page.wait_for_timeout(500)
    check("Abrir libro traducido" in job_text(page), "En móvil el trabajo termina y ofrece abrir el libro traducido")
    page.locator("[data-testid=job-card]").first.get_by_role("link", name="Abrir libro traducido").click()
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(350)
    check(page.locator(".detail__title").inner_text().strip() == "Cuaderno de faros (Inglés)", "En móvil se abre la ficha del libro traducido")
    check("Traducción de" in page.locator(".detail__origin").inner_text(), "La ficha del libro traducido indica su origen también en móvil")
    open_reader(page)
    page.wait_for_selector(".reader .reader-top", timeout=15000)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=30000)
    page.wait_for_timeout(800)
    open_reader_toc(page)
    page.locator(".reader-toc__item").first.click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    wait_epub(page, "EN: I.")
    body = reader_body_text(page)
    check("EN: I." in body and "lighthouse" in body, "En móvil el lector abre el EPUB traducido con el texto traducido")
    shot(page, "143-movil-lector-traducido.png")
    page.goto(BASE_URL + "#/translations", wait_until="networkidle")
    page.wait_for_selector(".translations-screen", timeout=10000)
    page.wait_for_timeout(400)
    check(page.locator("[data-testid=translations-completed]").inner_text().strip() == "1", "En móvil la pantalla «Traducciones» resume un trabajo completado")
    check(overflow_x(page) <= 1, f"La pantalla «Traducciones» no desborda en horizontal en móvil ({overflow_x(page)}px)")
    shot(page, "144-movil-traducciones.png")
    check(not any(FAKE_KEY in text for text in all_messages), "En móvil la clave no aparece en consola")
    unexpected = unexpected_errors(errors)
    check(len(unexpected) == 0, f"Sin errores de consola en móvil ({unexpected[:2]})")
    context.close()


def main() -> int:
    print(f"Pliego · E2E de traducción completa · {BASE_URL}")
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
