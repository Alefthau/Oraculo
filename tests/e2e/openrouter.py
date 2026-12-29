#!/usr/bin/env python3
"""
Prueba E2E de la Fase 10: OpenRouter en Ajustes › Traducción.
Recorre la compilación de producción servida bajo /Oraculo/ con Chromium
(Playwright para Python) e intercepta https://openrouter.ai/** con page.route
(simulando el servidor en la red, nunca dentro de la app) para comprobar:

  * el estado vacío, el campo de clave tipo password con mostrar/ocultar y los
    botones deshabilitados sin clave;
  * guardar la clave con contraseña de desbloqueo: se muestra «Clave guardada»
    y la clave completa no queda en el DOM, ni en localStorage ni en IndexedDB;
  * que el registro de la tabla `secrets` está cifrado y que al recargar la
    bóveda queda bloqueada, rechaza la contraseña incorrecta y desbloquea con
    la correcta;
  * cargar el catálogo real (GET /api/v1/models) con la cabecera Bearer, el
    router gratuito, la búsqueda, el filtro «Solo gratuitos» y elegir modelo;
  * la prueba de conexión real (POST /api/v1/chat/completions) con respuesta
    correcta y con errores tipados 401, 402, 429 (con Retry-After), 400 de
    modelo y fallo de red;
  * reemplazar, bloquear y eliminar la clave;
  * la CSP de producción (sin scripts en línea) y que la única conexión
    externa es a openrouter.ai;
  * el flujo móvil 390×844 con «no recordar» (clave solo en memoria) y sin
    desbordamiento horizontal;
  * cero errores de consola (solo se permite el error de recurso que Chromium
    registra al abortar la red en la prueba de fallo de red).

Genera las capturas 90–95 en `capturas/`.
Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/openrouter.py
Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, Route, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}

FAKE_KEY = "sk-or-v1-PRUEBA-FALSA-0123456789abcdef"
FAKE_KEY_2 = "sk-or-v1-SEGUNDA-PRUEBA-fedcba9876543210"
PASSWORD = "caballo-bateria-grapa"
WRONG_PASSWORD = "otra-contrasena-larga"
TEST_PROMPT = "Responde únicamente con la palabra: pong"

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
    {
        "id": "google/gemma-3-12b-it:free",
        "name": "Gemma 3 12B (free)",
        "context_length": 96000,
        "pricing": {"prompt": "0", "completion": "0"},
    },
    {
        "id": "anthropic/claude-sonnet-4",
        "name": "Claude Sonnet 4",
        "context_length": 200000,
        "pricing": {"prompt": "0.000003", "completion": "0.000015"},
    },
    {
        "id": "openai/gpt-4.1-mini",
        "name": "GPT-4.1 mini",
        "context_length": 1047576,
        "pricing": {"prompt": "0.0000004", "completion": "0.0000016"},
    },
]
FREE_COUNT = 3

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
    """Espera a que los avisos flotantes se retiren y la interfaz se asiente, y vuelve arriba."""
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=7000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    scroll_to_top(page)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str, anchor: str | None = None, offset: int = 110) -> Path:
    """Captura la ventana; si se indica un ancla, desplaza la página para dejarla visible."""
    settle(page)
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
        page.wait_for_timeout(200)
    page.wait_for_timeout(120)
    path = OUT / name
    page.screenshot(path=str(path), full_page=False)
    print(f"  captura  {path}")
    return path


def watch_errors(page: Page, bucket: list[dict[str, str]]) -> None:
    page.on("pageerror", lambda error: bucket.append({"text": f"pageerror: {error}", "url": ""}))

    def on_console(msg: Any) -> None:
        if msg.type == "error":
            location = msg.location or {}
            bucket.append({"text": msg.text, "url": str(location.get("url", ""))})

    page.on("console", on_console)


def unexpected_errors(bucket: list[dict[str, str]]) -> list[str]:
    """Errores que no sean el fallo de recurso de openrouter.ai provocado por route.abort."""
    result: list[str] = []
    for entry in bucket:
        text, url = entry["text"], entry["url"]
        allowed = (
            "Failed to load resource" in text and url.startswith("https://openrouter.ai")
        ) or ("ERR_FAILED" in text and url.startswith("https://openrouter.ai"))
        if not allowed:
            result.append(f"console.error: {text}")
    return result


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


def storage_dump(page: Page) -> dict[str, Any]:
    """Todo lo guardado en localStorage e IndexedDB (para buscar la clave en claro)."""
    return page.evaluate(
        """async () => {
            const local = {};
            for (let i = 0; i < localStorage.length; i += 1) {
                const key = localStorage.key(i);
                local[key] = localStorage.getItem(key);
            }
            const databases = (await indexedDB.databases?.()) || [{ name: 'folio' }];
            const dumps = {};
            for (const info of databases) {
                if (!info || !info.name) continue;
                const db = await new Promise((resolve, reject) => {
                    const request = indexedDB.open(info.name);
                    request.onsuccess = () => resolve(request.result);
                    request.onerror = () => reject(request.error);
                });
                const stores = {};
                for (const name of Array.from(db.objectStoreNames)) {
                    stores[name] = await new Promise((resolve) => {
                        const tx = db.transaction(name, 'readonly');
                        const request = tx.objectStore(name).getAll();
                        request.onsuccess = () => resolve(request.result);
                        request.onerror = () => resolve([]);
                    });
                }
                dumps[info.name] = stores;
                db.close();
            }
            return { local, dumps };
        }"""
    )


def secrets_records(page: Page) -> list[dict[str, Any]]:
    dump = storage_dump(page)
    return dump["dumps"].get("folio", {}).get("secrets", [])


def input_values(page: Page) -> list[str]:
    return page.evaluate(
        "() => Array.from(document.querySelectorAll('input, textarea')).map((el) => el.value || '')"
    )


class MockOpenRouter:
    """Responde como el servidor de OpenRouter en la capa de red del navegador."""

    def __init__(self) -> None:
        self.models_status = 200
        self.models_message = "Internal server error"
        self.chat_status = 200
        self.chat_message = ""
        self.network = False
        self.chat_model = "meta-llama/llama-3.1-8b-instruct:free"
        self.requests: list[dict[str, Any]] = []

    def reset_chat(self) -> None:
        self.chat_status = 200
        self.chat_message = ""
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
        if self.network:
            route.abort("failed")
            return
        if request.url.endswith("/models"):
            if self.models_status == 200:
                route.fulfill(
                    status=200,
                    headers={**CORS_HEADERS, "Content-Type": "application/json"},
                    body=json.dumps({"data": MODELS}),
                )
            else:
                route.fulfill(
                    status=self.models_status,
                    headers={**CORS_HEADERS, "Content-Type": "application/json"},
                    body=json.dumps({"error": {"message": self.models_message, "code": self.models_status}}),
                )
            return
        if request.url.endswith("/chat/completions"):
            if self.chat_status == 200:
                route.fulfill(
                    status=200,
                    headers={**CORS_HEADERS, "Content-Type": "application/json"},
                    body=json.dumps(
                        {
                            "id": "gen-prueba",
                            "model": self.chat_model,
                            "choices": [
                                {"message": {"role": "assistant", "content": "pong"}, "finish_reason": "stop"}
                            ],
                            "usage": {"prompt_tokens": 18, "completion_tokens": 1, "total_tokens": 19},
                        }
                    ),
                )
            else:
                extra = {"Retry-After": "30"} if self.chat_status == 429 else {}
                route.fulfill(
                    status=self.chat_status,
                    headers={**CORS_HEADERS, "Content-Type": "application/json", **extra},
                    body=json.dumps({"error": {"message": self.chat_message, "code": self.chat_status}}),
                )
            return
        route.abort("failed")

    def last(self, path_suffix: str, method: str = "POST") -> dict[str, Any] | None:
        for entry in reversed(self.requests):
            if entry["url"].endswith(path_suffix) and entry["method"] == method:
                return entry
        return None


def open_traduccion(page: Page) -> None:
    page.goto(f"{BASE_URL}#/settings/traduccion", wait_until="domcontentloaded")
    page.wait_for_selector(".openrouter", timeout=12000)
    page.wait_for_selector(".openrouter-key", timeout=8000)
    settle(page, 300)


def wait_saved(page: Page) -> None:
    page.wait_for_function(
        """() => {
            const pill = document.querySelector('.openrouter-key__status .status-pill');
            return !!pill && pill.textContent.trim() === 'Clave guardada';
        }""",
        timeout=12000,
    )


def wait_vault_status(page: Page, label: str) -> None:
    page.wait_for_function(
        """(expected) => {
            const pill = document.querySelector('.openrouter-key__status .status-pill');
            return !!pill && pill.textContent.trim() === expected;
        }""",
        arg=label,
        timeout=12000,
    )


def assert_no_key_anywhere(page: Page, key: str, label: str) -> None:
    content = page.content()
    values = input_values(page)
    dump = json.dumps(storage_dump(page), ensure_ascii=False)
    check(key not in content, f"{label}: la clave no está en el DOM")
    check(all(key not in value for value in values), f"{label}: la clave no está en ningún campo")
    check(key not in dump, f"{label}: la clave no está en claro en localStorage ni en IndexedDB")
    check("sk-or-v1" not in dump, f"{label}: tampoco hay ningún fragmento reconocible de la clave almacenado")


def test_desktop(browser: Any) -> None:
    print("\n== Escritorio 1440x900 ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[dict[str, str]] = []
    watch_errors(page, errors)
    external_hosts: set[str] = set()

    def on_request(request: Any) -> None:
        url = request.url
        if url.startswith("http") and "localhost:4173" not in url:
            host = url.split("/")[2]
            external_hosts.add(host)

    page.on("request", on_request)

    mock = MockOpenRouter()
    page.route("https://openrouter.ai/**", mock.handle)

    # 0. La CSP de producción está aplicada y no hay scripts en línea.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty__copy, .book-card", timeout=15000)
    csp = page.locator('meta[http-equiv="Content-Security-Policy"]').get_attribute("content") or ""
    check("default-src 'self'" in csp and "connect-src 'self'" in csp, "La CSP de producción está presente en la página")
    check(
        "connect-src 'self' blob: data: https: http:" in csp and "script-src 'self'" in csp and "'unsafe-eval'" not in csp,
        "La CSP permite catálogos OPDS por https/http, solo scripts propios y no permite eval",
    )
    check(page.locator("script:not([src])").count() == 0, "No hay scripts en línea (el tema se aplica desde theme-init.js)")
    check(page.locator('script[src*="theme-init.js"]').count() == 1, "theme-init.js se carga como archivo propio")

    # 1. Estado vacío de OpenRouter.
    open_traduccion(page)
    body = page.locator(".openrouter").inner_text()
    check("No configurada" in body, "Estado vacío: la clave figura como «No configurada»")
    check("Sin seleccionar" in body, "Estado vacío: el modelo figura como «Sin seleccionar»")
    key_input = page.locator("#openrouter-api-key")
    check(key_input.count() == 1 and key_input.get_attribute("type") == "password", "El campo de clave existe y es de tipo password")
    check(page.get_by_role("button", name="Guardar clave").is_disabled(), "«Guardar clave» está deshabilitado sin escribir nada")
    check(page.locator(".openrouter-test").get_by_role("button", name="Probar conexión").is_disabled(), "«Probar conexión» está deshabilitado sin clave")
    check(page.locator(".openrouter-model__browser").get_by_role("button", name="Cargar modelos").is_disabled(), "«Cargar modelos» está deshabilitado sin clave")
    check("Qué sale de tu dispositivo" in body and "no enviará un libro entero sin pedirte confirmación" in body, "El aviso de privacidad explica qué se envía a OpenRouter")
    check(len(mock.requests) == 0, "Sin clave, la app no ha hecho ninguna petición a OpenRouter")
    shot(page, "90-openrouter-vacio.png")

    # 2. Mostrar/ocultar y guardar la clave con contraseña.
    key_input.fill(FAKE_KEY)
    check(page.locator("#openrouter-vault-password").count() == 1, "Al recordar la clave se pide una contraseña de desbloqueo")
    page.locator(".openrouter-key__reveal").click()
    check(page.locator("#openrouter-api-key").get_attribute("type") == "text", "«Mostrar clave» enseña la clave escrita")
    check(page.locator("#openrouter-api-key").input_value() == FAKE_KEY, "La clave escrita se ve mientras se edita")
    page.locator(".openrouter-key__reveal").click()
    check(page.locator("#openrouter-api-key").get_attribute("type") == "password", "«Ocultar clave» vuelve a ocultarla")

    page.locator("#openrouter-vault-password").fill("corta")
    check(page.get_by_role("button", name="Guardar clave").is_disabled(), "Con una contraseña de menos de 8 caracteres no se puede guardar")
    page.locator("#openrouter-vault-password").fill(PASSWORD)
    check(page.get_by_role("button", name="Guardar clave").is_enabled(), "Con clave y contraseña válidas se habilita «Guardar clave»")
    page.get_by_role("button", name="Guardar clave").click()
    wait_saved(page)
    settle(page, 300)

    body = page.locator(".openrouter").inner_text()
    check("Clave guardada" in body, "Tras guardar se muestra «Clave guardada»")
    check(page.locator("#openrouter-api-key").count() == 0, "El formulario desaparece: la clave no se vuelve a mostrar")
    for label in ("Reemplazar", "Bloquear", "Eliminar clave"):
        check(page.locator(".openrouter-key__actions").get_by_role("button", name=label).count() == 1, f"Acción disponible: «{label}»")
    assert_no_key_anywhere(page, FAKE_KEY, "Tras guardar")
    records = secrets_records(page)
    secret_records = [r for r in records if r.get("kind") == "secret"]
    meta_records = [r for r in records if r.get("kind") == "meta"]
    check(len(secret_records) == 1 and secret_records[0].get("id") == "openrouter.apiKey", "IndexedDB tiene un único registro cifrado de la clave")
    check(bool(secret_records[0].get("iv")) and bool(secret_records[0].get("data")), "El registro guarda IV y texto cifrado, no la clave")
    check(len(meta_records) == 1 and meta_records[0].get("iterations") == 310000, "La bóveda guarda la sal y las 310.000 iteraciones de PBKDF2")
    check(page.locator(".openrouter-model__browser").get_by_role("button", name="Cargar modelos").is_enabled(), "Con la clave desbloqueada se habilita «Cargar modelos»")
    shot(page, "91-openrouter-clave-guardada.png", anchor=".openrouter-key", offset=130)

    # 3. Recargar: la bóveda queda bloqueada y pide contraseña.
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".openrouter-key", timeout=12000)
    wait_vault_status(page, "Clave guardada · bloqueada")
    check(page.locator("#openrouter-unlock-password").count() == 1, "Al recargar se pide la contraseña de desbloqueo")
    check(page.locator("#openrouter-api-key").count() == 0, "Bloqueada, no se ofrece la clave ni un campo con ella")
    check(FAKE_KEY not in page.content(), "Bloqueada, la clave sigue sin aparecer en el DOM")
    check(page.locator(".openrouter-test").get_by_role("button", name="Probar conexión").is_disabled(), "Bloqueada, «Probar conexión» está deshabilitado")
    assert_no_key_anywhere(page, FAKE_KEY, "Tras recargar")

    page.locator("#openrouter-unlock-password").fill(WRONG_PASSWORD)
    page.locator(".openrouter-key__unlock").get_by_role("button", name="Desbloquear").click()
    page.wait_for_selector(".openrouter-key .openrouter-alert--error", timeout=8000)
    check("Contraseña incorrecta" in page.locator(".openrouter-key .openrouter-alert--error").inner_text(), "Una contraseña incorrecta se rechaza con un mensaje claro")
    check("bloqueada" in page.locator(".openrouter-key__status .status-pill").inner_text(), "Tras fallar, la bóveda sigue bloqueada")

    page.locator("#openrouter-unlock-password").fill(PASSWORD)
    page.locator(".openrouter-key__unlock").get_by_role("button", name="Desbloquear").click()
    wait_saved(page)
    settle(page, 300)
    check(page.locator("#openrouter-unlock-password").count() == 0, "La contraseña correcta desbloquea la clave en esta sesión")
    assert_no_key_anywhere(page, FAKE_KEY, "Tras desbloquear")

    # 4. Catálogo de modelos real (interceptado en la red).
    page.locator(".openrouter-model__browser").get_by_role("button", name="Cargar modelos").click()
    page.wait_for_selector(".openrouter-model__list .openrouter-model", timeout=10000)
    settle(page, 300)
    models_request = mock.last("/api/v1/models", "GET")
    check(models_request is not None, "«Cargar modelos» llama a GET https://openrouter.ai/api/v1/models")
    if models_request:
        headers = models_request["headers"]
        check(models_request["url"] == "https://openrouter.ai/api/v1/models", "El catálogo se pide al punto de acceso oficial")
        check(headers.get("authorization") == f"Bearer {FAKE_KEY}", "La clave viaja solo como Authorization: Bearer")
        check(headers.get("http-referer") == "https://alefthau.github.io/Oraculo/", "Se envía la cabecera HTTP-Referer de la app")
        check(headers.get("x-title") == "Pliego", "Se envía la cabecera X-Title de la app")
        check(FAKE_KEY not in models_request["url"], "La clave no se pone en la URL")
        check(headers.get("content-type") is None, "El GET del catálogo no envía Content-Type")
    rows = page.locator(".openrouter-model__list .openrouter-model")
    check(rows.count() == len(MODELS), f"Se listan los {len(MODELS)} modelos devueltos por OpenRouter")
    router_row = page.locator('button[data-model-id="openrouter/free"]')
    check(router_row.count() == 1, "El router gratuito openrouter/free aparece destacado")
    check("Router gratuito" in router_row.inner_text(), "El router gratuito lleva su distintivo")
    check(page.locator(".openrouter-model__list .badge", has_text="Gratis").count() == FREE_COUNT, f"Se marcan los {FREE_COUNT} modelos gratuitos")
    check("por millón de tokens" in page.locator('button[data-model-id="anthropic/claude-sonnet-4"]').inner_text(), "Los modelos de pago muestran su precio orientativo")

    page.locator("#openrouter-model-search").fill("claude")
    page.wait_for_timeout(250)
    check(page.locator(".openrouter-model__list .openrouter-model").count() == 1, "La búsqueda filtra por nombre o ID")
    check("Claude Sonnet 4" in page.locator(".openrouter-model__list .openrouter-model").first.inner_text(), "El filtro «claude» deja Claude Sonnet 4")
    page.locator("#openrouter-model-search").fill("")
    page.wait_for_timeout(250)
    free_chip = page.locator(".openrouter-model__filters .chip")
    free_chip.click()
    page.wait_for_timeout(250)
    check(page.locator(".openrouter-model__list .openrouter-model").count() == FREE_COUNT, "El filtro «Solo gratuitos» deja solo los gratuitos")
    check(page.locator('button[data-model-id="anthropic/claude-sonnet-4"]').count() == 0, "Con «Solo gratuitos» desaparecen los de pago")
    free_chip.click()
    page.wait_for_timeout(250)

    router_row.click()
    settle(page, 300)
    check(page.locator(".openrouter-model__current-id").inner_text().strip() == "openrouter/free", "Elegir el router gratuito lo guarda como modelo")
    check("openrouter/free" in page.locator(".openrouter__status").inner_text(), "El estado de OpenRouter muestra el modelo elegido")
    check(router_row.get_attribute("aria-pressed") == "true", "El router gratuito queda marcado como elegido")
    shot(page, "92-openrouter-modelos.png", anchor=".openrouter-model-panel", offset=100)

    # 5. Prueba de conexión correcta.
    test_panel = page.locator(".openrouter-test")
    test_button = test_panel.get_by_role("button", name="Probar conexión")
    check(test_button.is_enabled(), "Con clave y modelo se habilita «Probar conexión»")
    mock.chat_model = "meta-llama/llama-3.1-8b-instruct:free"
    test_button.click()
    page.wait_for_selector(".openrouter-test .openrouter-result--success", timeout=10000)
    result_text = page.locator(".openrouter-test .openrouter-result--success").inner_text()
    check("Conexión correcta" in result_text, "La prueba correcta muestra «Conexión correcta»")
    check("pong" in result_text, "La respuesta de OpenRouter («pong») se muestra tal cual")
    check("meta-llama/llama-3.1-8b-instruct:free" in result_text, "Se muestra el modelo que respondió de verdad")
    check("19 tokens" in result_text, "Se muestran los tokens usados")
    check("Ningún texto de tus libros" in result_text, "La prueba recuerda que no se envía texto de los libros")
    chat_request = mock.last("/api/v1/chat/completions", "POST")
    check(chat_request is not None, "La prueba llama a POST https://openrouter.ai/api/v1/chat/completions")
    if chat_request:
        headers = chat_request["headers"]
        body_json = json.loads(chat_request["post_data"] or "{}")
        check(headers.get("authorization") == f"Bearer {FAKE_KEY}", "La prueba envía la clave como Bearer")
        check(headers.get("content-type") == "application/json", "La petición de chat es JSON")
        check(body_json.get("model") == "openrouter/free", "La petición usa el modelo elegido")
        check(body_json.get("stream") is False, "La petición pide una respuesta sin streaming")
        check(body_json.get("max_tokens") == 64 and body_json.get("temperature") == 0, "La petición es mínima: 64 tokens y temperatura 0")
        messages = body_json.get("messages") or []
        check(len(messages) == 1 and messages[0].get("content") == TEST_PROMPT, "Solo se envía la frase de prueba fija")
        check(FAKE_KEY not in (chat_request["post_data"] or ""), "La clave no va en el cuerpo de la petición")
    check("Correcta" in page.locator(".openrouter__status").inner_text(), "El estado de la conexión queda como correcta")
    shot(page, "93-openrouter-prueba-correcta.png", anchor=".openrouter-test", offset=110)

    # 6. Errores tipados de la prueba de conexión.
    error_title = page.locator(".openrouter-test .openrouter-result--error .openrouter-result__title")
    error_text = page.locator(".openrouter-test .openrouter-result--error .openrouter-result__text")
    error_meta = page.locator(".openrouter-test .openrouter-result--error .openrouter-result__meta")

    mock.chat_status = 401
    mock.chat_message = "No auth credentials found"
    test_button.click()
    error_title.filter(has_text="Clave inválida (401)").wait_for(timeout=10000)
    check("401" in error_title.inner_text(), "Error 401: se muestra «Clave inválida (401)»")
    check("No auth credentials found" in error_text.inner_text(), "Error 401: se muestra el mensaje de OpenRouter")
    check("invalid-key" in error_meta.inner_text() and "HTTP 401" in error_meta.inner_text(), "Error 401: se muestra el código y el estado HTTP")

    mock.chat_status = 402
    mock.chat_message = "Insufficient credits. Add more using https://openrouter.ai/settings/credits"
    test_button.click()
    error_title.filter(has_text="Saldo insuficiente (402)").wait_for(timeout=10000)
    check("Saldo insuficiente (402)" in error_title.inner_text(), "Error 402: se muestra «Saldo insuficiente (402)»")
    check("Insufficient credits" in error_text.inner_text(), "Error 402: se muestra el mensaje de OpenRouter")

    mock.chat_status = 429
    mock.chat_message = "Rate limit exceeded: free-models-per-min."
    test_button.click()
    error_title.filter(has_text="Límite alcanzado (429)").wait_for(timeout=10000)
    check("Límite alcanzado (429)" in error_title.inner_text(), "Error 429: se muestra «Límite alcanzado (429)»")
    check("Rate limit exceeded" in error_text.inner_text(), "Error 429: se muestra el mensaje de OpenRouter")
    check("30 s" in error_text.inner_text(), "Error 429: se indica lo que informa la cabecera Retry-After (30 s)")
    check("rate-limit" in error_meta.inner_text() and "HTTP 429" in error_meta.inner_text(), "Error 429: se muestra el código y el estado HTTP")
    shot(page, "94-openrouter-prueba-error.png", anchor=".openrouter-test", offset=110)

    mock.chat_status = 400
    mock.chat_message = "openrouter/free is not a valid model ID"
    test_button.click()
    error_title.filter(has_text="Modelo no disponible").wait_for(timeout=10000)
    check("Modelo no disponible" in error_title.inner_text(), "Error 400 de modelo: se muestra «Modelo no disponible»")
    check("is not a valid model ID" in error_text.inner_text(), "Error 400 de modelo: se muestra el mensaje de OpenRouter")

    mock.reset_chat()
    mock.network = True
    test_button.click()
    error_title.filter(has_text="Fallo de red").wait_for(timeout=12000)
    check("Fallo de red" in error_title.inner_text(), "Fallo de red: se muestra «Fallo de red»")
    check("conectar con OpenRouter" in error_text.inner_text(), "Fallo de red: se explica que no se pudo conectar")
    network_errors = [entry for entry in errors if "ERR_FAILED" in entry["text"] or "Failed to load resource" in entry["text"]]
    check(len(network_errors) >= 1, "El fallo de red fue real: Chromium registró el recurso abortado")
    mock.reset_chat()

    # La prueba siguiente vuelve a funcionar: no queda ningún estado simulado.
    test_button.click()
    page.wait_for_selector(".openrouter-test .openrouter-result--success", timeout=10000)
    check("Conexión correcta" in page.locator(".openrouter-test .openrouter-result--success").inner_text(), "Tras un error, una nueva prueba correcta vuelve a funcionar")

    # 7. Reemplazar la clave.
    before_records = [r for r in secrets_records(page) if r.get("kind") == "secret"]
    page.locator(".openrouter-key__actions").get_by_role("button", name="Reemplazar").click()
    page.wait_for_selector("#openrouter-api-key", timeout=6000)
    check(page.locator("#openrouter-api-key").input_value() == "", "«Reemplazar» abre un campo vacío: nunca rellena la clave actual")
    check(page.locator("#openrouter-vault-password").count() == 0, "Con la bóveda desbloqueada no se vuelve a pedir la contraseña")
    page.locator("#openrouter-api-key").fill(FAKE_KEY_2)
    page.locator(".openrouter-key__form").get_by_role("button", name="Guardar nueva clave").click()
    wait_saved(page)
    settle(page, 300)
    assert_no_key_anywhere(page, FAKE_KEY_2, "Tras reemplazar")
    assert_no_key_anywhere(page, FAKE_KEY, "Tras reemplazar (clave antigua)")
    after_records = [r for r in secrets_records(page) if r.get("kind") == "secret"]
    check(len(after_records) == 1, "Sigue habiendo un único registro cifrado tras reemplazar")
    check(after_records and before_records and after_records[0].get("data") != before_records[0].get("data"), "El texto cifrado cambia al reemplazar la clave")
    check(after_records and before_records and after_records[0].get("iv") != before_records[0].get("iv"), "Se usa un IV nuevo al cifrar la clave nueva")

    test_button.click()
    page.wait_for_selector(".openrouter-test .openrouter-result--success", timeout=10000)
    replaced_request = mock.last("/api/v1/chat/completions", "POST")
    check(
        replaced_request is not None and replaced_request["headers"].get("authorization") == f"Bearer {FAKE_KEY_2}",
        "Tras reemplazar, las peticiones usan la clave nueva",
    )

    # 8. Bloquear y eliminar la clave.
    page.locator(".openrouter-key__actions").get_by_role("button", name="Bloquear").click()
    wait_vault_status(page, "Clave guardada · bloqueada")
    check(page.locator("#openrouter-unlock-password").count() == 1, "«Bloquear» vuelve a pedir la contraseña")
    check(page.locator(".openrouter-test").get_by_role("button", name="Probar conexión").is_disabled(), "Bloqueada, no se puede probar la conexión")

    page.locator(".openrouter-key__actions").get_by_role("button", name="Eliminar clave").click()
    dialog = page.locator("[role=dialog]")
    dialog.wait_for(timeout=6000)
    check("¿Eliminar la clave de OpenRouter?" in dialog.inner_text(), "Eliminar pide confirmación")
    dialog.get_by_role("button", name="Eliminar clave").click()
    wait_vault_status(page, "No configurada")
    settle(page, 300)
    check(len(secrets_records(page)) == 0, "Al eliminar la clave se borran el secreto cifrado y la contraseña de la bóveda")
    check("No configurada" in page.locator(".openrouter__status").inner_text(), "El estado vuelve a «No configurada»")
    check(page.locator(".openrouter-test").get_by_role("button", name="Probar conexión").is_disabled(), "Sin clave, «Probar conexión» vuelve a estar deshabilitado")
    check(page.locator(".openrouter-model__current-id").inner_text().strip() == "openrouter/free", "Eliminar la clave no borra el modelo elegido")
    assert_no_key_anywhere(page, FAKE_KEY_2, "Tras eliminar")

    # 9. Seguridad global de la sesión.
    check(external_hosts == {"openrouter.ai"}, f"La única conexión externa de toda la sesión fue openrouter.ai ({sorted(external_hosts)})")
    unexpected = unexpected_errors(errors)
    check(len(unexpected) == 0, f"Sin errores de consola en escritorio ({len(unexpected)} detectados)")
    for entry in unexpected[:10]:
        print("     ", entry)
    context.close()


def test_mobile(browser: Any) -> None:
    print("\n== Móvil 390x844 ==")
    context = browser.new_context(viewport=MOBILE, device_scale_factor=1, is_mobile=True, has_touch=True, locale="es-ES")
    page = context.new_page()
    errors: list[dict[str, str]] = []
    watch_errors(page, errors)
    mock = MockOpenRouter()
    page.route("https://openrouter.ai/**", mock.handle)

    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty__copy, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty__copy, .book-card", timeout=15000)

    open_traduccion(page)
    check(page.locator("#openrouter-api-key").count() == 1, "Móvil: el campo de clave está disponible")
    check(page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 1, "Móvil: el estado vacío de OpenRouter no desborda en horizontal")

    # «No recordar»: la clave solo vive en memoria.
    page.get_by_role("switch", name="Recordar en este dispositivo (cifrada)").click()
    page.wait_for_timeout(200)
    check(page.locator("#openrouter-vault-password").count() == 0, "Móvil: al desactivar «Recordar» no se pide contraseña")
    page.locator("#openrouter-api-key").fill(FAKE_KEY)
    page.get_by_role("button", name="Guardar clave").click()
    wait_vault_status(page, "Clave en memoria")
    settle(page, 300)
    body = page.locator(".openrouter").inner_text()
    check("Clave en memoria" in body and "hasta que cierres o recargues" in body, "Móvil: «no recordar» guarda la clave solo en memoria")
    check(len(secrets_records(page)) == 0, "Móvil: con «no recordar» no se escribe nada en IndexedDB")
    assert_no_key_anywhere(page, FAKE_KEY, "Móvil, clave en memoria")

    # Catálogo y modelo con la clave en memoria.
    page.locator(".openrouter-model__browser").get_by_role("button", name="Cargar modelos").click()
    page.wait_for_selector(".openrouter-model__list .openrouter-model", timeout=10000)
    settle(page, 300)
    check(page.locator(".openrouter-model__list .openrouter-model").count() == len(MODELS), "Móvil: se carga el catálogo de modelos")
    page.locator('button[data-model-id="openrouter/free"]').click()
    settle(page, 300)
    check(page.locator(".openrouter-model__current-id").inner_text().strip() == "openrouter/free", "Móvil: se elige el router gratuito")
    check(page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 1, "Móvil: la lista de modelos no desborda en horizontal")

    # Prueba de conexión en móvil.
    page.locator(".openrouter-test").get_by_role("button", name="Probar conexión").click()
    page.wait_for_selector(".openrouter-test .openrouter-result--success", timeout=10000)
    check("Conexión correcta" in page.locator(".openrouter-test .openrouter-result--success").inner_text(), "Móvil: la prueba de conexión funciona")
    check(page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 1, "Móvil: el resultado de la prueba no desborda en horizontal")
    shot(page, "95-movil-openrouter.png", anchor=".openrouter-test", offset=90)

    # Al recargar, la clave en memoria desaparece y el modelo sigue guardado.
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".openrouter-key", timeout=12000)
    wait_vault_status(page, "No configurada")
    check(page.locator("#openrouter-api-key").count() == 1, "Móvil: tras recargar, la clave en memoria se pierde y se pide de nuevo")
    check("openrouter/free" in page.locator(".openrouter__status").inner_text(), "Móvil: el modelo elegido sigue guardado tras recargar")
    check(FAKE_KEY not in page.content(), "Móvil: la clave en memoria no reaparece tras recargar")

    unexpected = unexpected_errors(errors)
    check(len(unexpected) == 0, f"Sin errores de consola en móvil ({len(unexpected)} detectados)")
    for entry in unexpected[:10]:
        print("     ", entry)
    context.close()


def main() -> int:
    chromium_path = os.environ.get("FOLIO_CHROMIUM")
    if not chromium_path and Path("/usr/bin/chromium").exists():
        chromium_path = "/usr/bin/chromium"
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=True,
            executable_path=chromium_path,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        try:
            test_desktop(browser)
            test_mobile(browser)
        finally:
            browser.close()
    print("=" * 30)
    print(f"Comprobaciones superadas: {len(passed)}")
    print(f"Comprobaciones fallidas:  {len(failures)}")
    print(f"Capturas en: {OUT}")
    if failures:
        print("Fallos:")
        for failure in failures:
            print(f"  - {failure}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
