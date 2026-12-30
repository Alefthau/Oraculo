#!/usr/bin/env python3
"""
Prueba E2E de las novedades de Pliego 0.15.0:
  * Escuchar libros con la voz gratuita del dispositivo: en el navegador con
    speechSynthesis (simulado en la prueba para poder comprobar qué texto, voz,
    idioma y velocidad se piden) y en Android con el puente TextToSpeech
    (window.PliegoAndroid.ttsSpeak / ttsStop y eventos window.__pliegoTtsEvent).
  * Efecto de pasar página: solo EPUB paginado, opcional en los ajustes de
    lectura y desactivado con «Reducir animaciones».
  * Mantener la pantalla encendida: opción de los ajustes de lectura activada
    por defecto, con Screen Wake Lock en web y setKeepScreenOn en Android.
  * PWA con actualización automática: el service worker generado incluye
    skipWaiting, clientsClaim y cleanupOutdatedCaches y la app ya no muestra el
    aviso «Nueva versión de Pliego» con botón «Actualizar».
Escritorio 1440×900 y móvil 390×844 (Android simulado), cero errores de consola.
Genera las capturas 320–327 en `capturas/`.
Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/listen.py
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
from playwright.sync_api import Browser, BrowserContext, Page, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / "tests" / "fixtures"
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


# --------------------------------------------------------------- dobles ---
# Voz web simulada: sustituye a speechSynthesis para saber exactamente qué se
# pide leer y poder terminar cada frase cuando conviene a la prueba.
FAKE_WEB_SPEECH = """
(() => {
  const state = { spoken: [], cancels: 0, pauses: 0, resumes: 0, current: null };
  class FakeUtterance {
    constructor(text) {
      this.text = text;
      this.lang = '';
      this.rate = 1;
      this.voice = null;
      this.onstart = null;
      this.onend = null;
      this.onerror = null;
    }
  }
  const synth = {
    speak(utterance) {
      state.spoken.push({
        text: utterance.text,
        lang: utterance.lang,
        rate: utterance.rate,
        voice: utterance.voice ? utterance.voice.voiceURI : null,
      });
      state.current = utterance;
      if (utterance.onstart) utterance.onstart();
    },
    cancel() {
      state.cancels += 1;
      state.current = null;
    },
    pause() {
      state.pauses += 1;
    },
    resume() {
      state.resumes += 1;
    },
    getVoices() {
      return state.voices;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  state.voices = [
    { voiceURI: 'es-1', name: 'Voz de prueba (es)', lang: 'es-ES' },
    { voiceURI: 'en-1', name: 'Test Voice (en)', lang: 'en-US' },
  ];
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
  window.__speech = {
    state,
    finish() {
      const utterance = state.current;
      if (!utterance) return false;
      state.current = null;
      if (utterance.onend) utterance.onend();
      return true;
    },
    fail(code) {
      const utterance = state.current;
      if (!utterance) return false;
      state.current = null;
      if (utterance.onerror) utterance.onerror({ error: code });
      return true;
    },
    last() {
      return state.spoken[state.spoken.length - 1] || null;
    },
    reset() {
      state.spoken = [];
      state.cancels = 0;
      state.pauses = 0;
      state.resumes = 0;
      state.current = null;
    },
  };
})();
"""
# Screen Wake Lock simulado: apunta cuántas veces se pide y se suelta.
FAKE_WAKE_LOCK = """
(() => {
  const state = { requests: 0, releases: 0, types: [] };
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: {
      request(type) {
        state.requests += 1;
        state.types.push(type);
        return Promise.resolve({
          release() {
            state.releases += 1;
            return Promise.resolve();
          },
        });
      },
    },
  });
  window.__wake = state;
})();
"""
# Puente Android simulado: misma forma que window.PliegoAndroid en el APK.
FAKE_ANDROID_BRIDGE = """
(() => {
  const state = { calls: [], stops: 0, screenOn: [], reject: false };
  window.PliegoAndroid = {
    version: () => '0.15.0',
    setTheme: () => {},
    saveFile: () => JSON.stringify({ ok: true, name: 'archivo' }),
    openExternal: () => true,
    pickFolder: () => false,
    ttsSpeak(text, lang, rate) {
      if (state.reject) return false;
      state.calls.push({ text, lang, rate });
      return true;
    },
    ttsStop() {
      state.stops += 1;
    },
    setKeepScreenOn(on) {
      state.screenOn.push(Boolean(on));
    },
  };
  window.__android = state;
})();
"""


# -------------------------------------------------------------- helpers ---
def settle(page: Page, ms: int = 350) -> None:
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=7000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str) -> Path:
    page.wait_for_timeout(150)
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


def frame(page: Page):
    return page.frame_locator(".reader__stage iframe")


def frame_text(page: Page, selector: str) -> str:
    return page.evaluate(
        """(sel) => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            const el = doc && doc.querySelector(sel);
            return el ? (el.textContent || '').trim() : '';
        }""",
        selector,
    )


def frame_count(page: Page, selector: str) -> int:
    return page.evaluate(
        """(sel) => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            return doc ? doc.querySelectorAll(sel).length : 0;
        }""",
        selector,
    )


def wait_reader(page: Page, timeout: int = 30000) -> None:
    page.wait_for_selector(".reader .reader-top", timeout=timeout)
    page.wait_for_function("() => !document.querySelector('.reader-overlay--loading')", timeout=timeout)
    frame(page).locator("body").wait_for(timeout=timeout)
    page.wait_for_timeout(500)


def wait_text(page: Page, text: str, timeout: int = 15000) -> None:
    frame(page).locator("body", has_text=text).wait_for(timeout=timeout)


def wait_frame_ready(page: Page, timeout: int = 15000) -> None:
    page.wait_for_function(
        """() => {
            const frame = document.querySelector('.reader__stage iframe');
            const doc = frame && frame.contentDocument;
            return Boolean(doc && doc.body && (doc.body.innerText || '').trim().length > 40);
        }""",
        timeout=timeout,
    )
    page.wait_for_timeout(300)


def open_panel(page: Page, button: str) -> None:
    page.locator(".reader-top").get_by_role("button", name=button, exact=True).click()
    page.wait_for_selector(".reader-sheet__panel", timeout=5000)
    page.wait_for_timeout(300)


def close_panel(page: Page) -> None:
    page.locator(".reader-sheet").get_by_role("button", name="Cerrar panel").click()
    page.wait_for_selector(".reader-sheet", state="detached", timeout=5000)
    page.wait_for_timeout(250)


def scroll_panel_to_end(page: Page) -> None:
    page.evaluate(
        """() => {
            const body = document.querySelector('.reader-sheet__body');
            if (body) body.scrollTop = body.scrollHeight;
        }"""
    )
    page.wait_for_timeout(300)


def radio(page: Page, group: str, name: str) -> None:
    page.get_by_role("radiogroup", name=group).get_by_role("radio", name=name, exact=True).click()


def radio_checked(page: Page, group: str, name: str) -> bool:
    return (
        page.get_by_role("radiogroup", name=group)
        .get_by_role("radio", name=name, exact=True)
        .get_attribute("aria-checked")
        == "true"
    )


def open_book_from_library(page: Page, title: str) -> None:
    cards = page.locator(".shelf-section--all .book-card")
    for index in range(cards.count()):
        card = cards.nth(index)
        if card.locator(".book-card__title").inner_text().strip() == title:
            card.locator(".book-card__link").click()
            break
    page.wait_for_selector(".detail__title", timeout=8000)
    page.wait_for_timeout(300)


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


def wake_state(page: Page) -> dict:
    return page.evaluate("() => ({ ...window.__wake })")


def android_state(page: Page) -> dict:
    return page.evaluate(
        """() => ({
            calls: window.__android.calls.map((call) => ({ ...call })),
            stops: window.__android.stops,
            screenOn: window.__android.screenOn.slice(),
        })"""
    )


def emit_tts(page: Page, event: dict) -> None:
    page.evaluate("(payload) => window.__pliegoTtsEvent(payload)", json.dumps(event))


# ------------------------------------------------------------- escritorio ---
def test_web(browser: Browser) -> None:
    print("\n== Escritorio 1440×900 · Voz web, pasar página y pantalla encendida ==")
    context: BrowserContext = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    context.add_init_script(FAKE_WEB_SPEECH)
    context.add_init_script(FAKE_WAKE_LOCK)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    # 1. Biblioteca limpia, importación y apertura del lector.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)
    import_files(page, ["cuaderno-de-faros.epub", "epub2-con-ncx.epub"])
    finish_import(page)
    check(page.locator(".sidebar__version").inner_text().strip() == "Pliego 0.15.0", "El pie de la barra lateral muestra «Pliego 0.15.0»")
    open_book_from_library(page, "Cuaderno de faros")
    page.locator(".detail__actions--primary button").first.click()
    wait_reader(page)
    wait_text(page, "La costa amaneció")
    reader_url = page.url

    # 2. Botón de escuchar y pantalla encendida por defecto (Screen Wake Lock).
    listen_button = page.locator(".reader-top").get_by_role("button", name="Escuchar el libro", exact=True)
    check(listen_button.count() == 1, "La barra del lector tiene el botón «Escuchar el libro»")
    wake = wake_state(page)
    check(wake["requests"] == 1 and wake["types"] == ["screen"], f"Al abrir el lector se pide un Screen Wake Lock «screen» ({wake})")
    check(wake["releases"] == 0, "Mientras se lee, el bloqueo de pantalla sigue activo")

    # 3. Ajustes de lectura: los dos interruptores nuevos, activados por defecto.
    open_panel(page, "Opciones de lectura")
    effect_switch = page.get_by_role("switch", name="Efecto de pasar página", exact=True)
    awake_switch = page.get_by_role("switch", name="Mantener la pantalla encendida", exact=True)
    check(effect_switch.count() == 1, "Ajustes de lectura tiene el interruptor «Efecto de pasar página»")
    check(awake_switch.count() == 1, "Ajustes de lectura tiene el interruptor «Mantener la pantalla encendida»")
    check(effect_switch.get_attribute("aria-checked") == "true", "El efecto de pasar página viene activado por defecto")
    check(awake_switch.get_attribute("aria-checked") == "true", "Mantener la pantalla encendida viene activado por defecto")
    scroll_panel_to_end(page)
    shot(page, "320-ajustes-lectura-015.png")
    # Desactivar la pantalla encendida suelta el bloqueo; volver a activarla lo pide otra vez.
    awake_switch.click()
    page.wait_for_timeout(350)
    check(awake_switch.get_attribute("aria-checked") == "false", "El interruptor de pantalla encendida se puede desactivar")
    wake = wake_state(page)
    check(wake["releases"] >= 1, f"Al desactivarlo se suelta el bloqueo de pantalla ({wake})")
    awake_switch.click()
    page.wait_for_timeout(350)
    wake = wake_state(page)
    check(awake_switch.get_attribute("aria-checked") == "true", "El interruptor de pantalla encendida se puede volver a activar")
    check(wake["requests"] >= 2, f"Al reactivarlo se vuelve a pedir el bloqueo ({wake})")
    close_panel(page)

    # 4. Efecto de pasar página: hoja que gira hacia delante y hacia atrás.
    page_label = lambda: page.locator(".reader-bottom__page").inner_text().strip()
    first_page = page_label()
    page.keyboard.press("ArrowRight")
    page.wait_for_selector(".reader-page-turn", timeout=1000)
    check(page.locator(".reader-page-turn").get_attribute("data-direction") == "next", "Al avanzar de página aparece la hoja con dirección «next»")
    animation = page.locator(".reader-page-turn__sheet").evaluate("el => getComputedStyle(el).animationName")
    check(animation == "reader-page-turn-next", f"La hoja usa la animación reader-page-turn-next ({animation})")
    # Para la captura se congela la hoja a mitad del giro; después sigue su curso.
    page.evaluate(
        """() => {
            const sheet = document.querySelector('.reader-page-turn__sheet');
            const anim = sheet && sheet.getAnimations()[0];
            if (anim) { anim.pause(); anim.currentTime = 100; }
        }"""
    )
    page.wait_for_timeout(80)
    shot(page, "321-pasar-pagina.png")
    page.evaluate(
        """() => {
            const sheet = document.querySelector('.reader-page-turn__sheet');
            if (sheet) sheet.getAnimations().forEach((anim) => anim.play());
        }"""
    )
    page.wait_for_timeout(800)
    check(page.locator(".reader-page-turn").count() == 0, "La hoja desaparece al terminar la animación")
    second_page = page_label()
    check(second_page != first_page, f"La página cambia de verdad al pasar ({first_page} → {second_page})")
    page.keyboard.press("ArrowLeft")
    page.wait_for_selector(".reader-page-turn", timeout=1000)
    check(page.locator(".reader-page-turn").get_attribute("data-direction") == "prev", "Al retroceder, la hoja gira hacia atrás")
    page.wait_for_timeout(800)
    check(page_label() == first_page, "Al retroceder se vuelve a la página anterior")

    # 5. Con el efecto desactivado no hay animación.
    open_panel(page, "Opciones de lectura")
    page.get_by_role("switch", name="Efecto de pasar página", exact=True).click()
    check(page.get_by_role("switch", name="Efecto de pasar página", exact=True).get_attribute("aria-checked") == "false", "El efecto de pasar página se puede desactivar")
    close_panel(page)
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(160)
    check(page.locator(".reader-page-turn").count() == 0, "Con el efecto desactivado no aparece ninguna hoja al pasar de página")
    check(page_label() != first_page, "Aun sin animación, la página cambia")
    page.wait_for_timeout(500)

    # 6. En disposición vertical (desplazamiento) tampoco hay efecto.
    open_panel(page, "Opciones de lectura")
    page.get_by_role("switch", name="Efecto de pasar página", exact=True).click()
    radio(page, "Disposición del texto", "Vertical")
    page.wait_for_timeout(700)
    close_panel(page)
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(160)
    check(page.locator(".reader-page-turn").count() == 0, "En disposición vertical no hay efecto de pasar página")
    open_panel(page, "Opciones de lectura")
    radio(page, "Disposición del texto", "Paginado")
    page.wait_for_timeout(700)
    close_panel(page)
    page.wait_for_timeout(400)

    # 7. Con «Reducir animaciones» activado tampoco se anima.
    page.goto(BASE_URL + "#/settings/apariencia", wait_until="networkidle")
    page.wait_for_selector(".app-shell", timeout=10000)
    page.wait_for_timeout(400)
    reduce_switch = page.get_by_role("switch", name="Reducir animaciones", exact=True)
    reduce_switch.scroll_into_view_if_needed()
    reduce_switch.click()
    page.wait_for_timeout(400)
    check(reduce_switch.get_attribute("aria-checked") == "true", "Se activa «Reducir animaciones» en Ajustes › Apariencia")
    page.goto(reader_url, wait_until="networkidle")
    wait_reader(page)
    wait_frame_ready(page)
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(160)
    check(page.locator(".reader-page-turn").count() == 0, "Con movimiento reducido no aparece la hoja al pasar de página")
    page.wait_for_timeout(500)
    page.goto(BASE_URL + "#/settings/apariencia", wait_until="networkidle")
    page.wait_for_selector(".app-shell", timeout=10000)
    page.wait_for_timeout(400)
    page.get_by_role("switch", name="Reducir animaciones", exact=True).scroll_into_view_if_needed()
    page.get_by_role("switch", name="Reducir animaciones", exact=True).click()
    page.wait_for_timeout(400)
    page.goto(reader_url, wait_until="networkidle")
    wait_reader(page)
    wait_frame_ready(page)
    page.wait_for_timeout(400)
    page.keyboard.press("ArrowRight")
    page.wait_for_selector(".reader-page-turn", timeout=1000)
    check(page.locator(".reader-page-turn").count() == 1, "Al desactivar el movimiento reducido vuelve el efecto de pasar página")
    page.wait_for_timeout(800)

    # 8. Panel «Escuchar»: voz web gratuita del dispositivo.
    open_panel(page, "Escuchar el libro")
    check(page.locator(".reader-sheet--listen").count() == 1, "El botón de escuchar abre el panel «Escuchar»")
    panel_text = page.locator(".reader-sheet__panel").inner_text()
    check("lectura en voz alta" in panel_text.lower(), "El panel explica la lectura en voz alta")
    check("voz gratuita de tu dispositivo" in panel_text, "El panel indica que usa la voz gratuita del dispositivo")
    check("sin cuentas, claves ni conexión" in panel_text, "El panel aclara que la voz web no necesita cuentas, claves ni conexión")
    check(page.get_by_role("button", name="Escuchar desde aquí").count() == 1, "El panel ofrece «Escuchar desde aquí»")
    check(page.locator(".reader-listen__status").inner_text().strip() == "Listo para escuchar.", "Antes de empezar, el estado es «Listo para escuchar.»")
    rate_group = page.get_by_role("radiogroup", name="Velocidad de lectura")
    rate_labels = [label.strip() for label in rate_group.get_by_role("radio").all_inner_texts()]
    check(rate_labels == ["0,8×", "1×", "1,25×", "1,5×"], f"Velocidades disponibles: {rate_labels}")
    check(radio_checked(page, "Velocidad de lectura", "1×"), "La velocidad inicial es 1×")
    voice_select = page.get_by_role("combobox", name="Voz de la lectura")
    voice_labels = [label.strip() for label in voice_select.locator("option").all_inner_texts()]
    check(voice_labels == ["Automática (la del libro)", "Voz de prueba (es) · es-ES", "Test Voice (en) · en-US"], f"El selector de voz lista las voces del sistema: {voice_labels}")
    shot(page, "322-panel-escuchar.png")

    # 9. Escuchar: habla el primer bloque, lo resalta y muestra la barra flotante.
    page.evaluate("() => window.__speech.reset()")
    page.get_by_role("button", name="Escuchar desde aquí").click()
    page.wait_for_timeout(450)
    spoken = page.evaluate("() => window.__speech.state.spoken")
    check(len(spoken) == 1, f"Al pulsar «Escuchar desde aquí» se pide leer el primer bloque ({len(spoken)})")
    first_spoken = spoken[0] if spoken else {"text": "", "lang": "", "rate": 0, "voice": None}
    check(len(first_spoken["text"]) > 0 and first_spoken["text"] in frame_text(page, ".pliego-tts-current"), "Lo que se lee coincide con el párrafo resaltado en el libro")
    check(first_spoken["lang"] == "es" and first_spoken["rate"] == 1 and first_spoken["voice"] is None, f"Se usa el idioma del libro, velocidad 1× y voz automática ({first_spoken})")
    check(page.locator(".reader-listen__status").inner_text().strip() == "Leyendo en voz alta…", "El estado del panel pasa a «Leyendo en voz alta…»")
    snippet = page.locator(".reader-listen__snippet").inner_text().strip()
    check(snippet == first_spoken["text"] or first_spoken["text"].startswith(snippet), "El panel muestra el fragmento que se está escuchando")
    bar = page.locator(".reader-ttsbar")
    check(bar.count() == 1 and "Leyendo en voz alta" in bar.inner_text(), "Mientras suena aparece la barra flotante «Leyendo en voz alta»")
    check(frame_count(page, ".pliego-tts-current") == 1, "El párrafo que suena queda resaltado dentro del libro")
    shot(page, "323-escuchando.png")

    # 10. Al terminar un bloque se pasa al siguiente y el resaltado avanza.
    highlight_first = frame_text(page, ".pliego-tts-current")
    page.evaluate("() => window.__speech.finish()")
    page.wait_for_timeout(500)
    spoken = page.evaluate("() => window.__speech.state.spoken")
    check(len(spoken) == 2, "Al terminar un bloque se pide leer el siguiente")
    check(spoken[1]["text"] != first_spoken["text"], "El segundo bloque es distinto del primero")
    highlight_second = frame_text(page, ".pliego-tts-current")
    check(highlight_second != highlight_first and spoken[1]["text"] in highlight_second, "El resaltado se mueve al nuevo párrafo que suena")
    snippet = page.locator(".reader-listen__snippet").inner_text().strip()
    check(spoken[1]["text"] in snippet and snippet != first_spoken["text"], "El panel actualiza el fragmento en curso")

    # 11. Con el panel cerrado, la barra flotante permite pausar, reanudar y detener.
    close_panel(page)
    bar = page.locator(".reader-ttsbar")
    check(bar.count() == 1 and "is-raised" in (bar.get_attribute("class") or ""), "Al cerrar el panel queda la barra flotante, por encima de la barra inferior")
    shot(page, "324-barra-voz.png")
    page.get_by_role("button", name="Pausar la lectura").click()
    page.wait_for_timeout(300)
    check("En pausa" in bar.inner_text(), "«Pausar la lectura» deja la barra en «En pausa»")
    check(page.evaluate("() => window.__speech.state.pauses") >= 1, "Pausar llama a speechSynthesis.pause()")
    page.get_by_role("button", name="Reanudar la lectura").click()
    page.wait_for_timeout(300)
    check("Leyendo en voz alta" in bar.inner_text(), "«Reanudar la lectura» vuelve a «Leyendo en voz alta»")
    check(page.evaluate("() => window.__speech.state.resumes") >= 1, "Reanudar llama a speechSynthesis.resume()")
    page.get_by_role("button", name="Detener la lectura").click()
    page.wait_for_timeout(350)
    check(page.locator(".reader-ttsbar").count() == 0, "«Detener la lectura» quita la barra flotante")
    check(frame_count(page, ".pliego-tts-current") == 0, "Al detener se quita el resaltado del libro")
    check(page.evaluate("() => window.__speech.state.cancels") >= 1, "Al detener se cancela la voz del navegador")

    # 12. Voz y velocidad: se aplican al momento y se recuerdan al recargar.
    open_panel(page, "Escuchar el libro")
    page.evaluate("() => window.__speech.reset()")
    radio(page, "Velocidad de lectura", "1,5×")
    page.wait_for_timeout(250)
    voice_select = page.get_by_role("combobox", name="Voz de la lectura")
    voice_select.select_option(label="Test Voice (en) · en-US")
    page.wait_for_timeout(250)
    stored = json.loads(page.evaluate("() => localStorage.getItem('folio.reader.tts')") or "{}")
    check(stored == {"voiceId": "en-1", "rate": 1.5}, f"Voz y velocidad se guardan en el dispositivo ({stored})")
    page.get_by_role("button", name="Escuchar desde aquí").click()
    page.wait_for_timeout(450)
    last = page.evaluate("() => window.__speech.last()")
    check(last["rate"] == 1.5, f"La velocidad elegida se aplica a la voz ({last['rate']})")
    check(last["voice"] == "en-1" and last["lang"] == "en-US", f"Se usa la voz elegida y su idioma ({last['voice']}, {last['lang']})")
    page.get_by_role("button", name="Detener", exact=True).click()
    page.wait_for_timeout(300)
    close_panel(page)
    page.reload(wait_until="networkidle")
    wait_reader(page)
    wait_frame_ready(page)
    open_panel(page, "Escuchar el libro")
    check(radio_checked(page, "Velocidad de lectura", "1,5×"), "Tras recargar se recuerda la velocidad 1,5×")
    check(page.get_by_role("combobox", name="Voz de la lectura").input_value() == "en-1", "Tras recargar se recuerda la voz elegida")
    radio(page, "Velocidad de lectura", "1×")
    page.get_by_role("combobox", name="Voz de la lectura").select_option(label="Automática (la del libro)")
    page.wait_for_timeout(250)
    close_panel(page)

    check(len(errors) == 0, f"Escritorio: sin errores de consola ({len(errors)}): {errors[:3]}")
    context.close()


# ------------------------------------------------------------ móvil/Android ---
def test_android(browser: Browser) -> None:
    print("\n== Móvil 390×844 · APK Android simulado (TextToSpeech nativo) ==")
    context: BrowserContext = browser.new_context(
        viewport=MOBILE, locale="es-ES", is_mobile=True, has_touch=True, device_scale_factor=2
    )
    context.add_init_script(FAKE_ANDROID_BRIDGE)
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)

    # 1. Biblioteca, importación y apertura en móvil.
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=10000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".app-header", timeout=15000)
    page.wait_for_timeout(400)
    import_files(page, ["cuaderno-de-faros.epub"])
    finish_import(page)
    page.wait_for_selector(".shelf-section--all .book-card", timeout=10000)
    open_book_from_library(page, "Cuaderno de faros")
    page.locator(".detail__actions--primary button").first.click()
    wait_reader(page)
    wait_text(page, "La costa amaneció")

    # 2. Pantalla encendida mediante el puente nativo (WebView.setKeepScreenOn).
    state = android_state(page)
    check(state["screenOn"] == [True], f"Al abrir el lector en Android se llama a setKeepScreenOn(true) ({state['screenOn']})")

    # 3. Ajustes de lectura en móvil: los dos interruptores y el puente nativo.
    open_panel(page, "Opciones de lectura")
    effect_switch = page.get_by_role("switch", name="Efecto de pasar página", exact=True)
    awake_switch = page.get_by_role("switch", name="Mantener la pantalla encendida", exact=True)
    check(effect_switch.count() == 1 and awake_switch.count() == 1, "Móvil: los ajustes de lectura muestran los dos interruptores nuevos")
    check(effect_switch.get_attribute("aria-checked") == "true" and awake_switch.get_attribute("aria-checked") == "true", "Móvil: ambos vienen activados por defecto")
    scroll_panel_to_end(page)
    shot(page, "325-movil-ajustes-lectura.png")
    awake_switch.click()
    page.wait_for_timeout(350)
    state = android_state(page)
    check(state["screenOn"] == [True, False], f"Móvil: desactivar la pantalla encendida llama a setKeepScreenOn(false) ({state['screenOn']})")
    awake_switch.click()
    page.wait_for_timeout(350)
    state = android_state(page)
    check(state["screenOn"] == [True, False, True], f"Móvil: reactivarla vuelve a llamar a setKeepScreenOn(true) ({state['screenOn']})")
    close_panel(page)

    # 4. Panel «Escuchar» con el TextToSpeech de Android.
    open_panel(page, "Escuchar el libro")
    panel_text = page.locator(".reader-sheet__panel").inner_text()
    check("motor de texto a voz de Android" in panel_text, "En Android el panel indica que usa el motor de texto a voz del sistema")
    check(page.get_by_role("combobox", name="Voz de la lectura").count() == 0, "En Android no hay selector de voces: la voz la pone el sistema")
    shot(page, "326-movil-android-escuchar.png")
    page.get_by_role("button", name="Escuchar desde aquí").click()
    page.wait_for_timeout(450)
    state = android_state(page)
    check(len(state["calls"]) == 1, "Al pulsar «Escuchar desde aquí» se llama a PliegoAndroid.ttsSpeak")
    call = state["calls"][0] if state["calls"] else {"text": "", "lang": "", "rate": 0}
    check(call["text"] in frame_text(page, ".pliego-tts-current") and len(call["text"]) > 0, "ttsSpeak recibe el texto del párrafo resaltado")
    check(call["lang"] == "es" and call["rate"] == 1, f"ttsSpeak recibe el idioma del libro y la velocidad ({call['lang']}, {call['rate']})")
    check(page.locator(".reader-listen__status").inner_text().strip() == "Leyendo en voz alta…", "El panel muestra «Leyendo en voz alta…»")
    check(frame_count(page, ".pliego-tts-current") == 1, "El párrafo que suena queda resaltado en el libro")

    # 5. Eventos del puente: start mantiene la lectura y done pasa al siguiente bloque.
    emit_tts(page, {"type": "start"})
    page.wait_for_timeout(200)
    check(page.locator(".reader-listen__status").inner_text().strip() == "Leyendo en voz alta…", "El evento start de MainActivity mantiene el estado «Leyendo en voz alta…»")
    first_text = call["text"]
    emit_tts(page, {"type": "done"})
    page.wait_for_timeout(450)
    state = android_state(page)
    check(len(state["calls"]) == 2 and state["calls"][1]["text"] != first_text, "El evento done de MainActivity pide leer el siguiente bloque")
    check(state["calls"][1]["text"] in frame_text(page, ".pliego-tts-current"), "El resaltado avanza con el nuevo bloque")

    # 6. Barra flotante en móvil: pausar (ttsStop), reanudar (ttsSpeak) y detener.
    close_panel(page)
    bar = page.locator(".reader-ttsbar")
    check(bar.count() == 1 and "is-raised" in (bar.get_attribute("class") or ""), "Móvil: al cerrar el panel queda la barra flotante de voz")
    shot(page, "327-movil-android-barra.png")
    page.get_by_role("button", name="Pausar la lectura").click()
    page.wait_for_timeout(300)
    state = android_state(page)
    check("En pausa" in bar.inner_text(), "Móvil: «Pausar la lectura» deja la barra en «En pausa»")
    check(state["stops"] >= 1, "Móvil: pausar detiene el TextToSpeech con ttsStop()")
    calls_before_resume = len(state["calls"])
    page.get_by_role("button", name="Reanudar la lectura").click()
    page.wait_for_timeout(350)
    state = android_state(page)
    check("Leyendo en voz alta" in bar.inner_text(), "Móvil: «Reanudar la lectura» vuelve a «Leyendo en voz alta»")
    check(len(state["calls"]) == calls_before_resume + 1, "Móvil: reanudar vuelve a pedir el bloque actual a ttsSpeak")
    stops_before = state["stops"]
    page.get_by_role("button", name="Detener la lectura").click()
    page.wait_for_timeout(350)
    state = android_state(page)
    check(page.locator(".reader-ttsbar").count() == 0, "Móvil: «Detener la lectura» quita la barra")
    check(frame_count(page, ".pliego-tts-current") == 0, "Móvil: al detener se quita el resaltado")
    check(state["stops"] > stops_before, "Móvil: al detener se llama a ttsStop()")

    # 7. Al acabar un capítulo se pide el siguiente y la voz sigue leyendo.
    open_panel(page, "Escuchar el libro")
    page.get_by_role("button", name="Escuchar desde aquí").click()
    page.wait_for_timeout(400)
    chapter_before = page.locator(".reader-top__chapter").inner_text().strip()
    calls_before = len(android_state(page)["calls"])
    advanced = False
    for _ in range(500):
        emit_tts(page, {"type": "done"})
        page.wait_for_timeout(20)
        chapter_now = page.locator(".reader-top__chapter").inner_text().strip()
        if chapter_now and chapter_now != chapter_before:
            advanced = True
            break
    state = android_state(page)
    check(advanced, f"Móvil: al terminar el capítulo se pasa solo al siguiente ({chapter_before} → {page.locator('.reader-top__chapter').inner_text().strip()})")
    check(len(state["calls"]) > calls_before, "Móvil: la voz sigue leyendo en el capítulo nuevo")
    check(page.locator(".reader-listen__status").inner_text().strip() == "Leyendo en voz alta…", "Móvil: el estado sigue siendo «Leyendo en voz alta…» tras cambiar de capítulo")
    page.get_by_role("button", name="Detener", exact=True).click()
    page.wait_for_timeout(300)

    # 8. Si el puente rechaza la lectura, el panel muestra el error.
    page.evaluate("() => { window.__android.reject = true; }")
    page.get_by_role("button", name="Escuchar desde aquí").click()
    page.wait_for_timeout(400)
    error_box = page.locator(".reader-listen__error")
    check(error_box.count() == 1 and "No se pudo iniciar la voz" in error_box.inner_text(), "Móvil: si ttsSpeak rechaza la lectura se explica el error en el panel")
    check(page.locator(".reader-listen__status").inner_text().strip() == "Listo para escuchar.", "Móvil: tras el error la lectura queda detenida")
    page.evaluate("() => { window.__android.reject = false; }")
    close_panel(page)

    check(len(errors) == 0, f"Móvil: sin errores de consola ({len(errors)}): {errors[:3]}")
    context.close()


# ------------------------------------------------------------- PWA ---
def test_pwa(browser: Browser) -> None:
    print("\n== PWA · actualización automática ==")
    context: BrowserContext = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".app-header", timeout=15000)
    sw = page.evaluate("async () => (await fetch('sw.js')).text()")
    check("skipWaiting" in sw, "El service worker generado activa skipWaiting: el nuevo toma el control sin esperar")
    check("clientsClaim" in sw, "El service worker generado reclama las pestañas abiertas (clientsClaim)")
    check("cleanupOutdatedCaches" in sw, "El service worker generado limpia cachés antiguas (cleanupOutdatedCaches)")
    manifest = page.evaluate("async () => (await fetch('manifest.webmanifest')).json()")
    check("escucha en voz alta" in manifest.get("description", ""), f"El manifiesto describe la lectura en voz alta ({manifest.get('description')})")
    sources = page.evaluate("() => Array.from(document.querySelectorAll('script[src]')).map((el) => el.getAttribute('src'))")
    bundle = ""
    for src in sources:
        bundle += page.evaluate("async (url) => (await fetch(url)).text()", src)
    check("Nueva versión de Pliego" not in bundle, "La app compilada ya no muestra el aviso «Nueva versión de Pliego»")
    check("listo para funcionar sin conexión" in bundle, "Se mantiene el aviso de que la app queda lista para funcionar sin conexión")
    check(len(errors) == 0, f"PWA: sin errores de consola ({len(errors)}): {errors[:3]}")
    context.close()


def main() -> int:
    print(f"Pliego · E2E de voz, pasar página, pantalla encendida y PWA · {BASE_URL}")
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
            test_web(browser)
            test_android(browser)
            test_pwa(browser)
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
