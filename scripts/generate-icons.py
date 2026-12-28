#!/usr/bin/env python3
"""Genera los iconos PNG de Pliego a partir de la marca vectorial.

Uso: python3 scripts/generate-icons.py
Requiere Playwright para Python y Chromium (el mismo entorno que las pruebas e2e).
"""

from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "icons"
CHROMIUM = "/usr/bin/chromium"

TILE = "#1E5B54"
BACK = "#D9B373"
SHEET = "#FBF8F1"
FOLD = "#D9D1BF"
LINES = "#1E5B54"

MARK = f"""
  <path d="M21 14h11.2l6.8 6.8V36a3 3 0 0 1-3 3H21a3 3 0 0 1-3-3V17a3 3 0 0 1 3-3Z" fill="{BACK}" opacity="0.92"/>
  <path d="M16.6 9.5h11.6l7.2 7.2V34a3 3 0 0 1-3 3H16.6a3 3 0 0 1-3-3V12.5a3 3 0 0 1 3-3Z" fill="{SHEET}"/>
  <path d="M28.2 9.5v4.2a3 3 0 0 0 3 3h4.2Z" fill="{FOLD}"/>
  <path d="M18.2 22.6h11.2M18.2 27.2h11.2M18.2 31.8h6.8" stroke="{LINES}" stroke-width="2.2" stroke-linecap="round" fill="none"/>
"""


def svg(size: int, *, rounded: bool, scale: float = 1.0) -> str:
    radius = 13 if rounded else 0
    if scale == 1.0:
        body = f'<rect width="48" height="48" rx="{radius}" fill="{TILE}"/>{MARK}'
    else:
        body = (
            f'<rect width="48" height="48" rx="{radius}" fill="{TILE}"/>'
            f'<g transform="translate(24 24) scale({scale}) translate(-24 -24)">{MARK}</g>'
        )
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="{size}" height="{size}">'
        f"{body}</svg>"
    )


ICONS = [
    # (archivo, tamaño, redondeado, escala de la marca)
    ("icon-192.png", 192, True, 1.0),
    ("icon-512.png", 512, True, 1.0),
    ("icon-maskable-512.png", 512, False, 0.74),
    ("apple-touch-icon.png", 180, False, 1.0),
]


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROMIUM)
        page = browser.new_page()
        for name, size, rounded, scale in ICONS:
            page.set_viewport_size({"width": size, "height": size})
            page.set_content(
                "<!doctype html><html><body style='margin:0;background:transparent'>"
                f"{svg(size, rounded=rounded, scale=scale)}</body></html>"
            )
            target = OUT / name
            page.screenshot(path=str(target), omit_background=True, clip={"x": 0, "y": 0, "width": size, "height": size})
            print(f"Generado {target.relative_to(ROOT)} ({size}x{size})")
        browser.close()


if __name__ == "__main__":
    main()
