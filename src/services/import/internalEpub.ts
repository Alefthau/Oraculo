/**
 * Constructor de un EPUB 3 interno y autocontenido (JSZip).
 *
 * Los formatos que no son EPUB (TXT, Markdown, FB2, DOCX y RTF) se convierten
 * al importarlos en este EPUB, que es el que abre el lector de texto de Pliego.
 * El archivo original nunca se modifica: se guarda intacto en IndexedDB y el
 * EPUB convertido se guarda como archivo aparte.
 *
 * Estructura: `mimetype` sin comprimir, `META-INF/container.xml`,
 * `OEBPS/content.opf`, `nav.xhtml`, `toc.ncx`, `styles/pliego.css`, un XHTML
 * por capítulo y, si las hay, imágenes en `OEBPS/images/`.
 */
import JSZip from 'jszip';
import { escapeHtmlText } from '@/services/translations/translationFormat';

export interface InternalEpubChapter {
  title: string;
  /** HTML seguro ya generado por el conversor (solo etiquetas permitidas). */
  html: string;
}

export interface InternalEpubImage {
  fileName: string;
  mimeType: string;
  data: Uint8Array;
}

export interface InternalEpubInput {
  title: string;
  author?: string;
  language?: string;
  description?: string;
  identifier?: string;
  date?: string;
  chapters: InternalEpubChapter[];
  images?: InternalEpubImage[];
  /** Nombre de archivo (dentro de `images`) de la imagen que hace de portada. */
  coverImage?: string;
  /** Formato de origen (docx, rtf, txt, markdown, fb2). */
  sourceFormat?: string;
  generator?: string;
}

export interface BuiltInternalEpub {
  data: Uint8Array;
  chapterCount: number;
  mimeType: string;
}

const EPUB_MIME = 'application/epub+zip';

function esc(value: string): string {
  return escapeHtmlText(String(value ?? '')).replace(/"/g, '&quot;');
}

export function chapterFileName(index: number): string {
  return `chapter-${String(index + 1).padStart(3, '0')}.xhtml`;
}

const EPUB_CSS = `/* Pliego · estilos neutros para textos convertidos a EPUB */
html { font-size: 100%; }
body {
  margin: 0 auto;
  padding: 1.2em 1.1em 2em;
  max-width: 38em;
  font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Book Antiqua", serif;
  line-height: 1.62;
  color: #1f1b16;
  background: #fffdf8;
  text-align: left;
  hyphens: auto;
  overflow-wrap: break-word;
}
h1, h2, h3, h4, h5, h6 {
  font-family: "Helvetica Neue", Arial, sans-serif;
  line-height: 1.25;
  color: #2b241c;
  margin: 1.5em 0 0.6em;
  page-break-after: avoid;
  break-after: avoid;
}
h1 { font-size: 1.7em; }
h2 { font-size: 1.45em; }
h3 { font-size: 1.2em; }
h4, h5, h6 { font-size: 1.05em; }
p { margin: 0 0 0.85em; text-indent: 0; }
em { font-style: italic; }
strong { font-weight: 700; }
s { text-decoration: line-through; }
u { text-decoration: underline; }
a { color: #7a4b1e; text-decoration: underline; }
ul, ol { margin: 0 0 0.9em 1.3em; padding: 0; }
li { margin: 0 0 0.35em; }
blockquote {
  margin: 1em 0 1em 0.4em;
  padding: 0.1em 0 0.1em 0.9em;
  border-left: 3px solid #c9b99f;
  font-style: italic;
  color: #3a3128;
}
blockquote p { margin-bottom: 0.5em; }
pre {
  margin: 1em 0;
  padding: 0.7em 0.9em;
  background: #f3eee5;
  border-radius: 4px;
  white-space: pre-wrap;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 0.88em;
  line-height: 1.45;
}
code {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 0.9em;
}
hr { border: 0; border-top: 1px solid #d9cdb9; margin: 1.4em 0; }
table { border-collapse: collapse; margin: 1em 0; width: 100%; font-size: 0.92em; }
td, th { border: 1px solid #d9cdb9; padding: 0.3em 0.5em; vertical-align: top; text-align: left; }
img { max-width: 100%; height: auto; }
p.author, p.date { font-size: 0.9em; color: #5c5146; text-align: right; font-style: italic; }
p.empty-line { margin: 0; height: 0.9em; }
.poem { margin: 1em 0 1.2em; }
.stanza { margin: 0 0 0.9em; }
.verse { margin: 0; }
.subtitle { font-weight: 700; }
.annotation { font-style: italic; }
.chapter { page-break-before: always; }
.cover { margin: 0; padding: 0; text-align: center; }
.cover img { max-width: 100%; max-height: 100vh; height: auto; }
`;

function xhtmlDocument(language: string, title: string, body: string, bodyClass?: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${esc(language)}" lang="${esc(language)}">
<head>
<meta charset="utf-8"/>
<title>${esc(title)}</title>
<link rel="stylesheet" type="text/css" href="styles/pliego.css"/>
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
${body}
</body>
</html>
`;
}

/** Construye el EPUB 3 interno. Lanza un error si no hay capítulos. */
export async function buildInternalEpub(input: InternalEpubInput): Promise<BuiltInternalEpub> {
  const chapters = input.chapters.filter((chapter) => chapter.html.trim().length > 0 || chapter.title.trim().length > 0);
  if (chapters.length === 0) throw new Error('No hay contenido para construir el EPUB.');
  const language = (input.language || 'es').toLowerCase();
  const modified = (input.date || new Date().toISOString()).replace(/\.\d+Z$/, 'Z');
  const generator = input.generator || 'Pliego';
  const identifier = input.identifier || `urn:uuid:pliego-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const images = input.images ?? [];
  const coverImage = input.coverImage ? images.find((image) => image.fileName === input.coverImage) : undefined;

  const zip = new JSZip();
  // 1. mimetype: primero y sin comprimir (requisito del formato EPUB).
  zip.file('mimetype', EPUB_MIME, { compression: 'STORE' });
  // 2. container.xml
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`,
  );
  // 3. CSS
  zip.file('OEBPS/styles/pliego.css', EPUB_CSS);

  const manifestItems: string[] = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="css" href="styles/pliego.css" media-type="text/css"/>',
  ];
  const spineItems: string[] = [];

  // 4. Imágenes
  images.forEach((image, index) => {
    zip.file(`OEBPS/images/${image.fileName}`, image.data, { binary: true });
    const id = `img-${index + 1}`;
    const properties = coverImage && coverImage.fileName === image.fileName ? ' properties="cover-image"' : '';
    manifestItems.push(`<item id="${id}" href="images/${esc(image.fileName)}" media-type="${esc(image.mimeType)}"${properties}/>`);
  });

  // 5. Portada
  if (coverImage) {
    zip.file(
      'OEBPS/cover.xhtml',
      xhtmlDocument(
        language,
        input.title,
        `<div class="cover"><img src="images/${esc(coverImage.fileName)}" alt="${esc(input.title)}"/></div>`,
        'cover',
      ),
    );
    manifestItems.push('<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>');
    spineItems.push('<itemref idref="cover" linear="yes"/>');
  }

  // 6. Capítulos
  const navItems: string[] = [];
  const navPoints: string[] = [];
  chapters.forEach((chapter, index) => {
    const file = chapterFileName(index);
    const id = `chapter-${index + 1}`;
    const headingId = `ch-${index + 1}`;
    const title = chapter.title.trim() || `Capítulo ${index + 1}`;
    const body = `<section class="chapter" epub:type="chapter" id="${headingId}-section">\n${chapter.html}\n</section>`;
    zip.file(`OEBPS/${file}`, xhtmlDocument(language, title, body));
    manifestItems.push(`<item id="${id}" href="${file}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${id}"/>`);
    navItems.push(`<li><a href="${file}#${headingId}-section">${esc(title)}</a></li>`);
    navPoints.push(`<navPoint id="navPoint-${index + 1}" playOrder="${index + 1}">
      <navLabel><text>${esc(title)}</text></navLabel>
      <content src="${file}#${headingId}-section"/>
    </navPoint>`);
  });

  // 7. nav.xhtml
  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${esc(language)}" lang="${esc(language)}">
<head>
<meta charset="utf-8"/>
<title>Índice</title>
<link rel="stylesheet" type="text/css" href="styles/pliego.css"/>
</head>
<body>
<nav epub:type="toc" id="toc">
<h1>Índice</h1>
<ol>
${navItems.join('\n')}
</ol>
</nav>
<nav epub:type="landmarks" hidden="hidden">
<ol>
${coverImage ? '<li><a epub:type="cover" href="cover.xhtml">Portada</a></li>' : ''}
<li><a epub:type="bodymatter" href="${chapterFileName(0)}">Inicio del texto</a></li>
</ol>
</nav>
</body>
</html>
`,
  );

  // 8. toc.ncx
  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${esc(language)}">
<head>
<meta name="dtb:uid" content="${esc(identifier)}"/>
<meta name="dtb:depth" content="1"/>
<meta name="dtb:totalPageCount" content="0"/>
<meta name="dtb:maxPageNumber" content="0"/>
</head>
<docTitle><text>${esc(input.title)}</text></docTitle>
<navMap>
${navPoints.join('\n')}
</navMap>
</ncx>
`,
  );

  // 9. OPF
  const creatorXml = input.author ? `<dc:creator id="creator">${esc(input.author)}</dc:creator>` : '';
  const descriptionXml = input.description ? `<dc:description>${esc(input.description)}</dc:description>` : '';
  const sourceXml = input.sourceFormat ? `<dc:source>${esc(input.sourceFormat.toUpperCase())}</dc:source>` : '';
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${esc(language)}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="pub-id">${esc(identifier)}</dc:identifier>
<dc:title id="title">${esc(input.title)}</dc:title>
${creatorXml}
<dc:language>${esc(language)}</dc:language>
${descriptionXml}
${sourceXml}
<dc:date>${esc(modified)}</dc:date>
<meta property="dcterms:modified">${esc(modified)}</meta>
<meta name="generator" content="${esc(generator)}"/>
</metadata>
<manifest>
${manifestItems.join('\n')}
</manifest>
<spine toc="ncx">
${spineItems.join('\n')}
</spine>
</package>
`;
  zip.file('OEBPS/content.opf', opf);

  const data = await zip.generateAsync({
    type: 'uint8array',
    mimeType: EPUB_MIME,
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return { data, chapterCount: chapters.length, mimeType: EPUB_MIME };
}
