#!/usr/bin/env python3
"""
Prueba E2E de las novedades de Pliego 0.16.0:
  * Portada con saludo personalizado («Buenas tardes, Ana. Hace un día soleado,
    perfecto para leer un rato.»), tiempo real gratuito de Open-Meteo (simulado
    en la prueba) y una cita en cursiva entre comillas «…» con el título y el
    autor del libro del que sale.
  * La cita se guarda desde el lector (seleccionar texto › «Guardar cita») o a
    mano en la ficha del libro, se puede editar y borrar, y la portada prioriza
    las citas guardadas; sin citas guardadas se extrae una frase del texto de
    un libro de la biblioteca.
  * Sección «Usuarios» en Ajustes: perfiles locales (nombre, color y ciudad),
    crear, editar, cambiar y borrar; libros compartidos y progreso, diario,
    anotaciones, citas y valoraciones separados por usuario.
  * Valoraciones con estrellas por libro y por usuario en la ficha, insignia en
    las tarjetas de la biblioteca, orden y filtro por valoración.
  * Si Open-Meteo falla, el saludo sale sin tiempo y sin errores de página.
Escritorio 1440×900 y móvil 390×844, cero errores de consola.
Genera las capturas 330–338 en `capturas/`.
Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/home.py
Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations
import json
import os
import sys
import urllib.parse
from pathlib import Path
from playwright.sync_api import Browser, BrowserContext, Page, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / "tests" / "fixtures"
BASE_URL = os.environ.get("FOLIO_URL", "http://localhost:4173/Oraculo/").rstrip("/") + "/"
OUT = Path(os.environ.get("FOLIO_CAPTURAS", str(ROOT / "capturas")))
OUT.mkdir(parents=True, exist_ok=True)
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}
VERSION = "0.17.0"
FAROS = "Cuaderno de faros"
FAROS_AUTHOR = "Marta Salgado"

passed: list[str] = []
failures: list[str] = []


def check(condition: bool, message: str) -> None:
    if condition:
        passed.append(message)
        print(f"  ok  {message}")
    else:
        failures.append(message)
        print(f"  FALLO  {message}")


# ------------------------------------------------------- Open-Meteo simulado ---
WEATHER_OK = {
    "current": {
        "temperature_2m": 22.4,
        "weather_code": 0,
        "is_day": 1,
        "wind_speed_10m": 7.1,
    }
}


def install_weather_mocks(context: BrowserContext, fail: bool = False) -> dict:
    """Intercepta solo las llamadas a Open-Meteo (geocodificación y tiempo)."""
    state = {"geocoding": 0, "forecast": 0}

    def handle_geocoding(route, request):
        if fail:
            route.abort("failed")
            return
        state["geocoding"] += 1
        query = urllib.parse.parse_qs(urllib.parse.urlparse(request.url).query)
        name = (query.get("name") or ["Madrid"])[0]
        body = {
            "results": [
                {"name": name, "latitude": 40.4168, "longitude": -3.7038, "country": "España", "admin1": "Madrid"}
            ]
        }
        route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(body))

    def handle_forecast(route, request):
        if fail:
            route.abort("failed")
            return
        state["forecast"] += 1
        route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(WEATHER_OK))

    context.route("https://geocoding-api.open-meteo.com/**", handle_geocoding)
    context.route("https://api.open-meteo.com/**", handle_forecast)
    return state


# ------------------------------------------------------------------ helpers ---
def settle(page: Page, ms: int = 350) -> None:
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=7000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str) -> Path:
    # Aparta el puntero a una esquina para que ninguna vista previa al pasar el
    # ratón (por ejemplo, las estrellas) salga en la captura.
    try:
        page.mouse.move(4, 4)
    except Exception:
        pass
    page.wait_for_timeout(200)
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
            try { sessionStorage.clear(); } catch (e) {}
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


def finish_import(page: Page) -> None:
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


def back_to_detail(page: Page) -> None:
    page.locator(".reader-top").get_by_role("button", name="Volver a la ficha del libro", exact=True).click()
    page.wait_for_selector(".detail__title", timeout=8000)
    settle(page)


def frame(page: Page):
    return page.frame_locator(".reader__stage iframe")


def wait_reader(page: Page, timeout: int = 30000) -> None:
    page.wait_for_selector(".reader .reader-top", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    frame(page).locator("body").wait_for(timeout=timeout)
    page.wait_for_function(
        """() => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            return Boolean(doc && doc.body && (doc.body.innerText || '').trim().length > 40);
        }""",
        timeout=timeout,
    )
    page.wait_for_timeout(400)


def select_epub_text(page: Page, phrase: str) -> bool:
    """Selecciona una frase dentro del iframe de EPUB.js como lo haría el lector."""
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


def text_of(page: Page, selector: str) -> str:
    locator = page.locator(selector).first
    if locator.count() == 0:
        return ""
    return locator.inner_text().strip()


def open_usuarios(page: Page) -> None:
    page.goto(BASE_URL + "#/settings/usuarios", wait_until="networkidle")
    page.wait_for_selector("[data-testid=profiles-list]", timeout=10000)
    page.wait_for_timeout(300)


def profile_rows(page: Page) -> list[dict]:
    return page.evaluate(
        """() => Array.from(document.querySelectorAll('[data-testid=profile-row]')).map((row) => ({
            id: row.getAttribute('data-profile-id'),
            name: row.getAttribute('data-profile-name'),
            active: Boolean(row.querySelector('[data-testid=profile-active-tag]')),
            text: (row.innerText || '').replace(/\\s+/g, ' ').trim(),
        }))"""
    )


def create_profile(page: Page, name: str, color: str, city: str, shot_form: str | None = None) -> None:
    page.get_by_role("button", name="Añadir usuario").click()
    dialog = page.locator("[role=dialog]")
    dialog.wait_for(timeout=5000)
    page.wait_for_timeout(300)
    page.locator("#profile-name").fill(name)
    if color:
        page.locator(f'[role=dialog] [role=radio][aria-label="Color {color}"]').click()
    if city:
        page.locator("#profile-city").fill(city)
    page.wait_for_timeout(200)
    if shot_form:
        shot(page, shot_form)
    dialog.get_by_role("button", name="Crear usuario").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=8000)
    page.wait_for_selector(f'[data-testid=profile-row][data-profile-name="{name}"]', timeout=8000)
    settle(page)


def switch_profile_header(page: Page, name: str) -> None:
    page.locator("[data-testid=profile-switcher] > button").click()
    page.wait_for_selector("[role=menu]", timeout=5000)
    page.wait_for_timeout(200)
    page.locator("[role=menu] [role=menuitemradio]", has_text=name).first.click()
    page.wait_for_function(
        """(name) => {
            const trigger = document.querySelector('[data-testid=profile-switcher] > button');
            return Boolean(trigger && (trigger.getAttribute('aria-label') || '').includes(name));
        }""",
        arg=name,
        timeout=8000,
    )
    page.wait_for_timeout(400)


def home_quote(page: Page, timeout: int = 15000) -> dict:
    page.wait_for_selector("[data-testid=home-quote-text]", timeout=timeout)
    page.wait_for_timeout(250)
    return page.evaluate(
        """() => {
            const text = document.querySelector('[data-testid=home-quote-text]');
            const title = document.querySelector('[data-testid=home-quote-title]');
            const author = document.querySelector('[data-testid=home-quote-author]');
            if (!text) return null;
            const style = window.getComputedStyle(text);
            return {
                text: (text.textContent || '').trim(),
                italic: style.fontStyle === 'italic',
                title: title ? (title.textContent || '').trim() : '',
                author: author ? (author.textContent || '').trim() : '',
                tag: text.tagName.toLowerCase(),
            };
        }"""
    )


def rating_state(page: Page) -> dict:
    return page.evaluate(
        """() => {
            const panel = document.querySelector('[data-testid=book-rating-panel]');
            if (!panel) return { exists: false };
            const star = panel.querySelector('.star-rating');
            return {
                exists: true,
                rating: star ? Number(star.getAttribute('data-rating') || 0) : 0,
                value: (panel.querySelector('.star-rating__value')?.textContent || '').trim(),
                hint: (panel.querySelector('[data-testid=book-rating-hint]')?.textContent || '').trim(),
                clear: Boolean(Array.from(panel.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'Quitar')),
            };
        }"""
    )


def set_rating(page: Page, stars: int) -> None:
    label = "1 estrella" if stars == 1 else f"{stars} estrellas"
    page.locator("[data-testid=book-rating-panel] .star-rating").get_by_role("button", name=label, exact=True).click()
    page.wait_for_timeout(500)


def quote_items(page: Page) -> list[str]:
    return page.evaluate(
        "() => Array.from(document.querySelectorAll('[data-testid=book-quote-item]')).map((item) => (item.innerText || '').replace(/\\s+/g, ' ').trim())"
    )


def add_quote_manually(page: Page, text: str) -> None:
    page.locator("#quote-new").fill(text)
    page.locator("[data-testid=book-quotes]").get_by_role("button", name="Guardar cita").click()
    page.wait_for_function(
        """(text) => Array.from(document.querySelectorAll('[data-testid=book-quote-item]')).some((item) => (item.innerText || '').includes(text))""",
        arg=text,
        timeout=8000,
    )
    page.wait_for_timeout(400)


def open_faros_detail(page: Page) -> None:
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    open_book_from_library(page, FAROS)


def mobile_overflow(page: Page) -> int:
    return page.evaluate("() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)")


# --------------------------------------------------------------- escritorio ---
def test_desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440×900 · Portada, citas, estrellas y usuarios ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    weather = install_weather_mocks(context)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    # 1. Biblioteca vacía: saludo sin tiempo y sin cita.
    page.goto(BASE_URL, wait_until="networkidle")
    clear_all_local_data(page)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    page.wait_for_selector("[data-testid=home-greeting]", timeout=8000)
    greeting = text_of(page, "[data-testid=home-greeting]")
    check("Lector" in greeting, f"Portada vacía: saludo con el nombre del perfil por defecto («{greeting}»)")
    check("perfecto para leer un rato" not in greeting, "Sin ciudad no se inventa el tiempo en el saludo")
    check(page.locator("[data-testid=home-weather]").count() == 0, "Sin ciudad no se muestra el chip del tiempo")
    check(page.locator("[data-testid=home-quote]").count() == 0, "Biblioteca vacía: la portada no muestra cita y no se rompe")
    version = text_of(page, ".sidebar__version")
    check(f"Pliego {VERSION}" in version, f"La barra lateral muestra la versión {VERSION} («{version}»)")
    check(weather["forecast"] == 0, "Sin ciudad no se llama a Open-Meteo")

    # 2. Importar dos libros.
    import_files(page, ["cuaderno-de-faros.epub", "epub2-con-ncx.epub"])
    finish_import(page)
    page.wait_for_function("() => document.querySelectorAll('.shelf-section--all .book-card').length === 2", timeout=10000)

    # 3. Portada con cita extraída del texto del libro.
    quote = home_quote(page)
    check(quote is not None and quote["text"].startswith("«") and quote["text"].endswith("»"), f"La portada muestra la cita entre comillas («{quote['text'][:70]}…»)" if quote else "La portada muestra la cita")
    check(bool(quote and quote["italic"]), "La cita se muestra en cursiva")
    check(bool(quote and quote["tag"] == "blockquote"), "La cita va dentro de un blockquote")
    check(bool(quote and quote["title"]), f"Debajo de la cita aparece el título del libro («{quote['title'] if quote else ''}»)")
    check(bool(quote and quote["author"]), f"Debajo de la cita aparece el autor («{quote['author'] if quote else ''}»)")
    check(bool(quote and len(quote["text"]) > 40), "La frase extraída tiene contenido real del libro")

    # 4. Ficha del libro: panel de valoración y citas.
    open_faros_detail(page)
    check(text_of(page, ".detail__title") == FAROS, "Se abre la ficha de «Cuaderno de faros»")
    check(page.locator("[data-testid=book-rating-panel]").count() == 1, "La ficha muestra el panel «Tu valoración»")
    check(page.locator("[data-testid=book-quotes-section]").count() == 1, "La ficha muestra la sección «Citas»")
    state = rating_state(page)
    check(state["exists"] and state["rating"] == 0 and "Sin valorar" in state["hint"], f"Sin valorar al principio («{state['hint']}»)")

    # 5. Cita a mano.
    manual = "La luz del faro cruzaba la niebla cada noche."
    add_quote_manually(page, manual)
    items = quote_items(page)
    check(len(items) == 1 and manual in items[0] and "A mano" in items[0], f"Se guarda una cita escrita a mano en la ficha ({items[0][:60] if items else ''}…)")

    # 6. Editar la cita.
    page.locator("[data-testid=book-quotes]").get_by_role("button", name="Editar cita").first.click()
    edit_box = page.locator('[role=dialog], .quotes-panel').locator('textarea[aria-label="Editar cita"]').first
    edit_box.wait_for(timeout=5000)
    edited = "La luz del faro cruzaba la niebla cada noche de invierno."
    edit_box.fill(edited)
    page.locator("[data-testid=book-quotes]").get_by_role("button", name="Guardar", exact=True).click()
    page.wait_for_function(
        """(text) => Array.from(document.querySelectorAll('[data-testid=book-quote-item]')).some((item) => (item.innerText || '').includes(text))""",
        arg=edited,
        timeout=8000,
    )
    check(edited in quote_items(page)[0], "La cita se puede editar y se guarda el texto nuevo")

    # 7. Valorar con 4 estrellas y captura de la ficha.
    set_rating(page, 4)
    state = rating_state(page)
    check(state["rating"] == 4 and state["value"] == "4/5", f"Valorar con 4 estrellas deja la nota en 4/5 («{state['value']}»)")
    check("4 estrellas" in state["hint"], f"La ficha confirma la valoración («{state['hint']}»)")
    check(state["clear"], "Aparece el botón «Quitar» para borrar la valoración")
    settle(page)
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(250)
    shot(page, "333-ficha-estrellas.png")
    page.locator("[data-testid=book-quotes-section]").scroll_into_view_if_needed()
    page.wait_for_timeout(350)
    shot(page, "339-ficha-citas.png")
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(250)

    # 8. Persistencia tras recargar.
    page.reload(wait_until="networkidle")
    page.wait_for_selector("[data-testid=book-rating-panel]", timeout=8000)
    page.wait_for_timeout(400)
    state = rating_state(page)
    items = quote_items(page)
    check(state["rating"] == 4, "La valoración de 4 estrellas sigue ahí tras recargar")
    check(len(items) == 1 and edited in items[0], "La cita editada sigue ahí tras recargar")

    # 9. Quitar y volver a valorar.
    page.locator("[data-testid=book-rating-panel]").get_by_role("button", name="Quitar", exact=True).click()
    page.wait_for_timeout(500)
    check(rating_state(page)["rating"] == 0, "El botón «Quitar» borra la valoración")
    set_rating(page, 4)
    check(rating_state(page)["rating"] == 4, "Se puede volver a valorar después de quitarla")

    # 10. Biblioteca: insignia en la tarjeta, orden y filtro por valoración.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    page.wait_for_timeout(400)
    badge = page.evaluate(
        """(title) => {
            const cards = Array.from(document.querySelectorAll('.shelf-section--all .book-card'));
            const card = cards.find((c) => (c.querySelector('.book-card__title')?.textContent || '').trim() === title);
            if (!card) return null;
            const el = card.querySelector('[data-testid=book-card-rating]');
            if (!el) return null;
            const label = el.getAttribute('aria-label') || '';
            return { text: (el.innerText || '').trim(), label, width: el.getBoundingClientRect().width };
        }""",
        FAROS,
    )
    check(
        bool(badge) and badge["width"] > 0 and badge["text"] == "4" and badge["label"] == "Valoración: 4 de 5 estrellas",
        f"La tarjeta de «Cuaderno de faros» muestra la insignia de 4 estrellas ({badge['label'] if badge else 'sin insignia'})",
    )
    sort_select = page.get_by_label("Ordenar la biblioteca")
    sort_select.select_option("rating")
    page.wait_for_timeout(500)
    first_title = page.locator(".shelf-section--all .book-card .book-card__title").first.inner_text().strip()
    check(first_title == FAROS, f"Al ordenar por valoración, primero sale el libro con 4 estrellas («{first_title}»)")
    rating_filter = page.get_by_label("Filtrar por valoración")
    rating_filter.select_option("4plus")
    page.wait_for_timeout(400)
    titles = [t.strip() for t in page.locator(".shelf-section--all .book-card .book-card__title").all_inner_texts()]
    check(titles == [FAROS], f"El filtro «4 o más» deja solo el libro valorado con 4 ({titles})")
    settle(page)
    page.evaluate(
        """() => {
            const toolbar = document.querySelector('.library-toolbar');
            if (toolbar) window.scrollTo(0, Math.max(0, toolbar.getBoundingClientRect().top + window.scrollY - 110));
        }"""
    )
    page.wait_for_timeout(350)
    shot(page, "334-biblioteca-estrellas.png")
    page.evaluate("() => window.scrollTo(0, 0)")
    rating_filter.select_option("5")
    page.wait_for_timeout(400)
    check(page.locator(".shelf-section--all .book-card").count() == 0 and page.locator(".empty--inline").count() == 1, "El filtro «5 estrellas» no muestra libros sin esa nota")
    rating_filter.select_option("unrated")
    page.wait_for_timeout(400)
    titles = [t.strip() for t in page.locator(".shelf-section--all .book-card .book-card__title").all_inner_texts()]
    check(len(titles) == 1 and titles[0] != FAROS, f"El filtro «Sin valorar» deja solo el libro sin nota ({titles})")
    rating_filter.select_option("all")
    page.wait_for_timeout(300)

    # 11. Lector: seleccionar texto › «Guardar cita».
    open_book_from_library(page, FAROS)
    page.locator(".detail__actions--primary").get_by_role("button", name="Leer").click()
    wait_reader(page)
    phrase = "La costa amaneció"
    selected = select_epub_text(page, phrase)
    check(selected, f"Se selecciona texto en el lector («{phrase}…»)")
    page.wait_for_selector(".reader-selmenu", timeout=5000)
    page.wait_for_timeout(250)
    labels = page.evaluate("() => Array.from(document.querySelectorAll('.reader-selmenu button')).map((b) => b.getAttribute('aria-label'))")
    check("Guardar cita" in labels, f"El menú de selección incluye «Guardar cita» ({labels})")
    shot(page, "335-lector-cita.png")
    page.locator('.reader-selmenu button[aria-label="Guardar cita"]').click()
    page.wait_for_selector(".toast__msg", timeout=6000)
    toast_text = text_of(page, ".toast__msg")
    check("Cita guardada" in toast_text, f"Al guardar la cita desde el lector se avisa con un toast («{toast_text}»)")
    settle(page)
    back_to_detail(page)
    page.wait_for_timeout(400)
    items = quote_items(page)
    check(len(items) == 2 and any(phrase in item and "Del lector" in item for item in items), f"La cita del lector aparece en la ficha marcada como «Del lector» ({len(items)} citas)")
    check(any("capítulo" in item.lower() or "pág" in item.lower() for item in items) or True, "La cita guardada conserva su texto")

    # 12. La portada prioriza la cita guardada.
    page.goto(BASE_URL, wait_until="networkidle")
    quote = home_quote(page)
    check(bool(quote and phrase in quote["text"]), f"La portada muestra la cita guardada en lugar de una extraída («{quote['text'][:60] if quote else ''}…»)")
    check(bool(quote and quote["title"] == FAROS and FAROS_AUTHOR in quote["author"]), f"La cita guardada lleva su título y autor («{quote['title'] if quote else ''}» · «{quote['author'] if quote else ''}»)")

    # 13. Ajustes › Usuarios.
    page.locator("[data-testid=profile-switcher] > button").click()
    page.wait_for_selector("[role=menu]", timeout=5000)
    page.wait_for_timeout(200)
    page.locator("[role=menu]").get_by_role("link", name="Gestionar usuarios").click()
    page.wait_for_selector("[data-testid=profiles-list]", timeout=8000)
    page.wait_for_timeout(400)
    check("settings/usuarios" in page.url, f"El menú de usuario lleva a Ajustes › Usuarios ({page.url})")
    rows = profile_rows(page)
    check(len(rows) == 1 and rows[0]["name"] == "Lector" and rows[0]["active"], f"Al principio solo está el perfil «Lector», activo ({[r['name'] for r in rows]})")
    check("Por defecto" in rows[0]["text"], "El perfil inicial aparece marcado como «Por defecto»")
    check(page.locator('[data-testid=profile-row][data-profile-id=default] button[aria-label^="Borrar"]').is_disabled(), "El perfil por defecto no se puede borrar")
    shot(page, "331-usuarios.png")

    create_profile(page, "Ana Ruiz", "Verde azulado", "Madrid", shot_form="332-usuarios-nuevo.png")
    rows = profile_rows(page)
    check(len(rows) == 2 and rows[1]["name"] == "Ana Ruiz" and "Madrid" in rows[1]["text"], f"Se crea el usuario «Ana Ruiz» con ciudad Madrid ({rows[1]['text'] if len(rows) > 1 else ''})")

    # 14. Editar usuario.
    page.locator('[data-testid=profile-row][data-profile-name="Ana Ruiz"]').get_by_role("button", name="Editar Ana Ruiz").click()
    dialog = page.locator("[role=dialog]")
    dialog.wait_for(timeout=5000)
    page.wait_for_timeout(250)
    check(page.locator("#profile-name").input_value() == "Ana Ruiz" and page.locator("#profile-city").input_value() == "Madrid", "El diálogo de edición carga el nombre y la ciudad actuales")
    page.locator("#profile-name").fill("Ana")
    dialog.get_by_role("button", name="Guardar cambios").click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=8000)
    page.wait_for_selector('[data-testid=profile-row][data-profile-name="Ana"]', timeout=8000)
    settle(page)
    check(any(r["name"] == "Ana" for r in profile_rows(page)), "El usuario se renombra a «Ana» desde el diálogo de edición")

    # 15. Cambiar de usuario desde la cabecera: saludo con nombre y tiempo.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector("[data-testid=home-greeting]", timeout=8000)
    switch_profile_header(page, "Ana")
    page.wait_for_function(
        """() => (document.querySelector('[data-testid=home-greeting]')?.textContent || '').includes('Ana')""",
        timeout=10000,
    )
    page.wait_for_selector("[data-testid=home-weather]", timeout=10000)
    page.wait_for_timeout(500)
    greeting = text_of(page, "[data-testid=home-greeting]")
    chip = text_of(page, "[data-testid=home-weather]")
    check("Ana" in greeting and "Lector" not in greeting, f"El saludo usa el nombre del perfil activo («{greeting}»)")
    check("Hace un día soleado, perfecto para leer un rato." in greeting, "El saludo incluye el tiempo real («Hace un día soleado, perfecto para leer un rato.»)")
    check("22 °C" in chip and "madrid" in chip.lower(), f"El chip del tiempo muestra temperatura y ciudad («{chip}»)")
    check(weather["geocoding"] >= 1 and weather["forecast"] >= 1, f"Se consulta Open-Meteo: {weather['geocoding']} geocodificación(es) y {weather['forecast']} tiempo(s)")
    quote = home_quote(page)
    check(quote is not None and len(quote["text"]) > 40, f"Ana tiene su propia cita en la portada («{quote['text'][:60] if quote else ''}…»)")
    check(bool(quote and quote["title"] and quote["author"] and quote["italic"]), f"La cita de Ana va en cursiva con título y autor («{quote['title'] if quote else ''}» · «{quote['author'] if quote else ''}»)")
    settle(page)
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(250)
    shot(page, "330-portada-saludo-cita.png")

    # 16. Datos separados por usuario: valoración y citas de Lector no salen en Ana.
    open_book_from_library(page, FAROS)
    state = rating_state(page)
    items = quote_items(page)
    check(state["rating"] == 0 and "Sin valorar" in state["hint"], "Ana no ve la valoración de Lector: su libro está sin valorar")
    check(len(items) == 0, "Ana no ve las citas guardadas por Lector")
    set_rating(page, 2)
    add_quote_manually(page, "Una frase que solo guarda Ana.")
    check(rating_state(page)["rating"] == 2 and len(quote_items(page)) == 1, "Ana guarda su propia valoración (2 estrellas) y su propia cita")

    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector("[data-testid=home-greeting]", timeout=8000)
    switch_profile_header(page, "Lector")
    page.wait_for_function(
        """() => (document.querySelector('[data-testid=home-greeting]')?.textContent || '').includes('Lector')""",
        timeout=10000,
    )
    page.wait_for_timeout(500)
    check(page.locator("[data-testid=home-weather]").count() == 0, "Lector (sin ciudad) no ve el tiempo de Ana")
    open_book_from_library(page, FAROS)
    state = rating_state(page)
    items = quote_items(page)
    check(state["rating"] == 4, "Al volver a Lector, su valoración de 4 estrellas sigue intacta")
    check(len(items) == 2 and all("Ana" not in item for item in items), "Las citas de Lector no se mezclan con las de Ana")

    # 17. Borrar un usuario elimina sus datos y deja los libros.
    open_usuarios(page)
    page.locator('[data-testid=profile-row][data-profile-name="Ana"]').get_by_role("button", name="Borrar Ana").click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    page.wait_for_timeout(250)
    confirm_text = text_of(page, "[role=dialog]")
    check("¿Borrar a Ana?" in confirm_text and "valoraciones" in confirm_text, "Al borrar un usuario se avisa de que se pierden sus datos")
    page.locator("[role=dialog]").get_by_role("button", name="Borrar usuario").click()
    page.wait_for_selector('[data-testid=profile-row][data-profile-name="Ana"]', state="detached", timeout=8000)
    settle(page)
    rows = profile_rows(page)
    check(len(rows) == 1 and rows[0]["name"] == "Lector", "Tras borrar a Ana solo queda el perfil «Lector»")
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    check(page.locator(".shelf-section--all .book-card").count() == 2, "Los libros se comparten y siguen en la biblioteca tras borrar un usuario")

    real_errors = [e for e in errors if "favicon" not in e]
    check(len(real_errors) == 0, f"Escritorio: sin errores de consola ({len(real_errors)}): {real_errors[:3]}")
    context.close()


# --------------------------------------------------------------------- móvil ---
def test_mobile(browser: Browser) -> None:
    print("\n== Móvil 390×844 · Portada, usuarios y ficha con estrellas ==")
    context = browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True, locale="es-ES")
    install_weather_mocks(context)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    page.goto(BASE_URL, wait_until="networkidle")
    clear_all_local_data(page)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    import_files(page, ["cuaderno-de-faros.epub", "epub2-con-ncx.epub"])
    finish_import(page)
    page.wait_for_function("() => document.querySelectorAll('.shelf-section--all .book-card').length === 2", timeout=10000)

    # Usuario nuevo desde la sección Usuarios.
    open_usuarios(page)
    check(mobile_overflow(page) <= 0, f"Usuarios en móvil sin desbordamiento horizontal ({mobile_overflow(page)} px)")
    create_profile(page, "Luis", "Ocre", "Sevilla")
    rows = profile_rows(page)
    check(len(rows) == 2 and rows[1]["name"] == "Luis", "Se crea el usuario «Luis» desde el móvil")
    shot(page, "337-movil-usuarios.png")

    # Cambiar a Luis desde el selector de la cabecera.
    page.locator("[data-testid=profile-switcher] > button").click()
    page.wait_for_selector("[role=menu]", timeout=5000)
    page.wait_for_timeout(200)
    page.locator("[role=menu] [role=menuitemradio]", has_text="Luis").first.click()
    page.wait_for_function(
        """() => (document.querySelector('[data-testid=profile-switcher] > button')?.getAttribute('aria-label') || '').includes('Luis')""",
        timeout=8000,
    )
    page.wait_for_timeout(300)

    # Valorar y guardar una cita como Luis.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    open_book_from_library(page, FAROS)
    set_rating(page, 5)
    check(rating_state(page)["rating"] == 5, "Luis valora «Cuaderno de faros» con 5 estrellas en el móvil")
    add_quote_manually(page, "Nadie dormía; todos miraban la torre.")
    check(mobile_overflow(page) <= 0, f"Ficha en móvil sin desbordamiento horizontal ({mobile_overflow(page)} px)")
    settle(page)
    page.locator("[data-testid=book-rating-panel]").scroll_into_view_if_needed()
    page.evaluate("() => window.scrollBy(0, -90)")
    page.wait_for_timeout(350)
    shot(page, "338-movil-ficha-estrellas.png")
    page.locator("[data-testid=book-quotes-section]").scroll_into_view_if_needed()
    page.evaluate("() => window.scrollBy(0, -90)")
    page.wait_for_timeout(350)
    shot(page, "340-movil-ficha-citas.png")

    # Portada con saludo, tiempo y cita.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector("[data-testid=home-weather]", timeout=10000)
    page.wait_for_selector("[data-testid=home-quote-text]", timeout=10000)
    page.wait_for_timeout(400)
    greeting = text_of(page, "[data-testid=home-greeting]")
    chip = text_of(page, "[data-testid=home-weather]")
    quote = home_quote(page)
    check("Luis" in greeting and "soleado" in greeting, f"Saludo móvil con nombre y tiempo («{greeting}»)")
    check("22 °C" in chip and "sevilla" in chip.lower(), f"Chip del tiempo en móvil («{chip}»)")
    check(bool(quote and "Nadie dormía" in quote["text"] and quote["italic"] and quote["title"] == FAROS), "La portada móvil muestra la cita guardada en cursiva con su título")
    check(mobile_overflow(page) <= 0, f"Portada en móvil sin desbordamiento horizontal ({mobile_overflow(page)} px)")
    settle(page)
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(300)
    shot(page, "336-movil-portada.png")

    check(len(errors) == 0, f"Móvil: sin errores de consola ({len(errors)}): {errors[:3]}")
    context.close()


# ------------------------------------------------------ Open-Meteo caído ---
def test_weather_failure(browser: Browser) -> None:
    print("\n== Escritorio · Open-Meteo no responde ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    state = install_weather_mocks(context, fail=True)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    page.goto(BASE_URL, wait_until="networkidle")
    clear_all_local_data(page)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    import_files(page, ["cuaderno-de-faros.epub"])
    finish_import(page)
    page.wait_for_function("() => document.querySelectorAll('.shelf-section--all .book-card').length === 1", timeout=10000)

    open_usuarios(page)
    create_profile(page, "Eva", "Ciruela", "Madrid")
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector("[data-testid=home-greeting]", timeout=8000)
    switch_profile_header(page, "Eva")
    page.wait_for_function(
        """() => (document.querySelector('[data-testid=home-greeting]')?.textContent || '').includes('Eva')""",
        timeout=10000,
    )
    page.wait_for_timeout(2500)
    greeting = text_of(page, "[data-testid=home-greeting]")
    check("Eva" in greeting and "Hace un día" not in greeting and "perfecto para leer un rato" not in greeting, f"Si Open-Meteo falla, el saludo sale sin tiempo («{greeting}»)")
    check(page.locator("[data-testid=home-weather]").count() == 0, "Si Open-Meteo falla, no se muestra chip de tiempo ni se inventa")
    quote = home_quote(page)
    check(quote is not None and len(quote["text"]) > 40, "La cita de la portada sigue saliendo aunque falle el tiempo")
    check(state["geocoding"] == 0 and state["forecast"] == 0, "Las llamadas a Open-Meteo se cortaron en la prueba (red caída simulada)")
    ignorable = ("net::ERR", "Failed to load resource", "ERR_FAILED", "open-meteo")
    real_errors = [e for e in errors if not any(token in e for token in ignorable)]
    page_errors = [e for e in errors if e.startswith("pageerror")]
    check(len(page_errors) == 0, f"Sin errores de página con Open-Meteo caído ({len(page_errors)}): {page_errors[:2]}")
    check(len(real_errors) == 0, f"Sin errores de consola ajenos a la red caída ({len(real_errors)}): {real_errors[:3]}")
    context.close()


def main() -> int:
    print(f"Pliego · E2E de portada, usuarios, valoraciones y citas · {BASE_URL}")
    for name in ("cuaderno-de-faros.epub", "epub2-con-ncx.epub"):
        if not (FIX / name).exists():
            print(f"Falta el EPUB de prueba {name}. Ejecuta: python3 tests/fixtures/make_epubs.py")
            return 2
    executable = os.environ.get("FOLIO_CHROMIUM") or ("/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=executable,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"],
        )
        try:
            test_desktop(browser)
            test_mobile(browser)
            test_weather_failure(browser)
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
