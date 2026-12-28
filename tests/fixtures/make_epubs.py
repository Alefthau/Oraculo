#!/usr/bin/env python3
"""
Genera los EPUB reales que usan las pruebas de la Fase 4 (lector).

Los archivos se crean aquí mismo, sin descargar nada, y se guardan junto a
este script:

  * cuaderno-de-faros.epub   EPUB 3 con 4 capítulos, índice anidado, CSS,
                             cursivas, negritas, enlaces, lista, cita, imagen
                             y portada.
  * epub2-con-ncx.epub       EPUB 2 con índice toc.ncx y 2 capítulos.
  * sin-indice.epub          EPUB 3 sin índice: el lector debe generarlo.
  * sin-contenido.epub       EPUB 3 con la columna (spine) vacía.
  * danado.epub              Bytes que no son un EPUB.

Uso:  python3 tests/fixtures/make_epubs.py
"""
from __future__ import annotations

import io
import random
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
COVER = ROOT / "public" / "icons" / "icon-512.png"

CONTAINER = """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"""

STYLES = """body { font-family: Georgia, serif; line-height: 1.5; }
h1 { font-size: 1.6em; margin: 0 0 0.8em; }
p { margin: 0 0 0.8em; }
em { font-style: italic; }
blockquote { margin: 1em 1.5em; padding-left: 0.8em; border-left: 3px solid #9a7b4f; font-style: italic; }
a { color: #8a5a1c; }
figure { margin: 1.2em 0; text-align: center; }
img { max-width: 70%; height: auto; }
"""

PARRAFOS = [
    "La costa amaneció cubierta por una niebla espesa que borraba los acantilados y dejaba solo el latido del agua contra las rocas. "
    "Nadie en la aldea recordaba una mañana tan silenciosa, ni siquiera los pescadores más viejos, que medían el tiempo por el rumor de la marea.",
    "El farero subió la escalera de caracol con la linterna en la mano. Cada peldaño de hierro crujía como si guardara memoria del invierno, "
    "y al llegar a la sala de luces encontró el cristal empañado y el mecanismo girando con una paciencia de reloj antiguo.",
    "Desde lo alto se veía el puerto entero: los barcos dormidos, las redes extendidas sobre el muelle y el humo delgado de las chimeneas. "
    "El farero anotó la hora en su cuaderno, comprobó el nivel del aceite y dejó que la luz recorriera el horizonte como un saludo.",
    "Los vecinos decían que el faro tenía carácter propio. Si la tormenta se acercaba, su luz parecía más terca; si el mar estaba en calma, "
    "el haz se volvía suave, casi perezoso, y los niños se acercaban a la cerca para contar las veces que barría la playa.",
    "Aquella tarde llegó un barco que nadie esperaba. Traía cartas atrasadas, dos cajas de libros y la noticia de que el correo marítimo cambiaría de ruta. "
    "El farero guardó las cartas en el cajón y miró el cielo, donde se acumulaban nubes bajas con forma de columna.",
    "La conversación se alargó hasta que las sombras ocuparon el muelle. Había que decidir si el viejo faro seguiría encendido durante el invierno "
    "o si el nuevo sistema automático lo sustituiría antes de las primeras nieves, como repetían los papeles llegados del puerto.",
    "El farero no dijo nada. Prefería hablar con el mar, que escuchaba sin prisa y respondía con el idioma cambiante de las olas. "
    "Aquella noche, sin embargo, el mar estaba demasiado quieto, y ese silencio le preocupó más que cualquier temporal.",
    "Antes del anochecer, las gaviotas abandonaron el acantilado en bandadas ruidosas. El viento cambió de dirección y empezó a traer olor a sal gruesa. "
    "En el cuaderno, junto a la fecha, el farero escribió una sola palabra: tormenta.",
]


def chapter(title: str, paragraphs: list[str], extra: str = "") -> str:
    body = "\n".join(f"  <p>{text}</p>" for text in paragraphs)
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="es" lang="es">
<head>
  <title>{title}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body>
  <h1>{title}</h1>
{body}
{extra}
</body>
</html>
"""


def write_epub(path: Path, files: list[tuple[str, bytes | str]], stored_first: bool = True) -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        if stored_first:
            archive.writestr(zipfile.ZipInfo("mimetype"), b"application/epub+zip", compress_type=zipfile.ZIP_STORED)
        for name, data in files:
            payload = data.encode("utf-8") if isinstance(data, str) else data
            archive.writestr(name, payload, compress_type=zipfile.ZIP_DEFLATED)
    path.write_bytes(buffer.getvalue())
    print(f"  {path.name}  {path.stat().st_size / 1024:.1f} KB")


def cover_bytes() -> bytes:
    if COVER.exists():
        return COVER.read_bytes()
    # PNG 1x1 transparente por si faltara el icono.
    return bytes.fromhex(
        "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
        "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082"
    )


def make_cuaderno() -> None:
    chapters = [
        ("I. La luz del norte", PARRAFOS[0:3], ""),
        (
            "II. El mapa de corrientes",
            PARRAFOS[3:5],
            """  <p>En el cuaderno hay una <em>carta de corrientes</em> dibujada a mano, con <strong>flechas de tinta roja</strong> que señalan los bajos.</p>
  <figure><img src="images/faro.png" alt="Ilustración del faro"/><figcaption>El faro, según el cuaderno.</figcaption></figure>
  <ul>
    <li>Corriente del norte: mansa al amanecer.</li>
    <li>Corriente del sur: traicionera con luna nueva.</li>
  </ul>
  <p>Más detalles en la <a href="ch3.xhtml">noche de tormenta</a>.</p>""",
        ),
        (
            "III. Noche de tormenta",
            PARRAFOS[5:7],
            """  <blockquote>El faro de tormenta no es una metáfora: es la lámpara que no se apaga cuando todo lo demás se apaga.</blockquote>
  <h2 id="diario">Diario de a bordo</h2>
  <p>Aquella noche el faro de tormenta brilló durante siete horas seguidas. Cada destello intermitente alcanzaba las rocas exteriores,
  y los barcos que esperaban en la rada contaban los segundos entre luz y luz para saber que el puerto seguía allí.</p>
  <p>El faro de tormenta se convirtió en la única referencia de la costa. Nadie dormía; todos miraban la torre.</p>""",
        ),
        (
            "IV. El regreso",
            PARRAFOS[7:9],
            """  <p>Al amanecer, el <em>destello intermitente</em> se volvió más lento y el mar recuperó su color de estaño.</p>
  <p>El farero cerró el cuaderno, apagó la lámpara y bajó a desayunar como si nada hubiera pasado.</p>""",
        ),
    ]

    manifest_items = [
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
        '<item id="css" href="styles.css" media-type="text/css"/>',
        '<item id="cover-img" href="images/faro.png" media-type="image/png" properties="cover-image"/>',
    ]
    spine_items = []
    files: list[tuple[str, bytes | str]] = [
        ("META-INF/container.xml", CONTAINER),
        ("OEBPS/styles.css", STYLES),
        ("OEBPS/images/faro.png", cover_bytes()),
    ]
    for index, (title, paragraphs, extra) in enumerate(chapters, start=1):
        name = f"ch{index}.xhtml"
        files.append((f"OEBPS/{name}", chapter(title, paragraphs, extra)))
        manifest_items.append(
            f'<item id="ch{index}" href="{name}" media-type="application/xhtml+xml"/>'
        )
        spine_items.append(f'<itemref idref="ch{index}"/>')

    nav = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="es" lang="es">
<head><title>Índice</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Índice</h1>
    <ol>
      <li><a href="ch1.xhtml">I. La luz del norte</a></li>
      <li><a href="ch2.xhtml">II. El mapa de corrientes</a></li>
      <li><a href="ch3.xhtml">III. Noche de tormenta</a>
        <ol>
          <li><a href="ch3.xhtml#diario">Diario de a bordo</a></li>
        </ol>
      </li>
      <li><a href="ch4.xhtml">IV. El regreso</a></li>
    </ol>
  </nav>
</body>
</html>
"""
    files.append(("OEBPS/nav.xhtml", nav))

    opf = f"""<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="es">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:7c7d6f2e-4a8b-4c1e-9d3f-1a2b3c4d5e6f</dc:identifier>
    <dc:title>Cuaderno de faros</dc:title>
    <dc:creator>Marta Salgado</dc:creator>
    <dc:language>es</dc:language>
    <dc:publisher>Ediciones del Acantilado</dc:publisher>
    <dc:date>2024-03-15</dc:date>
    <dc:description>Cuatro capítulos sobre un farero, una tormenta y la luz que no se apaga.</dc:description>
    <meta property="dcterms:modified">2024-03-15T10:00:00Z</meta>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    {chr(10).join("    " + item for item in manifest_items)}
  </manifest>
  <spine>
    {chr(10).join("    " + item for item in spine_items)}
  </spine>
</package>
"""
    files.insert(1, ("OEBPS/content.opf", opf))
    write_epub(HERE / "cuaderno-de-faros.epub", files)


def make_epub2() -> None:
    ch1 = chapter("Capítulo primero", PARRAFOS[0:2], "")
    ch2 = chapter("Capítulo segundo", PARRAFOS[2:4], "")
    opf = """<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:2b1c0a9e-1111-4222-8333-444455556666</dc:identifier>
    <dc:title>Cuaderno de faros · edición antigua</dc:title>
    <dc:creator>Marta Salgado</dc:creator>
    <dc:language>es</dc:language>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="styles.css" media-type="text/css"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>
"""
    ncx = """<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:2b1c0a9e-1111-4222-8333-444455556666"/>
  </head>
  <docTitle><text>Cuaderno de faros · edición antigua</text></docTitle>
  <navMap>
    <navPoint id="np-1" playOrder="1">
      <navLabel><text>Capítulo primero</text></navLabel>
      <content src="ch1.xhtml"/>
    </navPoint>
    <navPoint id="np-2" playOrder="2">
      <navLabel><text>Capítulo segundo</text></navLabel>
      <content src="ch2.xhtml"/>
    </navPoint>
  </navMap>
</ncx>
"""
    files = [
        ("META-INF/container.xml", CONTAINER),
        ("OEBPS/content.opf", opf),
        ("OEBPS/toc.ncx", ncx),
        ("OEBPS/styles.css", STYLES),
        ("OEBPS/ch1.xhtml", ch1),
        ("OEBPS/ch2.xhtml", ch2),
    ]
    write_epub(HERE / "epub2-con-ncx.epub", files)


def make_sin_indice() -> None:
    chapters = [
        ("Sección primera", PARRAFOS[0:2]),
        ("Sección segunda", PARRAFOS[2:4]),
        ("Sección tercera", PARRAFOS[4:6]),
    ]
    manifest = ['<item id="css" href="styles.css" media-type="text/css"/>']
    spine = []
    files: list[tuple[str, bytes | str]] = [
        ("META-INF/container.xml", CONTAINER),
        ("OEBPS/styles.css", STYLES),
    ]
    for index, (title, paragraphs) in enumerate(chapters, start=1):
        files.append((f"OEBPS/ch{index}.xhtml", chapter(title, paragraphs)))
        manifest.append(f'<item id="ch{index}" href="ch{index}.xhtml" media-type="application/xhtml+xml"/>')
        spine.append(f'<itemref idref="ch{index}"/>')
    opf = f"""<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="es">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:9f8e7d6c-5b4a-4321-8765-0fedcba98765</dc:identifier>
    <dc:title>Cuaderno sin índice</dc:title>
    <dc:creator>Anónimo</dc:creator>
    <dc:language>es</dc:language>
    <meta property="dcterms:modified">2024-04-01T09:00:00Z</meta>
  </metadata>
  <manifest>
    {chr(10).join("    " + item for item in manifest)}
  </manifest>
  <spine>
    {chr(10).join("    " + item for item in spine)}
  </spine>
</package>
"""
    files.insert(1, ("OEBPS/content.opf", opf))
    write_epub(HERE / "sin-indice.epub", files)


def make_sin_contenido() -> None:
    opf = """<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="es">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:00000000-0000-4000-8000-000000000000</dc:identifier>
    <dc:title>Libro vacío</dc:title>
    <dc:language>es</dc:language>
    <meta property="dcterms:modified">2024-04-01T09:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="css" href="styles.css" media-type="text/css"/>
  </manifest>
  <spine></spine>
</package>
"""
    files = [
        ("META-INF/container.xml", CONTAINER),
        ("OEBPS/content.opf", opf),
        ("OEBPS/styles.css", STYLES),
    ]
    write_epub(HERE / "sin-contenido.epub", files)


def make_danado() -> None:
    rng = random.Random(42)
    data = bytes(rng.randrange(256) for _ in range(4096))
    path = HERE / "danado.epub"
    path.write_bytes(data)
    print(f"  {path.name}  {path.stat().st_size / 1024:.1f} KB")


def main() -> None:
    HERE.mkdir(parents=True, exist_ok=True)
    print("Generando EPUB de prueba:")
    make_cuaderno()
    make_epub2()
    make_sin_indice()
    make_sin_contenido()
    make_danado()


if __name__ == "__main__":
    main()
