#!/usr/bin/env python3
"""
Genera los PDF de prueba de la Fase 3 (lector PDF real) en tests/fixtures/:

  manual-de-taller.pdf  6 páginas con texto real, metadatos, índice interno
                        (con un subnivel), enlace interno a la página 6 y
                        enlace externo en la portada.
  escaneado.pdf         2 páginas que son solo imagen (sin capa de texto), para
                        comprobar el aviso honesto de «PDF escaneado».
  protegido.pdf         PDF cifrado con contraseña de usuario (se detecta al
                        importar y se explica al usuario).
  danado.pdf            bytes que no forman un PDF válido (se detecta al importar).

Requiere reportlab, pypdf y Pillow:
    pip3 install reportlab pypdf pillow
Uso:
    python3 tests/fixtures/make_pdfs.py
"""
from __future__ import annotations

import random
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from reportlab.pdfbase.pdfmetrics import stringWidth
from pypdf import PdfReader, PdfWriter

HERE = Path(__file__).resolve().parent
W, H = A4
MARGIN = 64

# Texto de cada página del manual. Las palabras «faro» y «brújula» se repiten a
# propósito para la prueba de búsqueda (que no distingue mayúsculas ni tildes).
MANUAL_PAGES: list[dict] = [
    {
        "heading": "Manual de taller",
        "subtitle": "Elena Prats",
        "paragraphs": [
            "Guía práctica para leer el mar desde una mesa pequeña.",
            "Este cuaderno reúne seis páginas de notas, ejercicios y tablas.",
        ],
    },
    {
        "heading": "Capítulo 1. La brújula",
        "paragraphs": [
            "La brújula de latón descansaba sobre la mesa del taller, junto a los mapas enrollados.",
            "Cada mañana, antes de abrir la puerta, el viejo marinero giraba la brújula y anotaba el rumbo del viento.",
            "Desde la ventana se veía el faro encendido, tercamente encendido, como si nadie le hubiera dicho que ya no hacía falta.",
            "Una brújula bien calibrada no promete el camino: solo dice dónde está el norte cuando todo lo demás se mueve.",
        ],
    },
    {
        "heading": "Capítulo 2. El cuaderno",
        "subheading": "Nota sobre la brújula",
        "paragraphs": [
            "En el cuaderno de tapas azules se apuntaban las mareas, los nombres de los barcos y las horas de guardia.",
            "La letra era pequeña y regular; al final de cada página, una raya separaba el día del siguiente.",
            "El faro aparece mencionado en casi todas las entradas, siempre con la misma hora: las seis de la tarde.",
        ],
    },
    {
        "heading": "Capítulo 3. Las mareas",
        "paragraphs": [
            "Las mareas se comportan como visitas puntuales: llegan, se quedan un rato y se marchan sin despedirse.",
            "Quien mira el faro desde el muelle aprende pronto a contar los minutos entre dos destellos.",
            "La tabla de mareas del cuaderno tenía una columna vacía reservada para los días de tormenta.",
        ],
    },
    {
        "heading": "Capítulo 4. El regreso",
        "paragraphs": [
            "Volvimos al puerto con la luz de la tarde cayendo sobre las cubiertas mojadas.",
            "El faro seguía en su sitio, más viejo y más terco, y el cuaderno había ganado tres páginas nuevas.",
            "Nadie dijo nada durante un rato; el faro hablaba por todos con su destello lento.",
        ],
    },
    {
        "heading": "Apéndice. Tabla de faros",
        "paragraphs": [
            "Faro del norte: destello cada doce segundos, alcance de catorce millas.",
            "Faro de la punta: luz fija, visible solo con marea baja.",
            "Faro viejo del muelle: apagado desde el invierno, conservado como señal de niebla.",
        ],
    },
]


def wrap(text: str, font: str, size: float, width: float) -> list[str]:
    lines: list[str] = []
    current = ""
    for word in text.split():
        candidate = f"{current} {word}".strip()
        if stringWidth(candidate, font, size) <= width:
            current = candidate
        else:
            if current:
                lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines


def make_manual() -> None:
    path = HERE / "manual-de-taller.pdf"
    # Se dibuja en memoria y se añade el índice con pypdf: la versión de
    # reportlab disponible pierde las entradas de subnivel al anidarlas.
    buffer = BytesIO()
    c = canvas.Canvas(buffer, pagesize=A4)
    c.setTitle("Manual de taller")
    c.setAuthor("Elena Prats")
    c.setSubject("Guía de campo")
    c.setCreator("Pliego (fixture de pruebas)")

    for index, page in enumerate(MANUAL_PAGES, start=1):
        key = f"pagina-{index}"
        c.bookmarkPage(key)
        y = H - MARGIN - 10
        c.setFillColorRGB(0.12, 0.1, 0.08)
        if index == 1:
            c.setFont("Helvetica-Bold", 30)
            c.drawString(MARGIN, y, page["heading"])
            y -= 34
            c.setFont("Helvetica", 15)
            c.drawString(MARGIN, y, page.get("subtitle", ""))
            y -= 40
        else:
            c.setFont("Helvetica-Bold", 20)
            c.drawString(MARGIN, y, page["heading"])
            y -= 32
            if page.get("subheading"):
                c.setFont("Helvetica-Oblique", 13)
                c.drawString(MARGIN, y, page["subheading"])
                y -= 28
        c.setFont("Helvetica", 12)
        for paragraph in page["paragraphs"]:
            for line in wrap(paragraph, "Helvetica", 12, W - 2 * MARGIN):
                c.drawString(MARGIN, y, line)
                y -= 18
            y -= 12

        if index == 1:
            # Enlace interno (named destination → página 6) y enlace externo.
            c.setFont("Helvetica-Bold", 13)
            link_text = "Ir al apéndice (página 6)"
            c.setFillColorRGB(0.1, 0.3, 0.55)
            link_y = MARGIN + 120
            c.drawString(MARGIN, link_y, link_text)
            link_w = stringWidth(link_text, "Helvetica-Bold", 13)
            c.linkRect("", "pagina-6", (MARGIN, link_y - 4, MARGIN + link_w, link_y + 14), relative=0, thickness=0)
            c.setFillColorRGB(0.1, 0.3, 0.55)
            c.setFont("Helvetica", 11)
            url_text = "Más información en example.com/taller"
            c.drawString(MARGIN, link_y - 28, url_text)
            url_w = stringWidth(url_text, "Helvetica", 11)
            c.linkURL("https://example.com/taller", (MARGIN, link_y - 32, MARGIN + url_w, link_y - 14), relative=0)
            c.setFillColorRGB(0.12, 0.1, 0.08)

        c.setFont("Helvetica", 9)
        c.setFillColorRGB(0.45, 0.42, 0.38)
        c.drawCentredString(W / 2, MARGIN - 24, f"{index}")
        c.setFillColorRGB(0.12, 0.1, 0.08)
        c.showPage()

    c.save()
    buffer.seek(0)
    reader = PdfReader(buffer)
    writer = PdfWriter(clone_from=reader)
    root = writer.get_outline_root()
    # Índice interno: un subnivel bajo el capítulo 1.
    writer.add_outline_item("Portada", 0, parent=root)
    chapter1 = writer.add_outline_item("Capítulo 1. La brújula", 1, parent=root)
    writer.add_outline_item("Nota sobre la brújula", 2, parent=chapter1)
    writer.add_outline_item("Capítulo 2. El cuaderno", 2, parent=root)
    writer.add_outline_item("Capítulo 3. Las mareas", 3, parent=root)
    writer.add_outline_item("Capítulo 4. El regreso", 4, parent=root)
    writer.add_outline_item("Apéndice. Tabla de faros", 5, parent=root)
    with path.open("wb") as fh:
        writer.write(fh)
    print(f"  {path.name}  {path.stat().st_size / 1024:.1f} KB")


def make_escaneado() -> None:
    path = HERE / "escaneado.pdf"
    images: list[Path] = []
    for number in (1, 2):
        img = Image.new("RGB", (620, 840), (246, 243, 236))
        draw = ImageDraw.Draw(img)
        draw.rectangle([30, 30, 590, 810], outline=(60, 50, 40), width=3)
        draw.rectangle([70, 90, 550, 250], fill=(196, 168, 120))
        draw.ellipse([210, 300, 410, 500], fill=(58, 96, 120))
        draw.rectangle([120, 560, 500, 700], fill=(230, 220, 200), outline=(60, 50, 40), width=2)
        try:
            font = ImageFont.load_default(size=54)
        except TypeError:  # Pillow muy antiguo
            font = ImageFont.load_default()
        draw.text((110, 610), f"ESCANEADO {number}", fill=(30, 25, 20), font=font)
        draw.text((110, 120), f"Pagina {number} de 2", fill=(30, 25, 20), font=font)
        image_path = HERE / f"_escaneado-{number}.jpg"
        img.save(image_path, "JPEG", quality=80)
        images.append(image_path)

    c = canvas.Canvas(str(path), pagesize=A4)
    c.setTitle("Recorte escaneado")
    c.setAuthor("Archivo municipal")
    for image_path in images:
        c.drawImage(str(image_path), 0, 0, width=W, height=H)
        c.showPage()
    c.save()
    for image_path in images:
        image_path.unlink(missing_ok=True)
    print(f"  {path.name}  {path.stat().st_size / 1024:.1f} KB")


def make_protegido() -> None:
    plain = HERE / "_protegido-sin-cifrar.pdf"
    c = canvas.Canvas(str(plain), pagesize=A4)
    c.setTitle("Documento protegido")
    for number in (1, 2):
        c.setFont("Helvetica-Bold", 22)
        c.drawString(MARGIN, H - MARGIN - 20, f"Documento protegido · página {number}")
        c.setFont("Helvetica", 12)
        c.drawString(MARGIN, H - MARGIN - 60, "Este texto solo debería leerse tras introducir la contraseña.")
        c.showPage()
    c.save()

    reader = PdfReader(str(plain))
    writer = PdfWriter()
    for page in reader.pages:
        writer.add_page(page)
    writer.add_metadata({"/Title": "Documento protegido", "/Author": "Elena Prats"})
    writer.encrypt(user_password="faro2026", owner_password="propietario-2026", algorithm="RC4-128")
    path = HERE / "protegido.pdf"
    with path.open("wb") as handle:
        writer.write(handle)
    plain.unlink(missing_ok=True)
    print(f"  {path.name}  {path.stat().st_size / 1024:.1f} KB")


def make_danado() -> None:
    rng = random.Random(42)
    data = b"%PDF-1.4\n" + bytes(rng.randrange(256) for _ in range(4096))
    path = HERE / "danado.pdf"
    path.write_bytes(data)
    print(f"  {path.name}  {path.stat().st_size / 1024:.1f} KB")


def main() -> None:
    HERE.mkdir(parents=True, exist_ok=True)
    print("Generando PDF de prueba:")
    make_manual()
    make_escaneado()
    make_protegido()
    make_danado()
    full_text = "\n".join(
        "\n".join([page["heading"], page.get("subtitle", ""), page.get("subheading", ""), *page["paragraphs"]])
        for page in MANUAL_PAGES
    )
    lower = full_text.lower()
    print("Recuento para la prueba de búsqueda (manual-de-taller.pdf):")
    print(f"  «faro»: {lower.count('faro')} apariciones")
    print(f"  «brújula»: {lower.count('brújula')} apariciones")


if __name__ == "__main__":
    main()
