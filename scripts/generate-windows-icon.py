#!/usr/bin/env python3
"""Genera el icono de la app de escritorio de Pliego (Windows).

Parte del icono maestro de Pliego (diseno/icono/pliego-icono-1024.png) y crea:
  windows/build/icon.ico   icono multirresolución para el .exe y el instalador
  windows/build/icon.png   icono de 512 px (ventana en Linux y respaldo)

Uso: python3 scripts/generate-windows-icon.py
Requiere Pillow (PIL).
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "diseno" / "icono" / "pliego-icono-1024.png"
BUILD = ROOT / "windows" / "build"
ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]


def main() -> None:
    if not SOURCE.exists():
        raise SystemExit(f"No se encontró el icono maestro: {SOURCE}")
    BUILD.mkdir(parents=True, exist_ok=True)
    image = Image.open(SOURCE).convert("RGBA")
    if image.size != (1024, 1024):
        image = image.resize((1024, 1024), Image.LANCZOS)
    ico_path = BUILD / "icon.ico"
    image.save(ico_path, format="ICO", sizes=[(s, s) for s in ICO_SIZES])
    png_path = BUILD / "icon.png"
    image.resize((512, 512), Image.LANCZOS).save(png_path, format="PNG")
    print(f"· {ico_path.relative_to(ROOT)} ({', '.join(str(s) for s in ICO_SIZES)} px)")
    print(f"· {png_path.relative_to(ROOT)} (512 px)")


if __name__ == "__main__":
    main()
