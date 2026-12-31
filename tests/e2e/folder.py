#!/usr/bin/env python3
"""
Prueba E2E de Herramientas › «Revisar una carpeta» (0.17.0): la utilidad que
solo existe en el APK Android y en la app de Windows y que revisa una carpeta
elegida del dispositivo sin importarla a la biblioteca.

Se recorre la compilación de producción servida bajo /Oraculo/ con Chromium y
se simulan los dos puentes nativos con la misma forma que tienen de verdad:

  * Android: `window.PliegoAndroid.pickFolder()`, `writeFolderFile(token,
    index, base64)` y `deleteFolderFile(token, index)`, más la URL local
    `/__pliego_folder/<token>/<índice>` que sirve MainActivity (aquí se
    intercepta fetch y se sirven los bytes reales de la carpeta de prueba).
  * Windows (Electron): `window.PliegoDesktop.pickFolder()`,
    `readFolderFile(index)`, `writeFolderFile(index, bytes)` y
    `deleteFolderFile(index)`.

Comprueba: tarjeta y pantalla solo con puente nativo (en la web hay tres
tarjetas y la ruta avisa de que hace falta la app); elegir carpeta; resumen;
duplicados, archivos de 0 KB y dañados con casillas; borrado en lote con
confirmación; solo lectura cuando Android no da permiso de escritura;
metadatos de los EPUB de la carpeta comparados con la biblioteca, campos
bloqueados respetados y escritura en el propio archivo (se leen los bytes
escritos y se abre su OPF); carpeta ordenada tras limpiar; vista móvil.

Genera las capturas 355–360 en `capturas/`.
Uso:
    npm run build && npm run preview:public     # en otra terminal
    python3 tests/e2e/folder.py
Variables opcionales:
    FOLIO_URL        URL base (por defecto http://localhost:4173/Oraculo/)
    FOLIO_CAPTURAS   carpeta de salida (por defecto <proyecto>/capturas)
    FOLIO_CHROMIUM   ruta del ejecutable de Chromium (por defecto /usr/bin/chromium si existe)
"""
from __future__ import annotations

import base64
import io
import json
import os
import re
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any

from playwright.sync_api import Browser, Page, sync_playwright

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


# ------------------------------------------------------------------ helpers ---
def settle(page: Page, ms: int = 350) -> None:
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=9000)
    except Exception:
        page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
        page.wait_for_timeout(400)
    page.wait_for_timeout(ms)


def shot(page: Page, name: str, anchor: str | None = None, offset: int = 0, center: bool = False) -> Path:
    page.evaluate("() => document.querySelectorAll('.toast__close').forEach((button) => button.click())")
    if anchor:
        page.evaluate(
            """([selector, offset, center]) => {
              const el = document.querySelector(selector);
              if (!el) return;
              el.scrollIntoView({ block: center ? 'center' : 'start' });
              if (center) return;
              window.scrollBy(0, -offset);
              let parent = el.parentElement;
              while (parent) {
                const style = getComputedStyle(parent);
                if (/(auto|scroll)/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight) {
                  parent.scrollTop -= offset;
                  break;
                }
                parent = parent.parentElement;
              }
            }""",
            [anchor, offset, center],
        )
    page.wait_for_timeout(450)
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


def text_of(page: Page, selector: str) -> str:
    locator = page.locator(selector)
    if locator.count() == 0:
        return ""
    return " ".join((locator.first.inner_text() or "").split())


def wait_toast(page: Page, timeout: int = 10000) -> str:
    page.wait_for_selector(".toast", timeout=timeout)
    return " ".join(page.locator(".toast").last.inner_text().split())


def overflow_x(page: Page) -> float:
    return page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")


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


def open_metadata_panel(page: Page) -> None:
    toggle = page.locator("[data-testid=metadata-toggle]")
    if toggle.count() == 0:
        return
    if toggle.first.get_attribute("aria-expanded") != "true":
        toggle.first.click()
    page.wait_for_selector("[data-testid=metadata-panel]", timeout=5000)
    page.wait_for_timeout(200)


def sim_state(page: Page) -> dict[str, Any]:
    """Estado del puente simulado (sin los bytes, para poder imprimirlo)."""
    return page.evaluate(
        """() => {
            const s = window.__folderSim;
            return { picks: s.picks, deleted: s.deleted, backups: s.backups, written: s.written.map((w) => ({ index: w.index, path: w.path, size: w.size })), files: Object.keys(s.files).length };
        }"""
    )


def written_bytes(page: Page, path: str) -> bytes | None:
    b64 = page.evaluate(
        """(path) => {
            const list = window.__folderSim.written.filter((item) => item.path === path);
            return list.length ? list[list.length - 1].b64 : null;
        }""",
        path,
    )
    return base64.b64decode(b64) if b64 else None


def epub_opf(data: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        opf_name = next(name for name in archive.namelist() if name.lower().endswith(".opf"))
        return archive.read(opf_name).decode("utf-8")


# ------------------------------------------------------------- carpeta prueba ---
def variant_epub_bytes() -> bytes:
    """Copia de «Cuaderno de faros» con otros metadatos (para que haya cambios)."""
    source = zipfile.ZipFile(FIX / "cuaderno-de-faros.epub")
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as target:
        for info in source.infolist():
            data = source.read(info.filename)
            if info.filename == "OEBPS/content.opf":
                text = data.decode("utf-8")
                text = text.replace("<dc:title>Cuaderno de faros</dc:title>", "<dc:title>Cuaderno de faros (borrador)</dc:title>")
                text = text.replace("<dc:publisher>Ediciones del Acantilado</dc:publisher>", "<dc:publisher>Autoedición</dc:publisher>")
                text = re.sub(r"\s*<dc:description>.*?</dc:description>", "", text, flags=re.S)
                data = text.encode("utf-8")
            target.writestr(info, data)
    return buffer.getvalue()


def build_folder() -> list[dict[str, Any]]:
    """Carpeta temporal con duplicados, un 0 KB, un PDF dañado y metadatos distintos."""
    base = Path(tempfile.mkdtemp(prefix="pliego-carpeta-"))
    variant = variant_epub_bytes()
    files: dict[str, bytes] = {
        "cuaderno-de-faros.epub": variant,
        "duplicado/cuaderno-de-faros.epub": variant,
        "el-nombre-del-viento.epub": (FIX / "el-nombre-del-viento.epub").read_bytes(),
        "sub/ajeno.mobi": (FIX / "carpeta-prueba" / "sub" / "ajeno.mobi").read_bytes(),
        "sub/cartas-del-faro.txt": (FIX / "cartas-del-faro.txt").read_bytes(),
        "sub/danado.pdf": (FIX / "danado.pdf").read_bytes(),
        "sub/mas/.oculto.txt": (FIX / "carpeta-prueba" / "sub" / "mas" / ".oculto.txt").read_bytes(),
        "sub/mas/notas-de-taller.txt": (FIX / "notas-de-taller.txt").read_bytes(),
        "sub/vacio.txt": b"",
    }
    entries: list[dict[str, Any]] = []
    for index, path in enumerate(sorted(files)):
        target = base / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(files[path])
        entries.append(
            {
                "index": index,
                "path": path,
                "name": target.name,
                "size": len(files[path]),
                "b64": base64.b64encode(files[path]).decode("ascii"),
            }
        )
    return entries


# --------------------------------------------------------- puentes simulados ---
BRIDGE_SCRIPT = """
(() => {
  const seed = __PAYLOAD__;
  const decode = (b64) => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  };
  const encode = (bytes) => {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(bin);
  };
  const state = {
    writable: __WRITABLE__,
    files: {},
    meta: {},
    backups: [],
    deleted: [],
    picks: 0,
    written: [],
  };
  for (const item of seed) {
    state.files[item.index] = decode(item.b64);
    state.meta[item.index] = { path: item.path, name: item.name, size: item.size };
  }
  window.__folderSim = state;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const match = /__pliego_folder\\/([^/]+)\\/(\\d+)/.exec(url);
    if (match) {
      const bytes = state.files[Number(match[2])];
      if (!bytes) return new Response('', { status: 404 });
      return new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
    }
    return realFetch(input, init);
  };
  const listing = () => {
    const files = [];
    for (const key of Object.keys(state.meta).map(Number).sort((a, b) => a - b)) {
      const bytes = state.files[key];
      if (!bytes) continue;
      const meta = state.meta[key];
      files.push({ index: key, path: meta.path, name: meta.name, size: bytes.length, url: '/__pliego_folder/t1/' + key });
    }
    return files;
  };
  if (__ANDROID__) {
    window.PliegoAndroid = {
      version: () => '0.18.0',
      pickFolder() {
        state.picks += 1;
        const payload = { name: 'carpeta-prueba', token: 't1', writable: state.writable, files: listing() };
        setTimeout(() => {
          if (window.__pliegoFolderResult) window.__pliegoFolderResult(JSON.stringify(payload));
        }, 20);
        return true;
      },
      writeFolderFile(token, index, base64) {
        if (!state.writable) return JSON.stringify({ ok: false, error: 'Android no ha dado permiso de escritura para esta carpeta.' });
        const bytes = decode(base64);
        state.files[index] = bytes;
        const meta = state.meta[index] || { name: 'archivo', path: String(index) };
        state.written.push({ index, path: meta.path, size: bytes.length, b64: base64 });
        const backup = meta.name + '.pliego-bak';
        state.backups.push(backup);
        return JSON.stringify({ ok: true, backup });
      },
      deleteFolderFile(token, index) {
        if (!state.writable) return JSON.stringify({ ok: false, error: 'Android no ha dado permiso para borrar en esta carpeta.' });
        const meta = state.meta[index] || { path: String(index) };
        delete state.files[index];
        state.deleted.push(meta.path);
        return JSON.stringify({ ok: true });
      },
    };
  }
  if (__DESKTOP__) {
    window.PliegoDesktop = {
      platform: 'win32',
      version: async () => '0.18.0',
      pickFolder: async () => {
        state.picks += 1;
        return {
          name: 'carpeta-prueba',
          path: 'C:\\\\Users\\\\Pliego\\\\carpeta-prueba',
          files: listing().map((item) => ({ index: item.index, path: item.path, name: item.name, size: item.size })),
        };
      },
      readFolderFile: async (index) => {
        const bytes = state.files[index];
        if (!bytes) throw new Error('El archivo ya no está en la carpeta.');
        return bytes.slice();
      },
      writeFolderFile: async (index, data) => {
        if (!state.writable) return { ok: false, error: 'Este equipo no permite escribir en la carpeta elegida.' };
        const bytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data);
        state.files[index] = bytes;
        const meta = state.meta[index] || { name: 'archivo', path: String(index) };
        state.written.push({ index, path: meta.path, size: bytes.length, b64: encode(bytes) });
        const backup = meta.name + '.pliego-bak';
        state.backups.push(backup);
        return { ok: true, backup };
      },
      deleteFolderFile: async (index) => {
        if (!state.writable) return { ok: false, error: 'Este equipo no permite borrar en la carpeta elegida.' };
        const meta = state.meta[index] || { path: String(index) };
        delete state.files[index];
        state.deleted.push(meta.path);
        return { ok: true };
      },
    };
  }
})();
"""


def bridge_script(entries: list[dict[str, Any]], *, android: bool, desktop: bool, writable: bool = True) -> str:
    payload = json.dumps([{k: e[k] for k in ("index", "path", "name", "size", "b64")} for e in entries])
    script = BRIDGE_SCRIPT.replace("__PAYLOAD__", payload)
    script = script.replace("__ANDROID__", "true" if android else "false")
    script = script.replace("__DESKTOP__", "true" if desktop else "false")
    script = script.replace("__WRITABLE__", "true" if writable else "false")
    return script


def lock_library_title(page: Page, new_title: str) -> None:
    """Abre «Cuaderno de faros» en la biblioteca y le pone un título a mano (bloqueado)."""
    go_library(page)
    open_book_from_library(page, "Cuaderno de faros")
    open_metadata_panel(page)
    page.locator("[data-testid=metadata-edit-title]").click()
    page.locator("[data-testid=metadata-edit-input-title]").fill(new_title)
    page.locator("[data-testid=metadata-save-title]").click()
    toast = wait_toast(page)
    check(toast == "«Título» guardado a mano y bloqueado.", f"El título de la biblioteca se escribe a mano y queda bloqueado ({toast})")
    settle(page)


# ------------------------------------------------------------------ Android ---
def test_android(browser: Browser, entries: list[dict[str, Any]]) -> None:
    print("\n== Android simulado (APK) 1440x900 · Revisar una carpeta ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    context.add_init_script(bridge_script(entries, android=True, desktop=False, writable=False))
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)

    # Biblioteca con «Cuaderno de faros» y su título bloqueado.
    import_files(page, ["cuaderno-de-faros.epub"])
    lock_library_title(page, "Cuaderno de faros (edición de Pliego)")

    # Herramientas: cuatro tarjetas y la nueva.
    page.goto(BASE_URL + "#/herramientas", wait_until="networkidle")
    page.wait_for_selector("[data-testid=tools-screen]", timeout=8000)
    check(page.locator(".tool-card").count() == 4, "En el APK Android, Herramientas tiene cuatro tarjetas")
    card = page.locator("[data-testid=tool-device-folder]")
    check(card.count() == 1 and "Revisar una carpeta" in card.inner_text(), "La cuarta tarjeta es «Revisar una carpeta»")
    check("Cuatro utilidades" in text_of(page, ".page-header, .tools-screen"), "El subtítulo de Herramientas habla de cuatro utilidades")
    card.get_by_role("button", name="Revisar una carpeta").click()
    page.wait_for_selector("[data-testid=folder-screen]", timeout=8000)
    page.wait_for_timeout(300)
    check(page.url.endswith("#/herramientas/carpeta"), f"La tarjeta lleva a /herramientas/carpeta ({page.url})")
    check("Elige una carpeta para revisarla" in text_of(page, "[data-testid=folder-screen]"), "Sin carpeta elegida, la pantalla explica para qué sirve")

    # 1. Primera elección sin permiso de escritura (solo lectura).
    page.locator("[data-testid=folder-pick]").first.click()
    page.wait_for_selector("[data-testid=folder-head]", timeout=15000)
    page.wait_for_selector("[data-testid=folder-summary]", timeout=20000)
    page.wait_for_selector("[data-testid=folder-meta-item]", timeout=20000)
    check("Solo lectura" in text_of(page, "[data-testid=folder-head]"), "Si Android no da escritura, la cabecera lo marca como «Solo lectura»")
    readonly_note = text_of(page, "[data-testid=folder-readonly-note]")
    check("Android no ha dado permiso de escritura" in readonly_note, f"El aviso explica por qué no se puede borrar ni escribir ({readonly_note[:80]})")
    check(page.locator("[data-testid=folder-delete-button]").is_disabled(), "En solo lectura, el botón de borrar está desactivado")
    check(page.locator("[data-testid=folder-meta-apply]").is_disabled(), "En solo lectura, el botón de escribir metadatos está desactivado")
    check(page.locator("[data-testid=folder-meta-readonly]").count() == 1, "La sección de metadatos avisa de que hace falta permiso de escritura")

    # 2. Segunda elección con permiso de escritura.
    page.evaluate("() => { window.__folderSim.writable = true; }")
    page.locator("[data-testid=folder-pick]").click()
    page.wait_for_selector("[data-testid=folder-group-duplicate]", timeout=20000)
    page.wait_for_selector("[data-testid=folder-group-damaged]", timeout=20000)
    page.wait_for_selector("[data-testid=folder-group-empty]", timeout=20000)
    page.wait_for_selector("[data-testid=folder-meta-item]", timeout=20000)
    page.wait_for_timeout(300)
    head = text_of(page, "[data-testid=folder-head]")
    check("Se puede borrar y escribir" in head and "App Android" in head, f"Con permiso, la cabecera dice que se puede borrar y escribir y que es la app Android ({head})")
    check("9 archivos" in head, f"La cabecera cuenta los nueve archivos de la carpeta y sus subcarpetas ({head})")
    summary = text_of(page, "[data-testid=folder-summary]")
    check("6 archivos analizados" in summary, f"El resumen cuenta los seis archivos analizados ({summary[:90]})")
    check("3 grupos con avisos" in summary and "4 archivos señalados" in summary, f"El resumen cuenta tres grupos y cuatro archivos señalados ({summary[:110]})")
    check("1 archivo omitido" in summary, "El resumen avisa del archivo oculto omitido")
    dup_group = page.locator("[data-testid=folder-group-duplicate]")
    check("«cuaderno-de-faros.epub» · 2 copias" in text_of(page, "[data-testid=folder-group-duplicate]"), "El grupo de duplicados nombra las dos copias idénticas")
    check("Conservar" in dup_group.inner_text(), "El duplicado recomienda una copia para conservar")
    dup_items = dup_group.locator("[data-testid=folder-item]")
    check(dup_items.count() == 2, "El grupo de duplicados muestra las dos copias")
    keep = dup_group.locator("[data-testid=folder-item][data-path='cuaderno-de-faros.epub']")
    copy = dup_group.locator("[data-testid=folder-item][data-path='duplicado/cuaderno-de-faros.epub']")
    check(not keep.locator("input[type=checkbox]").is_checked(), "La copia recomendada para conservar viene desmarcada")
    check(copy.locator("input[type=checkbox]").is_checked(), "La copia sobrante viene marcada para borrar")
    check("Archivo vacío (0 KB)" in text_of(page, "[data-testid=folder-group-empty]"), "El grupo de 0 KB explica el archivo vacío")
    check("PDF truncado" in text_of(page, "[data-testid=folder-group-damaged]") and "%%EOF" in text_of(page, "[data-testid=folder-group-damaged]"), "El PDF dañado aparece con su motivo (PDF truncado)")
    check("danado.pdf" in text_of(page, "[data-testid=folder-group-damaged]"), "El archivo dañado es sub/danado.pdf")
    bar = text_of(page, "[data-testid=folder-delete-bar]")
    check("3 archivos seleccionados" in bar, f"Por defecto vienen marcados tres archivos para borrar ({bar})")
    delete_button = page.locator("[data-testid=folder-delete-button]")
    check("Borrar seleccionados (3)" in " ".join(delete_button.inner_text().split()), "El botón de borrado indica cuántos archivos se borrarán")
    shot(page, "355-carpeta-revision.png")

    # Casillas: desmarcar y volver a marcar.
    damaged_check = page.locator("[data-testid=folder-item][data-path='sub/danado.pdf'] input[type=checkbox]")
    damaged_check.uncheck()
    page.wait_for_timeout(200)
    check("2 archivos seleccionados" in text_of(page, "[data-testid=folder-delete-bar]"), "Desmarcar una casilla quita el archivo del lote")
    damaged_check.check()
    page.wait_for_timeout(200)
    check("3 archivos seleccionados" in text_of(page, "[data-testid=folder-delete-bar]"), "Volver a marcarla lo devuelve al lote")

    # 3. Borrado en lote con confirmación.
    delete_button.click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    dialog = page.locator("[role=dialog]")
    check("¿Borrar los archivos seleccionados de la carpeta?" in " ".join(dialog.inner_text().split()), "Borrar pide confirmación con un diálogo")
    check("No se puede deshacer" in " ".join(dialog.inner_text().split()), "El diálogo avisa de que el borrado no se puede deshacer")
    shot(page, "356-carpeta-borrar-confirmar.png")
    dialog.get_by_role("button", name="Borrar 3 archivos").click()
    toast = wait_toast(page)
    check(toast.startswith("Se borraron 3 archivos y se liberaron"), f"El borrado en lote avisa de lo liberado ({toast})")
    page.wait_for_function(
        "() => document.querySelector('[data-testid=folder-screen]')?.textContent.includes('Esta carpeta está ordenada')",
        timeout=20000,
    )
    settle(page)
    state = sim_state(page)
    check(
        sorted(state["deleted"]) == ["duplicado/cuaderno-de-faros.epub", "sub/danado.pdf", "sub/vacio.txt"],
        f"El puente Android solo borra los tres archivos marcados ({state['deleted']})",
    )
    check("Última limpieza: 3 archivos borrados" in text_of(page, "[data-testid=folder-delete-result]"), "La pantalla resume la limpieza hecha")
    check("Esta carpeta está ordenada" in text_of(page, "[data-testid=folder-screen]"), "Tras borrar, la carpeta queda sin avisos")
    check("4 archivos analizados" in text_of(page, "[data-testid=folder-summary]"), "El resumen se recalcula con los archivos que quedan")
    check(page.locator("[data-testid=folder-group-duplicate]").count() == 0, "El grupo de duplicados desaparece tras borrar la copia")

    # 4. Metadatos de los EPUB: comparación con la biblioteca y campos bloqueados.
    meta_section = page.locator("[data-testid=folder-meta]")
    meta_items = page.locator("[data-testid=folder-meta-item]")
    check(meta_items.count() == 1, f"Solo el EPUB que coincide con la biblioteca entra en el plan de metadatos ({meta_items.count()})")
    meta_text = " ".join(meta_items.first.inner_text().split())
    check("cuaderno-de-faros.epub" in meta_text and "Mismo nombre" in meta_text, f"El EPUB se empareja con el libro por su nombre de archivo ({meta_text[:120]})")
    check("Libro en Pliego: «Cuaderno de faros (edición de Pliego)»" in meta_text, "El plan dice con qué libro de Pliego se corresponde")
    check("1 campo bloqueado sin tocar" in meta_text, "El plan avisa del campo bloqueado que no se tocará")
    check("Título:" in meta_text and "Cuaderno de faros (borrador)" in meta_text, "El título distinto aparece en la lista pero no se cambiará porque está bloqueado")
    changes = meta_items.first.locator(".folder-meta-item__changes li")
    change_fields = [changes.nth(i).get_attribute("data-field") for i in range(changes.count())]
    check("title" not in change_fields, f"El título bloqueado no está entre los cambios que se aplicarán ({change_fields})")
    check("publisher" in change_fields and "description" in change_fields, f"Editorial y descripción sí se aplicarán ({change_fields})")
    check("1 EPUB no coincide" in text_of(page, "[data-testid=folder-meta]"), "La sección avisa del EPUB de la carpeta que no está en la biblioteca")
    check("1 EPUB seleccionado" in text_of(page, "[data-testid=folder-meta-bar]"), "El EPUB con cambios viene seleccionado")
    check("1 con cambios pendientes" in text_of(page, "[data-testid=folder-meta-bar]"), "La barra cuenta los cambios pendientes")
    shot(page, "357-carpeta-metadatos.png", "[data-testid=folder-meta]", 120)
    page.locator("[data-testid=folder-meta-apply]").click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    dialog = page.locator("[role=dialog]")
    confirm_text = " ".join(dialog.inner_text().split())
    check("¿Escribir los metadatos en los EPUB de la carpeta?" in confirm_text, "Escribir metadatos pide confirmación")
    check(".pliego-bak" in confirm_text, "El diálogo avisa de la copia de seguridad .pliego-bak")
    dialog.get_by_role("button", name="Escribir en 1 EPUB").click()
    toast = wait_toast(page)
    check(toast == "Metadatos escritos en 1 EPUB.", f"La escritura avisa de cuántos EPUB se actualizaron ({toast})")
    page.wait_for_selector("[data-testid=folder-meta-result]", timeout=15000)
    settle(page)
    check("Última escritura: 1 EPUB actualizado" in text_of(page, "[data-testid=folder-meta-result]"), "La sección resume la última escritura")
    state = sim_state(page)
    check(state["backups"] == ["cuaderno-de-faros.epub.pliego-bak"], f"Antes de escribir se guarda la copia .pliego-bak ({state['backups']})")
    check([item["path"] for item in state["written"]] == ["cuaderno-de-faros.epub"], "El puente Android recibe la escritura del EPUB elegido")
    data = written_bytes(page, "cuaderno-de-faros.epub")
    opf = epub_opf(data) if data else ""
    check(bool(data) and data[:2] == b"PK", "Los bytes escritos son un EPUB (ZIP) válido")
    check("<dc:title>Cuaderno de faros (borrador)</dc:title>" in opf, "El OPF escrito conserva el título del archivo porque el campo está bloqueado")
    check("<dc:publisher>Ediciones del Acantilado</dc:publisher>" in opf, "El OPF escrito recibe la editorial de Pliego")
    check("Cuatro capítulos sobre un farero" in opf, "El OPF escrito recibe la descripción de Pliego")
    with zipfile.ZipFile(io.BytesIO(data or b"")) as archive:
        names = archive.namelist()
        first = archive.infolist()[0]
        check(names[0] == "mimetype" and first.compress_type == zipfile.ZIP_STORED, "El EPUB reescrito mantiene «mimetype» como primera entrada y sin comprimir")
        check("OEBPS/ch1.xhtml" in names and "OEBPS/images/faro.png" in names, "El EPUB reescrito conserva capítulos e imágenes")
    meta_text = " ".join(page.locator("[data-testid=folder-meta-item]").first.inner_text().split())
    check("Al día" in meta_text, f"Tras escribir, el EPUB queda «Al día» ({meta_text[:110]})")
    check("1 campo bloqueado sin tocar" in meta_text, "El aviso del campo bloqueado sigue visible después de escribir")
    shot(page, "358-carpeta-metadatos-escritos.png", "[data-testid=folder-meta-result]", 0, True)

    unexpected = [item for item in errors if "favicon" not in item]
    check(len(unexpected) == 0, f"Sin errores de consola con el puente Android simulado ({unexpected[:3]})")
    context.close()


# ------------------------------------------------------------------ Windows ---
def test_windows(browser: Browser, entries: list[dict[str, Any]]) -> None:
    print("\n== Windows simulado (Electron) 1440x900 · Revisar una carpeta ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    context.add_init_script(bridge_script(entries, android=False, desktop=True, writable=True))
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector(".library-empty, .book-card", timeout=15000)
    clear_all_local_data(page)
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".library-empty", timeout=10000)

    import_files(page, ["cuaderno-de-faros.epub"])
    lock_library_title(page, "Cuaderno de faros (edición de Pliego)")

    page.goto(BASE_URL + "#/herramientas", wait_until="networkidle")
    page.wait_for_selector("[data-testid=tools-screen]", timeout=8000)
    check(page.locator(".tool-card").count() == 4, "En la app de Windows, Herramientas también tiene cuatro tarjetas")
    page.locator("[data-testid=tool-device-folder]").get_by_role("button", name="Revisar una carpeta").click()
    page.wait_for_selector("[data-testid=folder-screen]", timeout=8000)
    page.locator("[data-testid=folder-pick]").first.click()
    page.wait_for_selector("[data-testid=folder-group-duplicate]", timeout=20000)
    page.wait_for_selector("[data-testid=folder-meta-item]", timeout=20000)
    page.wait_for_timeout(300)
    head = text_of(page, "[data-testid=folder-head]")
    check("App Windows" in head and "Se puede borrar y escribir" in head, f"La cabecera identifica la app de Windows y permite escribir ({head})")
    check(page.locator("[data-testid=folder-group-damaged]").count() == 1 and page.locator("[data-testid=folder-group-empty]").count() == 1, "El puente de escritorio lee la carpeta y encuentra dañados y 0 KB")
    shot(page, "359-escritorio-carpeta.png")

    # Borrar solo la copia duplicada: quitar la selección de cada grupo y marcar esa casilla.
    for group in page.locator("[data-testid^=folder-group-]").all():
        clear = group.get_by_role("button", name="Quitar selección")
        if clear.is_enabled():
            clear.click()
            page.wait_for_timeout(120)
    check(page.locator("[data-testid=folder-delete-button]").is_disabled(), "Sin casillas marcadas no se puede borrar")
    page.locator("[data-testid=folder-item][data-path='duplicado/cuaderno-de-faros.epub'] input[type=checkbox]").check()
    page.wait_for_timeout(200)
    check("1 archivo seleccionado" in text_of(page, "[data-testid=folder-delete-bar]"), "Marcar una casilla prepara el borrado de un solo archivo")
    page.locator("[data-testid=folder-delete-button]").click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    page.locator("[role=dialog]").get_by_role("button", name="Borrar 1 archivo").click()
    toast = wait_toast(page)
    check(toast.startswith("Se borró 1 archivo y se liberaron"), f"En Windows el borrado en lote avisa de lo liberado ({toast})")
    page.wait_for_function(
        "() => document.querySelector('[data-testid=folder-delete-result]') !== null",
        timeout=15000,
    )
    settle(page)
    state = sim_state(page)
    check(state["deleted"] == ["duplicado/cuaderno-de-faros.epub"], f"El puente de escritorio borra solo la copia marcada ({state['deleted']})")
    check(page.locator("[data-testid=folder-group-damaged]").count() == 1, "El PDF dañado sigue en la carpeta porque no estaba marcado")

    # Escribir metadatos desde el puente de escritorio.
    page.wait_for_selector("[data-testid=folder-meta-item]", timeout=15000)
    check(page.locator("[data-testid=folder-meta-item]").count() == 1, "Queda un solo EPUB que coincide con la biblioteca")
    page.locator("[data-testid=folder-meta-apply]").click()
    page.wait_for_selector("[role=dialog]", timeout=5000)
    page.locator("[role=dialog]").get_by_role("button", name="Escribir en 1 EPUB").click()
    toast = wait_toast(page)
    check(toast == "Metadatos escritos en 1 EPUB.", f"La escritura por el puente de escritorio termina bien ({toast})")
    page.wait_for_selector("[data-testid=folder-meta-result]", timeout=15000)
    settle(page)
    data = written_bytes(page, "cuaderno-de-faros.epub")
    opf = epub_opf(data) if data else ""
    check("<dc:publisher>Ediciones del Acantilado</dc:publisher>" in opf, "El OPF escrito en Windows recibe la editorial de Pliego")
    check("<dc:title>Cuaderno de faros (borrador)</dc:title>" in opf, "El OPF escrito en Windows respeta el título bloqueado")
    check("Al día" in " ".join(page.locator("[data-testid=folder-meta-item]").first.inner_text().split()), "Tras escribir en Windows, el EPUB queda «Al día»")

    unexpected = [item for item in errors if "favicon" not in item]
    check(len(unexpected) == 0, f"Sin errores de consola con el puente de escritorio simulado ({unexpected[:3]})")
    context.close()


# ------------------------------------------------------------------- móvil ---
def test_mobile(browser: Browser, entries: list[dict[str, Any]]) -> None:
    print("\n== Android simulado · móvil 390x844 ==")
    context = browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True, locale="es-ES")
    context.add_init_script(bridge_script(entries, android=True, desktop=False, writable=True))
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL + "#/herramientas", wait_until="networkidle")
    page.wait_for_selector("[data-testid=tools-screen]", timeout=15000)
    page.wait_for_timeout(400)
    check(page.locator("[data-testid=tool-device-folder]").count() == 1, "En móvil, Herramientas muestra la tarjeta de revisar una carpeta")
    check(overflow_x(page) <= 1, f"Herramientas no se desborda en móvil ({overflow_x(page)} px)")
    page.locator("[data-testid=tool-device-folder]").get_by_role("button", name="Revisar una carpeta").click()
    page.wait_for_selector("[data-testid=folder-screen]", timeout=8000)
    page.wait_for_timeout(300)
    check(overflow_x(page) <= 1, f"La pantalla de carpeta vacía no se desborda en móvil ({overflow_x(page)} px)")
    page.locator("[data-testid=folder-pick]").first.click()
    page.wait_for_selector("[data-testid=folder-group-duplicate]", timeout=20000)
    page.wait_for_selector("[data-testid=folder-meta-empty]", timeout=20000)
    page.wait_for_timeout(500)
    check(page.locator("[data-testid=folder-item]").count() == 4, "En móvil se ven los cuatro archivos señalados")
    check("Ningún EPUB de esta carpeta coincide" in text_of(page, "[data-testid=folder-meta-empty]"), "Sin biblioteca, la sección de metadatos explica que ningún EPUB coincide")
    check(overflow_x(page) <= 1, f"La revisión de carpeta no se desborda en móvil ({overflow_x(page)} px)")
    page.evaluate("() => { const bar = document.querySelector('[data-testid=folder-delete-bar]'); if (bar) bar.scrollIntoView({ block: 'center' }); }")
    page.wait_for_timeout(250)
    shot(page, "360-movil-carpeta.png")
    check(len(errors) == 0, f"Sin errores de consola en móvil ({errors[:2]})")
    context.close()


# --------------------------------------------------------------------- web ---
def test_web(browser: Browser) -> None:
    print("\n== Web normal (sin puente) 1440x900 ==")
    context = browser.new_context(viewport=DESKTOP, device_scale_factor=1, locale="es-ES")
    page = context.new_page()
    errors: list[str] = []
    watch_errors(page, errors)
    page.goto(BASE_URL + "#/herramientas", wait_until="networkidle")
    page.wait_for_selector("[data-testid=tools-screen]", timeout=15000)
    page.wait_for_timeout(300)
    check(page.locator(".tool-card").count() == 3, "En la web, Herramientas mantiene sus tres tarjetas")
    check(page.locator("[data-testid=tool-device-folder]").count() == 0, "La tarjeta de revisar una carpeta no aparece en la web")
    check("Tres utilidades" in text_of(page, "[data-testid=tools-screen]"), "El subtítulo de Herramientas habla de tres utilidades en la web")
    check("Revisar una carpeta" not in text_of(page, "[data-testid=tools-screen]"), "La web no menciona la utilidad de revisar una carpeta")
    page.goto(BASE_URL + "#/herramientas/carpeta", wait_until="networkidle")
    page.wait_for_selector("[data-testid=folder-screen]", timeout=10000)
    page.wait_for_timeout(300)
    text = text_of(page, "[data-testid=folder-screen]")
    check("Esta utilidad necesita acceso a tus carpetas" in text, "En la web, la ruta directa explica que hace falta la app Android o la de Windows")
    check("Solo disponible en la app Android y en la de Windows" in text, "El aviso dice en qué apps está disponible")
    check(page.locator("[data-testid=folder-pick]").count() == 0, "En la web no hay botón para elegir carpeta del dispositivo")
    check(len(errors) == 0, f"Sin errores de consola en la web ({errors[:2]})")
    context.close()


def main() -> int:
    print(f"Pliego · E2E de Herramientas › Revisar una carpeta · {BASE_URL}")
    for name in ("cuaderno-de-faros.epub", "el-nombre-del-viento.epub", "cartas-del-faro.txt", "danado.pdf", "notas-de-taller.txt"):
        if not (FIX / name).exists():
            print(f"Falta el archivo de prueba {name}.")
            return 2
    entries = build_folder()
    executable = os.environ.get("FOLIO_CHROMIUM") or ("/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=executable, args=["--no-sandbox"])
        try:
            test_android(browser, entries)
            test_windows(browser, entries)
            test_mobile(browser, entries)
            test_web(browser)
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
