#!/usr/bin/env python3
"""Genera todos los iconos de Pliego desde una sola marca vectorial.

Uso: python3 scripts/generate-icons.py
Requiere Playwright para Python y Chromium (el mismo entorno que las pruebas e2e).

La marca es un «pliego» abierto: una hoja plegada por la mitad (pliegue dorado
en el lomo), con dos líneas de tinta verde en la hoja izquierda (el original)
y dos líneas de latón en la derecha (la traducción), y un marcapáginas dorado
que asoma por el pliegue. Fondo verde petróleo con un degradado muy suave.

Salidas:
  diseno/icono/pliego-icono-1024.png        maestro (1024×1024, fondo opaco)
  diseno/icono/pliego-icono-fondo-1024.png  solo el fondo (sin la marca)
  public/icons/*.png + public/favicon.svg   iconos PWA y favicon
  android/res/mipmap-*/...                  iconos Android (legacy, adaptativo y monotema)
  capturas/120-*.png, capturas/121-*.png    capturas de cómo queda
"""
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_ICONS = ROOT / "public" / "icons"
DESIGN_DIR = ROOT / "diseno" / "icono"
ANDROID_RES = ROOT / "android" / "res"
CAPTURAS = ROOT / "capturas"
CHROMIUM = "/usr/bin/chromium"

# Paleta de Pliego (ver src/styles/tokens.css)
TILE_LIGHT = "#276D64"
TILE = "#1E5B54"
TILE_DARK = "#154640"
SHEET = "#FDFBF6"
SHEET_SHADE = "#F3ECDE"
SHEET_BACK = "#F7F1E5"
SHEET_BACK_SHADE = "#E9DFCC"
INK = "#1E5B54"
BRASS_LINE = "#AD7A3A"
BRASS = "#D9B373"
BRASS_DARK = "#C5964F"
BRASS_LIGHT = "#E6C489"
CREASE = "#C99C5C"

# Geometría de la marca en una cuadrícula de 48×48 (centro en x = 24).
LEAF_LEFT = (
    "M10.3 10.0 C14.6 9.2 19.8 10.2 24 12.6 L24 37.0 "
    "C19.8 35.0 14.6 34.3 10.3 34.8 C9.2 34.9 8.6 34.4 8.6 33.4 "
    "L8.6 11.4 C8.6 10.5 9.2 10.1 10.3 10.0 Z"
)
LEAF_RIGHT = (
    "M37.7 10.0 C33.4 9.2 28.2 10.2 24 12.6 L24 37.0 "
    "C28.2 35.0 33.4 34.3 37.7 34.8 C38.8 34.9 39.4 34.4 39.4 33.4 "
    "L39.4 11.4 C39.4 10.5 38.8 10.1 37.7 10.0 Z"
)
FOLIO = f"{LEAF_LEFT} {LEAF_RIGHT}"
RIBBON = "M22.4 29.8 L25.6 29.8 L25.6 41.6 L24 39.3 L22.4 41.6 Z"
LINES_LEFT = "M12.2 19.6 H20.6 M12.2 24.0 H17.6"
LINES_RIGHT = "M35.8 20.0 H27.4 M35.8 24.4 H30.4"
CREASE_PATH = "M24 12.9 L24 36.6"


def background(rounded: bool) -> str:
    """Fondo verde petróleo con degradado suave; redondeado o a sangre."""
    if rounded:
        return '<rect width="48" height="48" rx="11.5" fill="url(#bg)"/>'
    return '<rect width="48" height="48" fill="url(#bg)"/>'


def defs(with_shadow: bool = True) -> str:
    shadow = ""
    if with_shadow:
        shadow = (
            '<filter id="shadow" x="-25%" y="-25%" width="150%" height="160%">'
            '<feDropShadow dx="0" dy="0.6" stdDeviation="0.8" flood-color="#0A2420" flood-opacity="0.5"/></filter>'
            '<filter id="rshadow" x="-80%" y="-20%" width="260%" height="150%">'
            '<feDropShadow dx="0" dy="0.35" stdDeviation="0.35" flood-color="#0A2420" flood-opacity="0.5"/></filter>'
        )
    return (
        "<defs>"
        '<radialGradient id="bg" cx="0.25" cy="0.16" r="1.05">'
        f'<stop offset="0" stop-color="{TILE_LIGHT}"/><stop offset="0.55" stop-color="{TILE}"/><stop offset="1" stop-color="{TILE_DARK}"/>'
        "</radialGradient>"
        '<linearGradient id="leafL" x1="0" y1="0" x2="1" y2="0">'
        f'<stop offset="0" stop-color="{SHEET}"/><stop offset="1" stop-color="{SHEET_SHADE}"/></linearGradient>'
        '<linearGradient id="leafR" x1="0" y1="0" x2="1" y2="0">'
        f'<stop offset="0" stop-color="{SHEET_BACK_SHADE}"/><stop offset="1" stop-color="{SHEET_BACK}"/></linearGradient>'
        '<linearGradient id="ribbon" x1="0" y1="0" x2="0" y2="1">'
        f'<stop offset="0" stop-color="{BRASS_LIGHT}"/><stop offset="1" stop-color="{BRASS_DARK}"/></linearGradient>'
        f"{shadow}"
        "</defs>"
    )


def mark_flat() -> str:
    """Marca sin filtros (para el favicon y tamaños muy pequeños)."""
    return (
        f'<path d="{LEAF_LEFT}" fill="{SHEET}"/>'
        f'<path d="{LEAF_RIGHT}" fill="{SHEET_BACK}"/>'
        f'<path d="{CREASE_PATH}" stroke="{CREASE}" stroke-width="0.6" stroke-linecap="round"/>'
        '<g stroke-linecap="round" fill="none">'
        f'<path d="{LINES_LEFT}" stroke="{INK}" stroke-width="1.7"/>'
        f'<path d="{LINES_RIGHT}" stroke="{BRASS_LINE}" stroke-width="1.7"/>'
        "</g>"
        f'<path d="{RIBBON}" fill="{BRASS}"/>'
    )


def mark() -> str:
    """La marca completa (hojas, pliegue, líneas y marcapáginas)."""
    return (
        '<g filter="url(#shadow)">'
        f'<path d="{LEAF_LEFT}" fill="url(#leafL)"/>'
        f'<path d="{LEAF_RIGHT}" fill="url(#leafR)"/>'
        "</g>"
        f'<path d="{CREASE_PATH}" stroke="{CREASE}" stroke-width="0.6" stroke-linecap="round"/>'
        '<g stroke-linecap="round" fill="none">'
        f'<path d="{LINES_LEFT}" stroke="{INK}" stroke-width="1.7"/>'
        f'<path d="{LINES_RIGHT}" stroke="{BRASS_LINE}" stroke-width="1.7"/>'
        "</g>"
        f'<path d="{RIBBON}" fill="url(#ribbon)" filter="url(#rshadow)"/>'
    )


def monochrome_mark() -> str:
    """Silueta de un solo color (blanco) para el icono monotema de Android 13+.

    Las hojas van macizas con las líneas recortadas y el pliegue abierto como
    una fina ranura; el marcapáginas queda separado por un hueco transparente.
    """
    return (
        "<defs>"
        '<mask id="cut">'
        '<rect width="48" height="48" fill="#fff"/>'
        f'<path d="{LINES_LEFT}" stroke="#000" stroke-width="2.1" stroke-linecap="round" fill="none"/>'
        f'<path d="{LINES_RIGHT}" stroke="#000" stroke-width="2.1" stroke-linecap="round" fill="none"/>'
        f'<path d="{CREASE_PATH}" stroke="#000" stroke-width="1.0" stroke-linecap="round" fill="none"/>'
        '<path d="M21.7 29.0 H26.3 V43.0 H21.7 Z" fill="#000"/>'
        "</mask>"
        "</defs>"
        f'<g mask="url(#cut)" fill="#fff"><path d="{FOLIO}"/></g>'
        f'<path d="{RIBBON}" fill="#fff"/>'
    )


def svg_document(size: int, *, rounded: bool = True, scale: float = 1.0, bg: bool = True, mono: bool = False, shadow: bool = True) -> str:
    """Devuelve un SVG cuadrado de `size` px con la marca (opcionalmente escalada)."""
    inner = ""
    if bg and not mono:
        inner += background(rounded)
    body = monochrome_mark() if mono else (mark() if shadow else mark_flat())
    if scale != 1.0:
        body = f'<g transform="translate(24 24) scale({scale}) translate(-24 -24)">{body}</g>'
    inner += body
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="{size}" height="{size}">'
        f"{defs(with_shadow=shadow and not mono)}{inner}</svg>"
    )


def favicon_svg() -> str:
    """Favicon vectorial: la misma marca, plana y sin filtros."""
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">'
        "<defs>"
        '<radialGradient id="bg" cx="0.25" cy="0.16" r="1.05">'
        f'<stop offset="0" stop-color="{TILE_LIGHT}"/><stop offset="0.55" stop-color="{TILE}"/><stop offset="1" stop-color="{TILE_DARK}"/>'
        "</radialGradient>"
        "</defs>"
        '<rect width="48" height="48" rx="11.5" fill="url(#bg)"/>'
        f"{mark_flat()}"
        "</svg>\n"
    )


def background_png_svg(size: int) -> str:
    """Solo el fondo, a sangre (para el icono adaptativo de Android)."""
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="{size}" height="{size}">'
        f"{defs(with_shadow=False)}"
        '<rect width="48" height="48" fill="url(#bg)"/>'
        "</svg>"
    )


# (archivo, tamaño, opciones de render)
PWA_ICONS = [
    ("icon-192.png", 192, dict(rounded=True, scale=1.0, bg=True, shadow=True, transparent=True)),
    ("icon-512.png", 512, dict(rounded=True, scale=1.0, bg=True, shadow=True, transparent=True)),
    # Maskable: fondo a sangre y marca dentro de la zona segura (80 % central)
    ("icon-maskable-512.png", 512, dict(rounded=False, scale=0.88, bg=True, shadow=True)),
    # iOS aplica su propia máscara: fondo a sangre y marca con margen
    ("apple-touch-icon.png", 180, dict(rounded=False, scale=0.86, bg=True, shadow=True)),
]

DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def render_svg(page, svg: str, size: int, target: Path, transparent: bool = False) -> None:
    """Pinta un SVG en Chromium a `size` px y guarda la captura."""
    target.parent.mkdir(parents=True, exist_ok=True)
    page.set_viewport_size({"width": size, "height": size})
    bg = "transparent" if transparent else "#ffffff"
    page.set_content(
        f"<!doctype html><html><body style='margin:0;padding:0;background:{bg}'>"
        f"<div style='width:{size}px;height:{size}px;line-height:0'>{svg}</div></body></html>"
    )
    page.screenshot(path=str(target), omit_background=transparent, clip={"x": 0, "y": 0, "width": size, "height": size})


def main() -> None:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROMIUM)
        page = browser.new_page(device_scale_factor=1)

        # 1) Maestro 1024×1024, a sangre y con fondo opaco
        master = svg_document(1024, rounded=False, scale=1.0, bg=True, shadow=True)
        render_svg(page, master, 1024, DESIGN_DIR / "pliego-icono-1024.png")
        render_svg(page, background_png_svg(1024), 1024, DESIGN_DIR / "pliego-icono-fondo-1024.png")
        print("· diseno/icono/pliego-icono-1024.png")

        # 2) Iconos PWA y favicon
        for name, size, opts in PWA_ICONS:
            options = dict(opts)
            transparent = bool(options.pop("transparent", False))
            render_svg(page, svg_document(size, **options), size, PUBLIC_ICONS / name, transparent=transparent)
            print(f"· public/icons/{name}")
        (ROOT / "public" / "favicon.svg").write_text(favicon_svg(), encoding="utf-8")
        print("· public/favicon.svg")

        # 3) Iconos Android
        for density, factor in DENSITIES.items():
            folder = ANDROID_RES / f"mipmap-{density}"
            legacy = int(48 * factor)
            adaptive = int(108 * factor)
            render_svg(page, svg_document(legacy, rounded=True, scale=1.0, bg=True, shadow=True), legacy, folder / "ic_launcher.png", transparent=True)
            render_svg(page, svg_document(adaptive, rounded=False, scale=0.88, bg=False, shadow=True), adaptive, folder / "ic_launcher_foreground.png", transparent=True)
            render_svg(page, svg_document(adaptive, rounded=False, bg=False, mono=True), adaptive, folder / "ic_launcher_monochrome.png", transparent=True)
            print(f"· android/res/mipmap-{density}/ (launcher {legacy}px, foreground/monochrome {adaptive}px)")
        render_svg(page, background_png_svg(432), 432, ANDROID_RES / "drawable-nodpi" / "ic_launcher_fondo.png")
        print("· android/res/drawable-nodpi/ic_launcher_fondo.png")

        # 4) Capturas de presentación
        render_sheet(page)
        render_android_sheet(page)
        browser.close()


def render_sheet(page) -> None:
    """Captura con el icono a 512, 192, 96 y 48 px sobre fondo claro y oscuro."""
    rows = ""
    for label, bg, fg in [
        ("Tema claro", "#F3EEE4", "#1E2320"),
        ("Tema oscuro", "#101413", "#ECE9E0"),
    ]:
        cells = "".join(
            "<div style='display:flex;flex-direction:column;align-items:center;gap:10px'>"
            f"<div style='line-height:0'>{svg_document(sz, rounded=True, scale=1.0, bg=True, shadow=True)}</div>"
            f"<span style='font:600 13px Inter,system-ui,sans-serif;color:{fg};opacity:.75'>{sz} px</span></div>"
            for sz in (384, 192, 96, 48)
        )
        rows += (
            f"<div style='background:{bg};padding:34px 40px;border-radius:26px'>"
            f"<div style='font:600 12px Inter,system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:{fg};opacity:.6;margin-bottom:22px'>{label}</div>"
            f"<div style='display:flex;align-items:flex-end;gap:34px'>{cells}</div></div>"
        )
    maskable = svg_document(384, rounded=False, scale=0.88, bg=True, shadow=True)
    html = (
        "<!doctype html><html><body style='margin:0;padding:40px;background:#E7E0D2;font-family:Inter,system-ui,sans-serif'>"
        "<div style='display:flex;flex-direction:column;gap:28px;width:1320px'>"
        "<div style='display:flex;gap:28px;align-items:center;background:#FBF8F2;border-radius:26px;padding:30px 40px'>"
        f"<div style='line-height:0;border-radius:34px;overflow:hidden'>{svg_document(232, rounded=False, scale=1.0, bg=True, shadow=True)}</div>"
        "<div style='flex:1'>"
        "<div style='font:700 44px Literata,Georgia,serif;color:#1E5B54;letter-spacing:-.01em'>Pliego</div>"
        "<div style='font:600 12px Inter,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#A8773B;margin:10px 0 18px'>Icono de la aplicación</div>"
        "<div style='font:400 19px/1.5 Inter,sans-serif;color:#3E4741;max-width:640px'>Un pliego abierto: la hoja plegada por la mitad, "
        "dos líneas verdes del original y dos de latón de la traducción, y el marcapáginas dorado asomando por el pliegue.</div>"
        "<div style='display:flex;gap:10px;margin-top:22px'>"
        "<span style='display:inline-flex;align-items:center;gap:8px;font:500 13px Inter,sans-serif;color:#3E4741;background:#F0E9DC;padding:8px 14px;border-radius:999px'><i style='width:14px;height:14px;border-radius:50%;background:#1E5B54;display:inline-block'></i>#1E5B54</span>"
        "<span style='display:inline-flex;align-items:center;gap:8px;font:500 13px Inter,sans-serif;color:#3E4741;background:#F0E9DC;padding:8px 14px;border-radius:999px'><i style='width:14px;height:14px;border-radius:50%;background:#D9B373;display:inline-block'></i>#D9B373</span>"
        "<span style='display:inline-flex;align-items:center;gap:8px;font:500 13px Inter,sans-serif;color:#3E4741;background:#F0E9DC;padding:8px 14px;border-radius:999px'><i style='width:14px;height:14px;border-radius:50%;background:#FBF8F1;display:inline-block;border:1px solid #D8CFBC'></i>#FBF8F1</span>"
        "</div></div>"
        f"<div style='display:flex;flex-direction:column;align-items:center;gap:8px'><div style='line-height:0;border-radius:50%;overflow:hidden'>{maskable}</div>"
        "<span style='font:600 12px Inter,sans-serif;color:#6E746C'>Maskable (recorte circular)</span></div>"
        "</div>"
        f"{rows}"
        "</div></body></html>"
    )
    page.set_viewport_size({"width": 1400, "height": 900})
    page.set_content(html)
    page.wait_for_timeout(250)
    page.screenshot(path=str(CAPTURAS / "120-icono-pliego-tamanos.png"), full_page=True)
    print("· capturas/120-icono-pliego-tamanos.png")


def render_android_sheet(page) -> None:
    """Simula el icono en el lanzador: cuadrado redondeado, círculo, gota y monotema."""
    def icon(size: int, shape: str, mono: bool = False) -> str:
        fg = svg_document(size, rounded=False, scale=0.88, bg=False, shadow=not mono, mono=mono)
        radius = {"squircle": "30%", "circle": "50%", "rounded": "16%", "square": "0%"}[shape]
        bg = "transparent" if mono else "#1E5B54"
        return (
            f"<div style='width:{size}px;height:{size}px;border-radius:{radius};overflow:hidden;background:{bg};position:relative'>"
            "<div style='position:absolute;inset:0;background:radial-gradient(120% 120% at 25% 16%,#276D64 0%,#1E5B54 55%,#154640 100%)'></div>"
            f"<div style='position:absolute;inset:0;line-height:0'>{fg}</div></div>"
        )

    cards = []
    for shape, label in [("squircle", "Cuadrado redondeado"), ("circle", "Círculo"), ("rounded", "Redondeado")]:
        cards.append(
            "<div style='display:flex;flex-direction:column;align-items:center;gap:14px'>"
            f"{icon(168, shape)}"
            f"<span style='font:600 13px Inter,sans-serif;color:#4B524D'>{label}</span></div>"
        )
    mono_card = (
        "<div style='display:flex;flex-direction:column;align-items:center;gap:14px;background:#202623;padding:26px 30px;border-radius:24px'>"
        f"<div style='display:flex;gap:18px'>{icon(96, 'circle', True)}{icon(48, 'circle', True)}</div>"
        "<span style='font:600 13px Inter,sans-serif;color:#B0B6AF'>Monotema (Android 13+)</span></div>"
    )
    html = (
        "<!doctype html><html><body style='margin:0;padding:40px;background:#F3EEE4;font-family:Inter,system-ui,sans-serif'>"
        "<div style='width:1120px'>"
        "<div style='font:700 34px Literata,Georgia,serif;color:#1E5B54'>Pliego en el lanzador de Android</div>"
        "<div style='font:400 17px Inter,sans-serif;color:#4B524D;margin:8px 0 30px'>Icono adaptativo (fondo verde + primer plano con zona segura) en los recortes que aplican los lanzadores.</div>"
        f"<div style='display:flex;align-items:flex-end;gap:44px'>{''.join(cards)}{mono_card}</div>"
        "<div style='display:flex;align-items:center;gap:26px;margin-top:36px;background:#FBF8F2;border-radius:24px;padding:24px 28px'>"
        f"<div style='line-height:0'>{icon(72, 'squircle')}</div>"
        "<div><div style='font:600 17px Inter,sans-serif;color:#1E2320'>Pliego</div>"
        "<div style='font:400 14px Inter,sans-serif;color:#7B827C;margin-top:2px'>Aplicación Android · contenedor WebView</div></div>"
        "</div></div></body></html>"
    )
    page.set_viewport_size({"width": 1200, "height": 620})
    page.set_content(html)
    page.wait_for_timeout(250)
    page.screenshot(path=str(CAPTURAS / "121-icono-pliego-android.png"), full_page=True)
    print("· capturas/121-icono-pliego-android.png")


if __name__ == "__main__":
    main()
