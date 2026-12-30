#!/usr/bin/env python3
"""
Prueba E2E del Diario de Pliego (0.15.0): entrada nueva con título aparte y
texto enriquecido (negrita, cursiva, subrayado, tachado, sangría, tabulación,
listas, casillas marcables y opciones tipo radio), autoguardado en IndexedDB,
persistencia tras recargar, edición, búsqueda, borrado con confirmación,
barra inferior con cinco pestañas en móvil 390×844, escritorio 1440×900,
cero errores de consola y ninguna referencia a «Fase».

Genera las capturas 230–232 y 241–242 en `capturas/`.
Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/diary.py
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

from playwright.sync_api import Browser, Page, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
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


def shot(page: Page, name: str, anchor: str | None = None, offset: int = 110) -> Path:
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


def wait_saved(page: Page, timeout: int = 8000) -> str:
    """Espera a que el autoguardado termine y devuelve el estado mostrado."""
    try:
        page.wait_for_function(
            "() => document.querySelector('[data-testid=diary-save-status]')?.getAttribute('data-state') === 'saved'",
            timeout=timeout,
        )
    except Exception:
        pass
    return text_of(page, "[data-testid=diary-save-status]")


def wait_toast(page: Page, timeout: int = 8000) -> str:
    page.wait_for_selector(".toast", timeout=timeout)
    return " ".join(page.locator(".toast").last.inner_text().split())


def open_diary(page: Page) -> None:
    page.goto(BASE_URL + "#/diario", wait_until="networkidle")
    page.wait_for_selector(".diary-page, .empty", timeout=10000)
    page.wait_for_timeout(350)


def write_entry(page: Page, title: str, text: str) -> None:
    """Crea una entrada sencilla desde el listado y espera al autoguardado."""
    page.locator("[data-testid=diary-new]").click()
    page.wait_for_selector("[data-testid=diary-title]", timeout=6000)
    page.wait_for_timeout(250)
    page.locator("[data-testid=diary-title]").fill(title)
    page.locator("[data-testid=diary-content]").click()
    page.keyboard.type(text)
    status = wait_saved(page)
    check(status == "Guardado", f"El autoguardado termina en «Guardado» al crear «{title}» ({status})")


# ---------------------------------------------------------------- escritorio ---
def test_desktop(browser: Browser) -> None:
    print("\n== Escritorio 1440x900 · Diario ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    open_diary(page)

    # 0. Navegación: Diario es la segunda entrada y la versión no habla de fases.
    side_items = page.locator(".side-nav__link")
    labels = [label.strip() for label in side_items.all_inner_texts()]
    check(labels[:5] == ["Biblioteca", "Diario", "Colecciones", "Fuentes", "Traducciones"], f"La barra lateral muestra Diario como segunda sección ({labels[:5]})")
    check(text_of(page, ".sidebar__version") == "Pliego 0.15.0", f"El pie de la barra lateral dice «Pliego 0.15.0» ({text_of(page, '.sidebar__version')})")
    check(page.locator(".bottom-nav").is_hidden(), "En escritorio la barra inferior está oculta")

    # 1. Estado vacío cuidado.
    check(text_of(page, ".empty__title") == "Tu diario está en blanco", "Sin entradas, el diario muestra un estado vacío cuidado")
    check(page.locator("[data-testid=diary-empty-new]").count() == 1, "El estado vacío invita a escribir la primera entrada")
    check("Fase" not in page.locator("body").inner_text(), "El diario no menciona fases ni hoja de ruta")
    shot(page, "230b-diario-vacio.png")

    # 2. Entrada nueva: título aparte, barra de formato y texto enriquecido.
    page.locator("[data-testid=diary-new]").click()
    page.wait_for_selector("[data-testid=diary-content]", timeout=6000)
    page.wait_for_timeout(300)
    check("#/diario/nueva" in page.url, "«Nueva entrada» abre el editor en /diario/nueva")
    tools = page.locator(".diary-toolbar [data-testid^=diary-tool-]")
    check(tools.count() == 12, f"La barra de formato ofrece doce herramientas ({tools.count()})")
    for testid, name in (
        ("diary-tool-bold", "Negrita"),
        ("diary-tool-italic", "Cursiva"),
        ("diary-tool-underline", "Subrayado"),
        ("diary-tool-strike", "Tachado"),
        ("diary-tool-outdent", "Disminuir sangría"),
        ("diary-tool-indent", "Aumentar sangría"),
        ("diary-tool-tab", "Tabulación"),
        ("diary-tool-ul", "Lista con viñetas"),
        ("diary-tool-ol", "Lista numerada"),
        ("diary-tool-check", "Casilla marcable"),
        ("diary-tool-option", "Opción tipo radio"),
    ):
        check(page.locator(f"[data-testid={testid}]").get_attribute("aria-label") == name, f"La herramienta «{name}» tiene nombre accesible")
    check(text_of(page, "[data-testid=diary-save-status]") == "Sin cambios", "Una entrada nueva empieza «Sin cambios»")
    page.locator("[data-testid=diary-title]").fill("Mañana en el faro")
    content = page.locator("[data-testid=diary-content]")
    content.click()
    page.keyboard.type("Primera línea. ")
    page.locator("[data-testid=diary-tool-bold]").click()
    page.keyboard.type("En negrita")
    page.locator("[data-testid=diary-tool-bold]").click()
    page.keyboard.type(" y ")
    page.locator("[data-testid=diary-tool-italic]").click()
    page.keyboard.type("en cursiva")
    page.locator("[data-testid=diary-tool-italic]").click()
    page.keyboard.type(", ")
    page.locator("[data-testid=diary-tool-underline]").click()
    page.keyboard.type("subrayado")
    page.locator("[data-testid=diary-tool-underline]").click()
    page.keyboard.type(" y ")
    page.locator("[data-testid=diary-tool-strike]").click()
    page.keyboard.type("tachado")
    page.locator("[data-testid=diary-tool-strike]").click()
    page.keyboard.press("Enter")
    page.locator("[data-testid=diary-tool-indent]").click()
    page.keyboard.type("Con sangría")
    page.locator("[data-testid=diary-tool-indent]").click()
    page.keyboard.type(" y más sangría")
    page.keyboard.press("Enter")
    page.locator("[data-testid=diary-tool-outdent]").click()
    page.locator("[data-testid=diary-tool-outdent]").click()
    page.locator("[data-testid=diary-tool-tab]").click()
    page.keyboard.type("Con tabulación")
    page.keyboard.press("Enter")
    page.locator("[data-testid=diary-tool-ul]").click()
    page.keyboard.type("Pan")
    page.keyboard.press("Enter")
    page.keyboard.type("Leche")
    page.keyboard.press("Enter")
    page.keyboard.press("Enter")
    page.locator("[data-testid=diary-tool-ol]").click()
    page.keyboard.type("Primer paso")
    page.keyboard.press("Enter")
    page.keyboard.type("Segundo paso")
    page.keyboard.press("Enter")
    page.keyboard.press("Enter")
    page.locator("[data-testid=diary-tool-check]").click()
    page.keyboard.type("Comprar pan")
    page.keyboard.press("Enter")
    page.locator("[data-testid=diary-tool-check]").click()
    page.keyboard.type("Llamar al farero")
    page.keyboard.press("Enter")
    page.locator("[data-testid=diary-tool-option]").click()
    page.keyboard.type("Quedarme en casa")
    page.keyboard.press("Enter")
    page.locator("[data-testid=diary-tool-option]").click()
    page.keyboard.type("Salir a caminar")
    page.wait_for_timeout(250)
    html = content.inner_html()
    check("<b>En negrita</b>" in html or "<strong>En negrita</strong>" in html, "La negrita se guarda como etiqueta del texto")
    check("<i>en cursiva</i>" in html, "La cursiva se guarda como etiqueta del texto")
    check("<u>subrayado</u>" in html, "El subrayado se guarda como etiqueta del texto")
    check("<strike>tachado</strike>" in html or "<s>tachado</s>" in html, "El tachado se guarda como etiqueta del texto")
    indented = page.locator("[data-testid=diary-content] [data-indent='2']")
    check(indented.count() == 1 and "Con sangría y más sangría" in indented.inner_text(), "La sangría se guarda en pasos (data-indent 2 tras aumentar dos veces)")
    check("&nbsp;&nbsp;&nbsp;&nbsp;Con tabulación" in html, "La tabulación inserta espacios fijos")
    check("<ul>" in html and "<li>Pan</li>" in html and "<li>Leche</li>" in html, "La lista con viñetas se guarda como <ul><li>")
    check("<ol>" in html and "<li>Primer paso</li>" in html, "La lista numerada se guarda como <ol><li>")
    check(html.count('class="diary-check"') == 2 and html.count('class="diary-option"') == 2, "Se insertan dos casillas y dos opciones")
    check(len(set(page.locator(".diary-option input[data-radio]").evaluate_all("els => els.map((e) => e.dataset.radio)"))) == 1, "Las dos opciones comparten el mismo grupo radio")
    # Marcar una casilla y una opción: la otra opción se desmarca sola.
    page.locator(".diary-check input").first.check()
    page.locator(".diary-option input").first.check()
    page.locator(".diary-option input").nth(1).check()
    page.wait_for_timeout(250)
    states = page.locator("[data-testid=diary-content] input").evaluate_all("els => els.map((e) => e.checked)")
    check(states == [True, False, False, True], f"Las casillas se marcan y la opción tipo radio es excluyente ({states})")
    check(page.locator(".diary-check input[checked]").count() == 1 and page.locator(".diary-option input[checked]").count() == 1, "El HTML refleja las casillas marcadas")
    page.locator("[data-testid=diary-tool-indent]").click()  # sin selección dentro de un bloque: no debe romper nada
    status = wait_saved(page)
    check(status == "Guardado", f"El autoguardado avisa «Guardado» ({status})")
    check("#/diario/diary_" in page.url, "Al guardar por primera vez la dirección pasa a la de la entrada")
    saved = store_records(page, "diaryEntries")
    check(len(saved) == 1 and saved[0].get("title") == "Mañana en el faro", "IndexedDB guarda la entrada en el almacén diaryEntries")
    check(len(saved) == 1 and "[x] Comprar pan" in str(saved[0].get("plainText", "")), "El texto plano derivado marca las casillas hechas")
    check(len(saved) == 1 and "<script" not in str(saved[0].get("html", "")), "El HTML guardado está saneado")
    shot(page, "230-diario-editor.png", anchor=".diary-entry", offset=90)
    page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
    page.wait_for_timeout(300)
    page.locator(".diary-editor").screenshot(path=str(OUT / "231-diario-casillas-opciones.png"))
    print("  captura  231-diario-casillas-opciones.png")

    # 3. Recargar: la entrada y lo marcado sobreviven.
    page.reload(wait_until="networkidle")
    page.wait_for_selector("[data-testid=diary-content]", timeout=8000)
    page.wait_for_timeout(500)
    check(page.locator("[data-testid=diary-title]").input_value() == "Mañana en el faro", "Tras recargar se conserva el título")
    reloaded_states = page.locator("[data-testid=diary-content] input").evaluate_all("els => els.map((e) => e.checked)")
    check(reloaded_states == [True, False, False, True], f"Tras recargar se conserva lo marcado ({reloaded_states})")
    reloaded_html = page.locator("[data-testid=diary-content]").inner_html()
    check('data-indent="2"' in reloaded_html and "<ul>" in reloaded_html, "Tras recargar se conservan sangría y listas")
    check(text_of(page, "[data-testid=diary-save-status]") == "Sin cambios", "Tras recargar no hay cambios pendientes")

    # 4. Editar y autoguardar sin salir de la pantalla.
    page.locator("[data-testid=diary-content]").click()
    page.keyboard.press("Control+End")
    page.keyboard.type(" Añadido después")
    page.wait_for_timeout(200)
    dirty = text_of(page, "[data-testid=diary-save-status]")
    check(dirty in ("Cambios sin guardar", "Guardando…"), f"Mientras se escribe el estado avisa de cambios pendientes ({dirty})")
    status = wait_saved(page)
    check(status == "Guardado", f"Al dejar de escribir se guarda solo ({status})")
    saved = store_records(page, "diaryEntries")
    check(len(saved) == 1 and "Añadido después" in str(saved[0].get("plainText", "")), "La edición queda guardada en IndexedDB")
    page.reload(wait_until="networkidle")
    page.wait_for_selector("[data-testid=diary-content]", timeout=8000)
    page.wait_for_timeout(400)
    check("Añadido después" in page.locator("[data-testid=diary-content]").inner_text(), "Tras recargar se conserva lo añadido al editar")

    # 5. Listado: tarjeta con título, fecha y adelanto.
    page.locator("[data-testid=diary-back]").click()
    page.wait_for_selector("[data-testid=diary-card]", timeout=8000)
    page.wait_for_timeout(300)
    check(page.locator("[data-testid=diary-card]").count() == 1, "El listado muestra la entrada guardada")
    card_text = " ".join(page.locator("[data-testid=diary-card]").first.inner_text().split())
    check("Mañana en el faro" in card_text, "La tarjeta muestra el título")
    check("Primera línea" in card_text and "Con sangría" in card_text, f"El adelanto resume el texto de la entrada ({card_text[:140]})")
    shot(page, "232-diario-lista.png")

    # 6. Segunda entrada: orden por última edición, búsqueda y borrado con confirmación.
    write_entry(page, "Nota rápida", "Solo una nota del día.")
    page.locator("[data-testid=diary-back]").click()
    page.wait_for_selector("[data-testid=diary-card]", timeout=8000)
    page.wait_for_timeout(300)
    cards = page.locator("[data-testid=diary-card]")
    check(cards.count() == 2, "El listado muestra las dos entradas")
    check("Nota rápida" in cards.first.inner_text(), "La entrada editada más recientemente aparece primero")
    page.locator("[data-testid=diary-search]").fill("faro")
    page.wait_for_timeout(300)
    check(page.locator("[data-testid=diary-card]").count() == 1 and "Mañana en el faro" in page.locator("[data-testid=diary-card]").first.inner_text(), "La búsqueda por texto encuentra la entrada del faro")
    page.locator("[data-testid=diary-search]").fill("sin coincidencias")
    page.wait_for_timeout(300)
    check(text_of(page, ".empty__title") == "Sin resultados", "Una búsqueda sin coincidencias muestra «Sin resultados»")
    page.locator("[data-testid=diary-search]").fill("")
    page.wait_for_timeout(300)
    target = page.locator("[data-testid=diary-card]", has_text="Nota rápida")
    target.locator("[data-testid=diary-delete]").click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    dialog_text = " ".join(page.locator("[role=dialog]").inner_text().split())
    check("¿Eliminar esta entrada?" in dialog_text and "no se puede deshacer" in dialog_text, "Eliminar pide confirmación explicando que es para siempre")
    shot(page, "232b-diario-eliminar.png")
    page.locator("[role=dialog]").get_by_role("button", name="Eliminar entrada").click()
    toast = wait_toast(page)
    check(toast == "Entrada eliminada.", f"Borrar una entrada avisa con un aviso ({toast})")
    settle(page)
    check(page.locator("[data-testid=diary-card]").count() == 1, "La entrada borrada desaparece del listado")
    check(len(store_records(page, "diaryEntries")) == 1, "IndexedDB conserva solo la entrada que queda")
    page.reload(wait_until="networkidle")
    page.wait_for_selector("[data-testid=diary-card]", timeout=8000)
    page.wait_for_timeout(300)
    check(page.locator("[data-testid=diary-card]").count() == 1, "Tras recargar sigue habiendo una sola entrada")
    check("Fase" not in page.locator("body").inner_text(), "El listado tampoco menciona fases")
    check(len(errors) == 0, f"Sin errores de consola en escritorio ({errors[:3]})")
    context.close()


# ------------------------------------------------------------------- móvil ---
def test_mobile(browser: Browser) -> None:
    print("\n== Móvil 390x844 · Diario y cinco pestañas ==")
    context = browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    open_diary(page)

    # 1. Barra inferior con cinco pestañas que caben a 390 px.
    links = page.locator(".bottom-nav__link")
    labels = [label.strip() for label in links.all_inner_texts()]
    check(labels == ["Biblioteca", "Diario", "Colecciones", "Fuentes", "Traducciones"], f"La barra inferior tiene cinco pestañas con Diario ({labels})")
    boxes = [links.nth(index).bounding_box() for index in range(links.count())]
    fits = all(box is not None and box["x"] >= -1 and box["x"] + box["width"] <= MOBILE["width"] + 1 for box in boxes)
    check(fits, f"Las cinco pestañas caben en 390 px sin cortarse ({[(round(b['x']), round(b['width'])) for b in boxes if b]})")
    check(overflow_x(page) <= 1, f"El diario vacío en móvil no desborda en horizontal ({overflow_x(page)})")
    shot(page, "241-movil-diario.png")

    # 2. Escribir en móvil con la barra de formato.
    page.locator("[data-testid=diary-new]").click()
    page.wait_for_selector("[data-testid=diary-content]", timeout=6000)
    page.wait_for_timeout(300)
    page.locator("[data-testid=diary-title]").fill("Paseo por la playa")
    page.locator("[data-testid=diary-content]").click()
    page.keyboard.type("Hoy ha hecho un día ")
    page.locator("[data-testid=diary-tool-bold]").click()
    page.keyboard.type("muy bueno")
    page.locator("[data-testid=diary-tool-bold]").click()
    page.keyboard.press("Enter")
    page.locator("[data-testid=diary-tool-check]").click()
    page.keyboard.type("Llevar la cámara")
    page.keyboard.press("Enter")
    page.locator("[data-testid=diary-tool-option]").click()
    page.keyboard.type("Playa")
    page.keyboard.press("Enter")
    page.locator("[data-testid=diary-tool-option]").click()
    page.keyboard.type("Montaña")
    page.wait_for_timeout(250)
    page.locator(".diary-option input").first.check()
    page.wait_for_timeout(200)
    status = wait_saved(page)
    check(status == "Guardado", f"En móvil el autoguardado también termina en «Guardado» ({status})")
    check(overflow_x(page) <= 1, f"El editor en móvil no desborda en horizontal ({overflow_x(page)})")
    check(page.locator(".bottom-nav__link").count() == 5, "El editor mantiene las cinco pestañas")
    shot(page, "242-movil-diario-editor.png", anchor=".diary-entry", offset=70)

    # 3. Listado en móvil y persistencia.
    page.locator("[data-testid=diary-back]").click()
    page.wait_for_selector("[data-testid=diary-card]", timeout=8000)
    page.wait_for_timeout(300)
    check(overflow_x(page) <= 1, f"El listado en móvil no desborda en horizontal ({overflow_x(page)})")
    shot(page, "243-movil-diario-lista.png")
    page.reload(wait_until="networkidle")
    page.wait_for_selector("[data-testid=diary-card]", timeout=8000)
    page.wait_for_timeout(300)
    check(page.locator("[data-testid=diary-card]").count() == 1, "En móvil la entrada sobrevive a recargar")
    check(len(errors) == 0, f"Sin errores de consola en móvil ({errors[:3]})")
    context.close()


def main() -> int:
    print(f"Pliego · E2E del Diario · {BASE_URL}")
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
