#!/usr/bin/env python3
"""
Prueba de humo E2E de Pliego (Fases 1 y 4).

Recorre la compilación de producción servida bajo /Oraculo/ con Chromium
(Playwright para Python) y comprueba:

  * que la biblioteca vacía y la biblioteca de demostración se muestran bien;
  * que los datos sobreviven a una recarga (IndexedDB);
  * que se navega por Ficha, Colecciones, Fuentes, Búsqueda, Ajustes (11 secciones) y 404;
  * que los tres temas se aplican;
  * que los botones de funciones pendientes abren su ficha (sin simular nada);
  * que no hay errores de consola ni excepciones en la página;
  * que la navegación inferior existe en móvil.

Además genera las capturas de entrega en `capturas/` (viewport, sin página completa).

Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/smoke.py

Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import os
import re
import sys
from pathlib import Path

from playwright.sync_api import Page, sync_playwright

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


def scroll_to_top(page: Page) -> None:
    """Vuelve arriba del todo (algunas acciones del navegador dejan la página desplazada)."""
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


def shot(page: Page, name: str) -> Path:
    settle(page)
    page.wait_for_timeout(120)
    path = OUT / name
    page.screenshot(path=str(path), full_page=False)
    print(f"  captura  {path}")
    return path


def go(page: Page, hash_route: str, expect_selector: str) -> None:
    """Navega por hash (sin recargar) y espera al selector esperado."""
    page.goto(f"{BASE_URL}{hash_route}", wait_until="domcontentloaded")
    page.wait_for_selector(expect_selector, timeout=10000)
    settle(page)


def watch_errors(page: Page, bucket: list[str]) -> None:
    page.on("pageerror", lambda error: bucket.append(f"pageerror: {error}"))
    page.on(
        "console",
        lambda msg: bucket.append(f"console.error: {msg.text}") if msg.type == "error" else None,
    )


def clear_all_local_data(page: Page) -> None:
    """Vacía IndexedDB y localStorage para partir de una biblioteca limpia."""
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


def test_desktop(browser) -> None:
    print("\n== Escritorio 1440x900 ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    # 1. Biblioteca vacía en un contexto nuevo.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty__copy", timeout=15000)
    check(page.get_by_role("heading", name="Tu biblioteca te espera").is_visible(), "Estado vacío de la biblioteca visible")
    check(page.locator(".book-card").count() == 0, "Sin libros al empezar (no hay datos ficticios)")
    shot(page, "01-biblioteca-vacia.png")

    # 2. Cargar la demostración.
    page.get_by_role("button", name="Cargar datos de demostración").first.click()
    page.wait_for_selector(".book-card", timeout=10000)
    page.wait_for_selector(".demo-banner", timeout=5000)
    settle(page, 500)
    cards = page.locator(".shelf-section--all .book-card").count()
    check(cards == 12, f"La demostración carga 12 libros (hay {cards})")
    check(page.locator(".demo-banner").is_visible(), "Aviso de datos de demostración visible")
    shot(page, "02-biblioteca-con-libros.png")

    # 3. Persistencia tras recargar.
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".book-card", timeout=10000)
    settle(page, 500)
    after = page.locator(".shelf-section--all .book-card").count()
    check(after == 12, f"Tras recargar siguen los 12 libros (hay {after})")

    # 4. Ficha del libro (desde una tarjeta).
    page.locator(".book-card__link").first.click()
    page.wait_for_selector(".detail__title", timeout=8000)
    settle(page, 400)
    check(page.locator(".detail__title").inner_text().strip() != "", "La ficha muestra el título del libro")
    check("Demostración" in page.locator(".detail").inner_text(), "La ficha identifica el libro como dato de demostración")
    check(page.locator(".detail__actions--primary button").count() >= 3, "La ficha ofrece las acciones principales")
    shot(page, "03-ficha-libro.png")

    # 5. Botón pendiente «Leer»: abre la ficha de función, sin simular.
    page.locator(".detail__actions--primary button").first.click()
    page.wait_for_selector('[role="dialog"]', timeout=5000)
    dialog_text = page.locator('[role="dialog"]').inner_text()
    check("ficha de demostración" in dialog_text, "El botón Leer explica que la ficha de demostración no tiene EPUB que abrir")
    check(page.get_by_role("button", name="Entendido").is_visible(), "El diálogo de función pendiente se puede cerrar")
    shot(page, "14-dialogo-funcion-pendiente.png")
    page.get_by_role("button", name="Entendido").click()
    page.wait_for_selector('[role="dialog"]', state="detached", timeout=5000)

    # 6. Colecciones.
    go(page, "#/collections", ".collection-card, .collections-grid, .empty")
    check(page.locator("a.collection-card").count() == 3, "Hay 3 colecciones en la demostración")
    shot(page, "04-colecciones.png")
    page.locator("a.collection-card").first.click()
    page.wait_for_selector(".book-card, .book-row", timeout=6000)
    check(page.locator(".book-card, .book-row").count() > 0, "La colección muestra sus libros")

    # 7. Fuentes.
    go(page, "#/sources", ".sources-page")
    check(page.locator(".source-card--active").count() >= 1, "La biblioteca local figura como fuente activa")
    check(page.locator(".source-card--cloud").count() == 2, "Google Drive y Box aparecen como cuentas en la nube")
    sources_text = page.locator(".sources-page").inner_text()
    check("Configura tu cuenta en Ajustes › Nube" in sources_text, "Sin credenciales, Drive y Box piden configurarse en Ajustes › Nube")
    check("No configurada" in sources_text, "Las cuentas sin configurar se muestran como «No configurada»")
    shot(page, "05-fuentes.png")
    page.get_by_role("button", name="Añadir nueva fuente").click()
    add_dialog = page.get_by_role("dialog", name="Añadir nueva fuente")
    add_dialog.wait_for(timeout=6000)
    add_text = add_dialog.inner_text()
    check(add_dialog.locator(".source-option").count() == 4, "Añadir fuente ofrece Drive, Box, catálogo OPDS y servidor Calibre")
    check("Google Drive" in add_text and "Box" in add_text, "Fuentes ofrece Google Drive y Box")
    check("Catálogo OPDS" in add_text and "Servidor Calibre" in add_text, "Fuentes ofrece catálogo OPDS y servidor Calibre")
    check("OAuth" in add_text, "Drive y Box se explican con OAuth oficial")
    add_dialog.get_by_role("button", name="Entendido").click()
    add_dialog.wait_for(state="detached", timeout=5000)

    # 8. Búsqueda.
    go(page, "#/search?q=quijote", ".search-page, .book-card, .book-row, .empty")
    page.wait_for_timeout(300)
    check(page.locator(".book-card, .book-row").count() >= 1, "La búsqueda «quijote» encuentra resultados")
    shot(page, "06-busqueda.png")

    # 9. 404.
    go(page, "#/ruta-que-no-existe", ".not-found")
    check("no está en tu biblioteca" in page.locator(".not-found").inner_text(), "Una ruta desconocida muestra la página 404")
    shot(page, "07-pagina-no-encontrada.png")

    # 10. Ajustes › Apariencia y los tres temas.
    go(page, "#/settings/apariencia", ".settings-page, .settings-layout, .theme-cards")
    check(page.locator(".theme-card").count() == 3, "Apariencia ofrece los tres temas")
    check(page.locator(".settings-nav__link").count() == 11, "Ajustes tiene 11 secciones (incluida Nube)")
    shot(page, "08-ajustes-apariencia-claro.png")

    page.get_by_role("radiogroup", name="Tema de la aplicación").get_by_role("radio", name="Oscuro").click()
    page.wait_for_timeout(500)
    check(page.evaluate("() => document.documentElement.dataset.theme") == "dark", "El tema oscuro se aplica a toda la interfaz")
    shot(page, "09-ajustes-apariencia-oscuro.png")

    page.get_by_role("radiogroup", name="Tema de la aplicación").get_by_role("radio", name="Sepia").click()
    page.wait_for_timeout(500)
    check(page.evaluate("() => document.documentElement.dataset.theme") == "sepia", "El tema sepia se aplica a toda la interfaz")
    shot(page, "10-ajustes-apariencia-sepia.png")

    page.reload(wait_until="networkidle")
    page.wait_for_selector(".theme-card", timeout=8000)
    check(page.evaluate("() => document.documentElement.dataset.theme") == "sepia", "El tema elegido persiste al recargar")

    page.get_by_role("radiogroup", name="Tema de la aplicación").get_by_role("radio", name="Claro").click()
    page.wait_for_timeout(400)

    # 11. Resto de secciones de Ajustes.
    go(page, "#/settings/lectura", ".settings-page, .settings-layout")
    check(page.locator('input[type="range"]').count() >= 2, "Lectura ofrece tamaño e interlineado")
    shot(page, "11-ajustes-lectura.png")

    go(page, "#/settings/traduccion", ".settings-page, .settings-layout")
    body = page.locator("main").inner_text()
    check("OpenRouter" in body, "Traducción incluye el apartado OpenRouter")
    check("No configurada" in body, "OpenRouter figura como no configurado (sin claves en el código)")
    check(
        page.locator("#openrouter-api-key").count() == 1 and page.get_by_role("button", name="Probar conexión").is_disabled(),
        "OpenRouter ofrece el campo de clave y la prueba sigue deshabilitada sin clave",
    )
    shot(page, "12-ajustes-traduccion-openrouter.png")

    go(page, "#/settings/almacenamiento", ".settings-page, .settings-layout")
    body = page.locator("main").inner_text()
    check("IndexedDB" in body or "dispositivo" in body, "Almacenamiento explica el uso local")
    shot(page, "13-ajustes-almacenamiento.png")

    go(page, "#/settings/informacion", ".settings-page, .settings-layout")
    shot(page, "15-ajustes-informacion.png")

    # 12. Navegación por la barra lateral (sin recargar).
    page.locator(".side-nav a").first.click()
    page.wait_for_selector(".shelf-section--all .book-card", timeout=6000)
    check(page.locator(".shelf-section--all .book-card").count() == 12, "La navegación lateral vuelve a la biblioteca")

    check(len(errors) == 0, f"Sin errores de consola en escritorio ({len(errors)} detectados)")
    if errors:
        for err in errors[:10]:
            print("     ", err)
    context.close()


def test_mobile(browser) -> None:
    print("\n== Móvil 390x844 ==")
    context = browser.new_context(
        viewport=MOBILE, device_scale_factor=1, is_mobile=True, has_touch=True, locale="es-ES"
    )
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty__copy", timeout=15000)
    check(page.locator(".bottom-nav").is_visible(), "La navegación inferior es visible en móvil")
    check(page.locator(".sidebar").is_hidden(), "La barra lateral se oculta en móvil")
    header_overflow = page.evaluate("() => { const h = document.querySelector('.app-header'); return h ? h.scrollWidth - h.clientWidth : 0; }")
    check(header_overflow <= 1, f"La cabecera móvil no desborda ({header_overflow}px)")
    shot(page, "20-movil-biblioteca-vacia.png")

    page.get_by_role("button", name="Cargar datos de demostración").first.click()
    page.wait_for_selector(".book-card", timeout=10000)
    settle(page, 500)
    shot(page, "21-movil-biblioteca.png")

    go(page, "#/book/demo-book-quijote", ".detail__title")
    shot(page, "22-movil-ficha.png")

    go(page, "#/sources", ".sources-page")
    shot(page, "23-movil-fuentes.png")

    go(page, "#/settings/apariencia", ".theme-card")
    shot(page, "24-movil-ajustes-claro.png")
    page.locator(".theme-card", has_text="Oscuro").click()
    page.wait_for_timeout(500)
    check(page.evaluate("() => document.documentElement.dataset.theme") == "dark", "El tema oscuro también se aplica en móvil")
    shot(page, "25-movil-ajustes-oscuro.png")

    check(len(errors) == 0, f"Sin errores de consola en móvil ({len(errors)} detectados)")
    if errors:
        for err in errors[:10]:
            print("     ", err)
    context.close()


def main() -> int:
    executable = os.environ.get("FOLIO_CHROMIUM") or ("/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=executable, args=["--no-sandbox"])
        try:
            test_desktop(browser)
            test_mobile(browser)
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
