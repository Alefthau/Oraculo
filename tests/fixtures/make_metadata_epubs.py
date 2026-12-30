#!/usr/bin/env python3
"""
Genera los EPUB que usan las pruebas E2E de metadatos (Fase 3 de la hoja de
ruta). Son libros inventados de verdad como archivos (portada opcional, un
capítulo), pero con metadatos bibliográficos reales para que la búsqueda en
Open Library encuentre coincidencias:

  * el-nombre-del-viento.epub         ISBN 9788466354028 (Debolsillo, 2024).
                                      Open Library lo resuelve por ISBN → 100 %.
  * el-juego-del-angel.epub           Booket, 2018. La mejor coincidencia es
                                      una edición Booket de 2016 → 94 % (revisar).
  * la-sombra-del-viento.epub         Sin editorial, 2001. Coincide al 100 % con
                                      la obra de Open Library (sin portada).
  * el-temor-de-un-hombre-sabio.epub  Título que Open Library no tiene: sirve
                                      para «sin coincidencias» y para la serie
                                      editada a mano.

Uso:  python3 tests/fixtures/make_metadata_epubs.py
"""
from __future__ import annotations

import io
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent

CONTAINER = """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"""

NAV = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="es" lang="es">
<head><title>Índice</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Índice</h1>
    <ol>
      <li><a href="ch1.xhtml">Capítulo 1</a></li>
    </ol>
  </nav>
</body>
</html>
"""


def escape(value: str) -> str:
    return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def chapter(title: str, paragraphs: list[str]) -> str:
    body = "\n".join(f"    <p>{escape(text)}</p>" for text in paragraphs)
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="es" lang="es">
<head>
  <title>{escape(title)}</title>
</head>
<body>
  <h1>{escape(title)}</h1>
{body}
</body>
</html>
"""


def write_epub(path: Path, files: list[tuple[str, str | bytes]]) -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(zipfile.ZipInfo("mimetype"), b"application/epub+zip", compress_type=zipfile.ZIP_STORED)
        for name, data in files:
            payload = data.encode("utf-8") if isinstance(data, str) else data
            archive.writestr(name, payload, compress_type=zipfile.ZIP_DEFLATED)
    path.write_bytes(buffer.getvalue())
    print(f"  {path.name}  {path.stat().st_size / 1024:.1f} KB")


def make_book(
    file_name: str,
    *,
    identifier: str,
    title: str,
    creator: str,
    publisher: str | None,
    date: str,
    language: str,
    description: str | None,
    paragraphs: list[str],
) -> None:
    meta = [
        f'    <dc:identifier id="pub-id">{escape(identifier)}</dc:identifier>',
        f"    <dc:title>{escape(title)}</dc:title>",
        f"    <dc:creator>{escape(creator)}</dc:creator>",
        f"    <dc:language>{escape(language)}</dc:language>",
    ]
    if publisher:
        meta.append(f"    <dc:publisher>{escape(publisher)}</dc:publisher>")
    meta.append(f"    <dc:date>{escape(date)}</dc:date>")
    if description:
        meta.append(f"    <dc:description>{escape(description)}</dc:description>")
    meta.append(f'    <meta property="dcterms:modified">{escape(date)}T09:00:00Z</meta>')
    opf = f"""<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="{escape(language)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
{chr(10).join(meta)}
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>
"""
    files: list[tuple[str, str | bytes]] = [
        ("META-INF/container.xml", CONTAINER),
        ("OEBPS/content.opf", opf),
        ("OEBPS/nav.xhtml", NAV),
        ("OEBPS/ch1.xhtml", chapter("Capítulo 1", paragraphs)),
    ]
    write_epub(HERE / file_name, files)


def main() -> None:
    print("Generando EPUB de metadatos:")
    make_book(
        "el-nombre-del-viento.epub",
        identifier="9788466354028",
        title="El nombre del viento",
        creator="Patrick Rothfuss",
        publisher="Debolsillo",
        date="2024-05-02",
        language="es",
        description=None,
        paragraphs=[
            "En una posada en tierra de nadie, un hombre se dispone a relatar la historia de su vida.",
            "Kvothe, músico, mago y asesino retirado, empieza por su infancia entre titiriteros.",
        ],
    )
    make_book(
        "el-juego-del-angel.epub",
        identifier="urn:uuid:4b1f0d2c-9a51-4c7e-8f3a-0d6e2b7c1a44",
        title="El juego del ángel",
        creator="Carlos Ruiz Zafón",
        publisher="Booket",
        date="2018-03-06",
        language="es",
        description="Un joven escritor recibe el encargo de escribir un libro por el que alguien está dispuesto a todo.",
        paragraphs=[
            "David Martín escribía novelas de quiosco a destajo en una pensión de la Barcelona de los años veinte.",
            "Una carta con un sello de lujo cambiaría el rumbo de su vida.",
        ],
    )
    make_book(
        "la-sombra-del-viento.epub",
        identifier="urn:uuid:8f2c5a71-3d64-4a0b-9e15-7c2b9d4f6e10",
        title="La sombra del viento",
        creator="Carlos Ruiz Zafón",
        publisher=None,
        date="2001-04-01",
        language="es",
        description=None,
        paragraphs=[
            "Daniel Sempere descubre en el Cementerio de los Libros Olvidados un ejemplar maldito.",
            "Alguien se ha propuesto quemar todos los libros de ese autor.",
        ],
    )
    make_book(
        "el-temor-de-un-hombre-sabio.epub",
        identifier="urn:uuid:2d7e9c34-6b18-4f52-a0d3-5e8c1b7a9f21",
        title="El temor de un hombre sabio",
        creator="Patrick Rothfuss",
        publisher="Plaza & Janés",
        date="2011-03-01",
        language="es",
        description="Segunda entrega de la crónica del asesino de reyes.",
        paragraphs=[
            "Kvothe deja la Universidad y se adentra en las tierras del rey para aprender la magia de la corte.",
            "El camino hacia la verdad sobre los Chandrian está lleno de sombras.",
        ],
    )


if __name__ == "__main__":
    main()
