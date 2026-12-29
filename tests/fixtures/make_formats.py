#!/usr/bin/env python3
r"""
Genera los archivos de prueba de la Fase 5 (segunda parte) en tests/fixtures/:
  cartas-del-faro.txt          TXT UTF-8 con metadatos «Título:»/«Autor:» y tres
                               capítulos reconocibles («Capítulo I»…).
  notas-de-taller.txt          TXT en Windows-1252 (acentos, eñes, ¿ ¡) sin
                               capítulos: sirve para probar la detección de
                               codificación y las partes por longitud.
  carta-utf16.txt              TXT en UTF-16 LE con BOM.
  guia-de-lectura.md           Markdown con H1, secciones ##, negritas, cursivas,
                               enlace, lista, código y un <script> incrustado que
                               debe quedar escapado (no ejecutarse).
  cuentos-de-la-ria.fb2        FB2 válido con portada base64, autores, géneros,
                               anotación, epígrafe, cursivas, negritas y dos
                               secciones.
  roto.fb2                     XML truncado a propósito (error recuperable).
  el-faro-de-hierro.cbz        Cómic de 10 páginas JPG con ComicInfo.xml
                               (serie, número, guionista, editorial, sinopsis, año).
  el-faro-de-hierro.cbr        El mismo cómic en RAR 4 «store» (método 0x30),
                               escrito a mano byte a byte (no hay binario rar).
  roto.cbz                     Bytes que no forman un ZIP válido.
  manual-de-riego.docx         DOCX mínimo: título, encabezado 1, párrafos con
                               negrita/cursiva, lista con viñetas, lista numerada
                               e imagen incrustada en word/media.
  carta-de-navegacion.rtf      RTF básico con \info (título/autor), negrita,
                               cursiva, títulos \s1 y párrafos.

Requiere Pillow (para las páginas de los cómics).
Uso:
    python3 tests/fixtures/make_formats.py
"""
from __future__ import annotations

import base64
import struct
import zipfile
import zlib
from datetime import datetime
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FIXTURES = Path(__file__).resolve().parent
FONT_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def font(size: int) -> ImageFont.ImageFont:
    try:
        return ImageFont.truetype(FONT_PATH, size)
    except OSError:
        return ImageFont.load_default(size=size)


def jpeg_page(number: int, total: int, title: str, color: tuple[int, int, int]) -> bytes:
    """Dibuja una página de cómic sencilla (fondo, marco, número grande)."""
    width, height = 480, 720
    image = Image.new("RGB", (width, height), color)
    draw = ImageDraw.Draw(image)
    draw.rectangle([18, 18, width - 18, height - 18], outline=(250, 246, 236), width=6)
    draw.rectangle([40, 40, width - 40, 150], fill=(250, 246, 236))
    draw.text((56, 56), title, font=font(22), fill=(30, 30, 36))
    draw.text((56, 92), f"Página {number} de {total}", font=font(18), fill=(90, 80, 70))
    big = str(number)
    draw.text((width // 2 - 20 * len(big), 300), big, font=font(150), fill=(250, 246, 236))
    # Bocadillo de diálogo distinto en cada página para que se distingan.
    draw.ellipse([90, 520, 390, 640], fill=(250, 246, 236), outline=(30, 30, 36), width=4)
    draw.text((120, 562), f"¡Alto ahí, página {number}!", font=font(20), fill=(30, 30, 36))
    buffer = BytesIO()
    image.save(buffer, format="JPEG", quality=82)
    return buffer.getvalue()


def make_comic_pages() -> list[tuple[str, bytes]]:
    palette = [
        (46, 64, 87), (120, 52, 48), (58, 92, 70), (112, 84, 48), (72, 56, 104),
        (40, 88, 96), (104, 60, 80), (86, 92, 44), (52, 70, 112), (96, 48, 56),
    ]
    entries = []
    for index in range(1, 11):
        entries.append((f"{index:02d}.jpg", jpeg_page(index, 10, "El faro de hierro", palette[index - 1])))
    return entries


COMIC_INFO = """<?xml version="1.0" encoding="utf-8"?>
<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <Title>El faro de hierro</Title>
  <Series>Las crónicas del muelle</Series>
  <Number>3</Number>
  <Writer>Marta Salinas</Writer>
  <Publisher>Ediciones Faro</Publisher>
  <Genre>Aventura</Genre>
  <Summary>Una vigilante del puerto descubre que el viejo faro de hierro enciende su luz sin electricidad. Diez páginas de misterio costero.</Summary>
  <Year>2024</Year>
  <PageCount>10</PageCount>
  <LanguageISO>es</LanguageISO>
</ComicInfo>
""".encode("utf-8")


def make_cbz() -> None:
    target = FIXTURES / "el-faro-de-hierro.cbz"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in make_comic_pages():
            archive.writestr(name, data)
        archive.writestr("ComicInfo.xml", COMIC_INFO)
    print("  el-faro-de-hierro.cbz", target.stat().st_size, "bytes")


def rar4_store(entries: list[tuple[str, bytes]]) -> bytes:
    """Escribe un archivo RAR 4 sin compresión (método 0x30, «store»)."""
    out = bytearray(b"Rar!\x1a\x07\x00")
    main = struct.pack("<BHHHI", 0x73, 0x0000, 13, 0, 0)
    out += struct.pack("<H", zlib.crc32(main) & 0xFFFF) + main
    now = datetime(2025, 5, 17, 10, 30, 0)
    dos_time = (
        ((now.year - 1980) << 25)
        | (now.month << 21)
        | (now.day << 16)
        | (now.hour << 11)
        | (now.minute << 5)
        | (now.second // 2)
    )
    for name, data in entries:
        name_bytes = name.encode("utf-8")
        header_size = 32 + len(name_bytes)
        body = struct.pack(
            "<BHHIIBIIBBHI",
            0x74,  # HEAD_TYPE: FILE_HEAD
            0x8000,  # HEAD_FLAGS: LONG_BLOCK
            header_size,
            len(data),  # PACK_SIZE
            len(data),  # UNP_SIZE
            3,  # HOST_OS: Unix
            zlib.crc32(data) & 0xFFFFFFFF,
            dos_time,
            20,  # UNP_VER: 2.0
            0x30,  # METHOD: store
            len(name_bytes),
            0x20,  # ATTR
        ) + name_bytes
        assert len(body) == header_size - 2, (len(body), header_size)
        out += struct.pack("<H", zlib.crc32(body) & 0xFFFF) + body + data
    end = struct.pack("<BHH", 0x7B, 0x4000, 7)
    out += struct.pack("<H", zlib.crc32(end) & 0xFFFF) + end
    return bytes(out)


def make_cbr() -> None:
    target = FIXTURES / "el-faro-de-hierro.cbr"
    # Título distinto para distinguir la edición CBR de la CBZ en la biblioteca.
    info = COMIC_INFO.replace(b"<Title>El faro de hierro</Title>", b"<Title>El faro de hierro (edici\xc3\xb3n RAR)</Title>")
    entries = make_comic_pages() + [("ComicInfo.xml", info)]
    target.write_bytes(rar4_store(entries))
    print("  el-faro-de-hierro.cbr", target.stat().st_size, "bytes")


def make_broken() -> None:
    (FIXTURES / "roto.cbz").write_bytes(b"Esto no es un comic, solo texto plano con bytes sueltos.\n" * 4)
    (FIXTURES / "roto.fb2").write_bytes(
        b'<?xml version="1.0" encoding="utf-8"?>\n'
        b'<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">\n'
        b'  <description><title-info><book-title>Cuentos sin final</book-title>\n'
        b'  <author><first-name>Ana</first-name><last-name>Ruiz</last-name></author>\n'
        b'  <section><title><p>Cap\xc3\xadtulo roto</p></title><p>Esto se corta a mitad'
    )
    print("  roto.cbz / roto.fb2")


def make_texts() -> None:
    txt_utf8 = (
        "Título: Cartas del faro\n"
        "Autor: Elena Marín\n"
        "\n"
        "Capítulo I\n"
        "\n"
        "La torre llevaba cuarenta años apagada cuando llegué al puerto. Nadie recordaba quién encendía la lámpara, aunque todos juraban haber visto su luz en noches de tormenta.\n"
        "\n"
        "El farero anterior dejó un cuaderno con las cartas sin enviar. Lo guardaba en un cajón que olía a sal y a tinta vieja.\n"
        "\n"
        "Capítulo II\n"
        "\n"
        "Leí la primera carta bajo la escalera de caracol. Estaba fechada en noviembre y hablaba de un barco que nunca llegó a puerto.\n"
        "\n"
        "«Si esta carta te encuentra», decía, «no enciendas la luz hasta que el mar esté en calma».\n"
        "\n"
        "Capítulo III\n"
        "\n"
        "Aquella noche subí los ciento doce escalones con el cuaderno en el bolsillo. Al llegar arriba, la lámpara giró sola una vez, como si me reconociera.\n"
        "\n"
        "Guardé las cartas en el mismo cajón y dejé la puerta abierta. Al amanecer, el faro seguía encendido.\n"
    )
    (FIXTURES / "cartas-del-faro.txt").write_bytes(txt_utf8.encode("utf-8"))

    latin = (
        "Notas de taller\n"
        "\n"
        "El primer día de riego, el agua se escapó por la junta del invernadero y empapó las bandejas de semilleros. "
        "Don Óscar dijo que aquello era «una lección de humildad» y que el año siguiente compraríamos una manguera mejor.\n"
        "\n"
        "¿Por qué no probamos con el depósito de lluvia? Preguntó la pequeña. Nadie respondió, pero todos miraron el tejado.\n"
        "\n"
        "Con los años, aquella nota quedó pegada en la pared del cobertizo, junto a la llave de paso y al calendario de siembras.\n"
    )
    (FIXTURES / "notas-de-taller.txt").write_bytes(latin.encode("cp1252"))

    utf16 = (
        "Título: Bitácora de marea\n"
        "\n"
        "Capítulo primero\n"
        "\n"
        "El bergantín salió del puerto con la marea de la mañana y tres cajas de libros sin catalogar.\n"
        "\n"
        "Capítulo segundo\n"
        "\n"
        "A medio camino, el capitán abrió la primera caja y leyó en voz alta hasta que se puso el sol.\n"
    )
    (FIXTURES / "carta-utf16.txt").write_bytes(utf16.encode("utf-16"))

    md = (
        "# Guía de lectura del muelle\n"
        "\n"
        "Un cuaderno breve para quien llega al puerto con un libro bajo el brazo.\n"
        "\n"
        "## Antes de empezar\n"
        "\n"
        "Busca un banco con vistas al agua y **olvídate del reloj**. Si puedes, lleva *un lápiz* y una libreta.\n"
        "\n"
        "- Anota la hora de la marea.\n"
        "- Marca la página donde te duermas.\n"
        "- Vuelve al mismo banco al día siguiente.\n"
        "\n"
        "## Qué leer primero\n"
        "\n"
        "Empieza por los cuentos cortos y deja la novela para la [última semana del verano](https://example.org/lecturas).\n"
        "\n"
        "1. Cuentos del faro.\n"
        "2. Crónicas del muelle.\n"
        "3. La novela del invierno.\n"
        "\n"
        "## Una nota sobre el código\n"
        "\n"
        "Si copias un fragmento, usa `> cita` para no perder el contexto:\n"
        "\n"
        "```\n"
        "Si esta carta te encuentra, no enciendas la luz.\n"
        "```\n"
        "\n"
        "> El mar siempre devuelve lo que se le confía.\n"
        "\n"
        "### Apéndice peligroso\n"
        "\n"
        "Este fragmento debe verse como texto y nunca ejecutarse: <script>alert('no')</script>\n"
        "\n"
        "Y este enlace tampoco debe funcionar: [malo](javascript:alert(1))\n"
    )
    (FIXTURES / "guia-de-lectura.md").write_bytes(md.encode("utf-8"))
    print("  cartas-del-faro.txt / notas-de-taller.txt / carta-utf16.txt / guia-de-lectura.md")


def make_fb2() -> None:
    cover = Image.new("RGB", (360, 540), (38, 66, 92))
    draw = ImageDraw.Draw(cover)
    draw.rectangle([24, 24, 336, 516], outline=(240, 226, 190), width=5)
    draw.text((54, 80), "Cuentos", font=font(44), fill=(240, 226, 190))
    draw.text((54, 132), "de la ría", font=font(44), fill=(240, 226, 190))
    draw.text((54, 230), "Ana Ruiz", font=font(26), fill=(240, 226, 190))
    draw.text((54, 430), "Ediciones Marea", font=font(18), fill=(210, 200, 180))
    buffer = BytesIO()
    cover.save(buffer, format="JPEG", quality=80)
    cover_b64 = base64.b64encode(buffer.getvalue()).decode("ascii")
    cover_b64_wrapped = "\n".join(cover_b64[i:i + 76] for i in range(0, len(cover_b64), 76))

    fb2 = f"""<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
  <description>
    <title-info>
      <genre>cuento</genre>
      <author><first-name>Ana</first-name><last-name>Ruiz</last-name></author>
      <book-title>Cuentos de la ría</book-title>
      <annotation>
        <p>Cinco relatos breves sobre barcas, mareas y vecinos que se hablan desde las orillas.</p>
      </annotation>
      <date value="2023-06-01">2023</date>
      <coverpage><image l:href="#cover.jpg"/></coverpage>
      <lang>es</lang>
    </title-info>
    <document-info>
      <author><nickname>taller de pruebas</nickname></author>
      <id>pliego-fixture-fb2</id>
      <version>1.0</version>
    </document-info>
  </description>
  <body>
    <title><p>Cuentos de la ría</p></title>
    <epigraph>
      <p>El agua no tiene prisa y siempre llega.</p>
      <text-author>Dicho de marea</text-author>
    </epigraph>
    <section>
      <title><p>La barca blanca</p></title>
      <p>Cada mañana, <emphasis>antes de que cantara el primer gallo</emphasis>, Julián bajaba al embarcadero con un cubo de anzuelos y <strong>dos rebanadas de pan</strong>.</p>
      <p>La barca blanca llevaba tres inviernos amarrada al mismo poste. Nadie sabía quién la había pintado ni por qué nadie la reclamaba.</p>
      <empty-line/>
      <p>Aquella mañana, sin embargo, la barca no estaba.</p>
    </section>
    <section>
      <title><p>La marea de las cinco</p></title>
      <p>Cuando el reloj del ayuntamiento dio las cinco, la ría entera pareció contener la respiración.</p>
      <poem>
        <stanza>
          <v>Sube la marea, baja el corazón,</v>
          <v>quien guarda un secreto</v>
          <v>conoce la razón.</v>
        </stanza>
      </poem>
      <p>Desde el muelle se veía una luz pequeña, blanca, meciéndose junto a la escollera.</p>
    </section>
  </body>
  <binary id="cover.jpg" content-type="image/jpeg">
{cover_b64_wrapped}
  </binary>
</FictionBook>
"""
    (FIXTURES / "cuentos-de-la-ria.fb2").write_text(fb2, encoding="utf-8")
    print("  cuentos-de-la-ria.fb2")


def make_docx() -> None:
    image = Image.new("RGB", (320, 200), (62, 104, 86))
    draw = ImageDraw.Draw(image)
    draw.rectangle([10, 10, 310, 190], outline=(240, 236, 220), width=4)
    draw.text((36, 70), "Semillero", font=font(34), fill=(240, 236, 220))
    draw.text((36, 116), "nº 3 — abril", font=font(20), fill=(240, 236, 220))
    image_bytes = BytesIO()
    image.save(image_bytes, format="PNG")

    content_types = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>
"""
    root_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>
"""
    core = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>Manual de riego para huertos pequeños</dc:title>
  <dc:creator>Tomás Ibáñez</dc:creator>
  <dc:subject>Huertos y riego</dc:subject>
  <dc:language>es-ES</dc:language>
  <dcterms:created xsi:type="dcterms:W3CDTF">2024-03-12T09:00:00Z</dcterms:created>
</cp:coreProperties>
"""
    numbering = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0">
    <w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>
"""
    document = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Manual de riego para huertos pequeños</w:t></w:r></w:p>
    <w:p><w:r><w:t>Una guía práctica para quien empieza a cultivar en casa.</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Antes de plantar</w:t></w:r></w:p>
    <w:p><w:r><w:t>Elige un lugar con </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>al menos seis horas de sol</w:t></w:r><w:r><w:t> y comprueba que el agua </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>no se estanque</w:t></w:r><w:r><w:t>.</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Revisa el drenaje de las macetas.</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Mide el agua con un cubo, no a ojo.</w:t></w:r></w:p>
    <w:p><w:r><w:drawing><wp:inline><wp:extent cx="3048000" cy="1905000"/><wp:docPr id="1" name="Semillero"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="semillero.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId5"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3048000" cy="1905000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Riego de verano</w:t></w:r></w:p>
    <w:p><w:r><w:t>Riega al amanecer o al anochecer. En julio, una maceta grande puede necesitar </w:t></w:r><w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>hasta dos litros al día</w:t></w:r><w:r><w:t>.</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Riega las raíces, no las hojas.</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Vacía el plato de la maceta al día siguiente.</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Señales de exceso de agua</w:t></w:r></w:p>
    <w:p><w:r><w:t>Hojas amarillas, tierra con musgo y un olor ácido en la base son avisos suficientes.</w:t></w:r></w:p>
  </w:body>
</w:document>
"""
    doc_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/semillero.png"/>
</Relationships>
"""
    target = FIXTURES / "manual-de-riego.docx"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", root_rels)
        archive.writestr("docProps/core.xml", core)
        archive.writestr("word/document.xml", document)
        archive.writestr("word/numbering.xml", numbering)
        archive.writestr("word/_rels/document.xml.rels", doc_rels)
        archive.writestr("word/media/semillero.png", image_bytes.getvalue())
    print("  manual-de-riego.docx", target.stat().st_size, "bytes")


def make_rtf() -> None:
    rtf = (
        r"{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0\froman Times New Roman;}}"
        r"{\info{\title Carta de navegaci\'f3n}{\author Clara Berm\'fadez}}"
        r"\paperw11906\paperh16838\margl1440\margr1440"
        r"\pard\s1\b\fs36 Carta de navegaci\'f3n\b0\par"
        r"\pard\fs24 Antes de zarpar, el capit\'e1n escribi\'f3 una \b carta\b0  para su hija y la guard\'f3 en \i el caj\'f3n del tim\'f3n\i0 .\par"
        r"\pard\s1\b\fs28 Cap\'edtulo primero\b0\par"
        r"\pard\fs24 El bergant\'edn sali\'f3 del puerto con la marea de la ma\'f1ana y tres cajas de libros sin catalogar.\par"
        r"\pard\fs24 Nadie sab\'eda leer su idioma, pero todos reconoc\'edan las ilustraciones.\par"
        r"\pard\s1\b\fs28 Cap\'edtulo segundo\b0\par"
        r"\pard\fs24 A medio camino, el capit\'e1n abri\'f3 la primera caja y ley\'f3 en voz alta hasta que se puso el sol.\par"
        r"\pard\fs24 Al terminar, cerr\'f3 el libro con cuidado y dijo: \'93ma\'f1ana seguiremos\'94.\par"
        r"}"
    )
    (FIXTURES / "carta-de-navegacion.rtf").write_text(rtf, encoding="latin-1")
    print("  carta-de-navegacion.rtf")


def main() -> None:
    FIXTURES.mkdir(parents=True, exist_ok=True)
    print("Generando fixtures de formatos en", FIXTURES)
    make_texts()
    make_fb2()
    make_broken()
    make_cbz()
    make_cbr()
    make_docx()
    make_rtf()
    print("Listo.")


if __name__ == "__main__":
    main()
