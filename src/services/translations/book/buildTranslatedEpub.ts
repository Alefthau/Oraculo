/**
 * Generador del EPUB 3 traducido (Fase 12).
 *
 * Construye un EPUB 3 reflowable nuevo y autocontenido con JSZip:
 * - `mimetype` primero y sin comprimir (requisito del formato).
 * - `META-INF/container.xml` → `OEBPS/content.opf`.
 * - Metadatos: dc:identifier nuevo, título traducido, autor original,
 *   dc:language de destino, dc:source con el original, fecha y generador.
 * - `nav.xhtml` (EPUB 3) y `toc.ncx` (compatibilidad con lectores antiguos).
 * - Un XHTML por capítulo en el mismo orden, con h2/h3, p, em, strong,
 *   enlaces internos remapeados, listas, citas y notas al pie.
 * - Portada original reutilizada (si la hay), CSS propio legible y un
 *   colofón discreto que indica la traducción automática y el modelo usado.
 */
import JSZip from 'jszip';
import type { TranslationBlockKind } from '@/models';
import { escapeHtmlText } from '../translationFormat';

export interface BuildEpubBlock {
  kind: TranslationBlockKind;
  /** Traducción con marcado permitido (em, strong, a). */
  translation: string;
}

export interface BuildEpubChapter {
  title: string;
  /** Ruta original del documento dentro del EPUB de origen (para enlaces). */
  sourceHref?: string;
  blocks: BuildEpubBlock[];
}

export interface BuildEpubCover {
  data: Uint8Array;
  mimeType: string;
  fileName?: string;
}

export interface BuildTranslatedEpubInput {
  title: string;
  /** Título original, para dc:source y el colofón. */
  originalTitle: string;
  author?: string;
  language: string;
  sourceLanguage?: string;
  /** Identificador original (ISBN, UUID…) si se conoce. */
  sourceIdentifier?: string;
  identifier: string;
  /** Fecha ISO de la traducción (dc:date). */
  date: string;
  modified?: string;
  chapters: BuildEpubChapter[];
  cover?: BuildEpubCover;
  model: string;
  generator?: string;
  languageLabel?: string;
  sourceLanguageLabel?: string;
}

export interface BuiltEpub {
  data: Uint8Array;
  mimeType: string;
  fileName: string;
  coverDataUrl?: string;
  /** Número de capítulos incluidos. */
  chapterCount: number;
}

const EPUB_MIME = 'application/epub+zip';

function esc(value: string): string {
  return escapeHtmlText(String(value ?? '')).replace(/"/g, '&quot;');
}


function bytesToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    result += alphabet[b0 >> 2];
    result += alphabet[((b0 & 3) << 4) | (b1 >> 4)];
    result += i + 1 < bytes.length ? alphabet[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    result += i + 2 < bytes.length ? alphabet[b2 & 63] : '=';
  }
  return result;
}

function extensionFor(mimeType: string, fileName?: string): string {
  const fromName = fileName?.toLowerCase().match(/\.(png|jpe?g|gif|webp|svg)$/)?.[1];
  if (fromName) return fromName === 'jpeg' ? 'jpg' : fromName;
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('gif')) return 'gif';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('svg')) return 'svg';
  return 'jpg';
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Mapa de rutas originales → nuevos capítulos para remapear enlaces internos. */
export function buildChapterFileMap(chapters: BuildEpubChapter[]): Map<string, string> {
  const map = new Map<string, string>();
  chapters.forEach((chapter, index) => {
    const file = chapterFileName(index);
    const href = chapter.sourceHref?.trim();
    if (!href) return;
    const clean = href.split('#')[0];
    map.set(clean, file);
    map.set(decodeSafe(clean), file);
    const base = clean.split('/').pop();
    if (base) map.set(base, file);
  });
  return map;
}

export function chapterFileName(index: number): string {
  return `chapter-${String(index + 1).padStart(3, '0')}.xhtml`;
}

/** Reescribe los enlaces del marcado traducido: internos al nuevo capítulo, externos intactos. */
export function rewriteMarkupLinks(markup: string, fileMap: Map<string, string>): string {
  return String(markup ?? '').replace(/<a\s+href="([^"]*)"([^>]*)>/gi, (whole, rawHref: string) => {
    const href = rawHref.replace(/&amp;/g, '&').trim();
    if (!href) return whole;
    if (/^(https?:|mailto:|tel:)/i.test(href) || href.startsWith('#')) return whole;
    const [rawPath, hash] = href.split('#');
    const path = decodeSafe(rawPath);
    const base = path.split('/').pop() ?? '';
    const target = fileMap.get(path) ?? fileMap.get(base);
    if (!target) return whole;
    const next = hash ? `${target}#${hash}` : target;
    return `<a href="${esc(next)}">`;
  });
}

const CHAPTER_CSS = `/* Pliego · estilos neutros para la lectura del EPUB traducido */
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
h1, h2, h3 {
  font-family: "Helvetica Neue", Arial, sans-serif;
  line-height: 1.25;
  color: #2b241c;
  margin: 1.6em 0 0.6em;
  page-break-after: avoid;
  break-after: avoid;
}
h1 { font-size: 1.7em; }
h2 { font-size: 1.4em; margin-top: 1.2em; }
h3 { font-size: 1.15em; }
p { margin: 0 0 0.85em; text-indent: 0; }
em { font-style: italic; }
strong { font-weight: 700; }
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
aside.nota {
  margin: 1em 0;
  padding-top: 0.5em;
  border-top: 1px solid #d9cdb9;
  font-size: 0.88em;
  color: #4a4137;
}
.chapter { page-break-before: always; }
.colofon {
  margin-top: 2.4em;
  padding-top: 0.9em;
  border-top: 1px solid #d9cdb9;
  font-family: "Helvetica Neue", Arial, sans-serif;
  font-size: 0.82em;
  line-height: 1.5;
  color: #6b6156;
}
.colofon p { margin: 0 0 0.5em; }
.cover { margin: 0; padding: 0; text-align: center; }
.cover img { max-width: 100%; max-height: 100vh; height: auto; }
`;

function chapterBody(blocks: BuildEpubBlock[], fileMap: Map<string, string>, chapterTitle: string, headingId: string): string {
  const parts: string[] = [];
  const first = blocks[0];
  const titleAlreadyRendered = first?.kind === 'title' && stripTagText(first.translation) === chapterTitle.trim();
  // El título sintético (el del índice) lleva el ancla del capítulo; si ya hay
  // un bloque de título traducido, el ancla va en él. Nunca en los dos.
  const syntheticTitle = !titleAlreadyRendered && Boolean(chapterTitle.trim());
  if (syntheticTitle) {
    parts.push(`<h2 id="${headingId}">${esc(chapterTitle.trim())}</h2>`);
  }
  let index = 0;
  while (index < blocks.length) {
    const block = blocks[index];
    const markup = rewriteMarkupLinks(block.translation, fileMap);
    if (block.kind === 'title' || block.kind === 'heading') {
      const tag = block.kind === 'title' ? 'h2' : 'h3';
      const idAttr = index === 0 && !syntheticTitle ? ` id="${headingId}"` : '';
      parts.push(`<${tag}${idAttr}>${markup}</${tag}>`);
      index += 1;
      continue;
    }
    if (block.kind === 'list') {
      const items: string[] = [];
      while (index < blocks.length && blocks[index].kind === 'list') {
        items.push(`<li>${rewriteMarkupLinks(blocks[index].translation, fileMap)}</li>`);
        index += 1;
      }
      parts.push(`<ul>\n${items.join('\n')}\n</ul>`);
      continue;
    }
    if (block.kind === 'quote') {
      const quotes: string[] = [];
      while (index < blocks.length && blocks[index].kind === 'quote') {
        quotes.push(`<p>${rewriteMarkupLinks(blocks[index].translation, fileMap)}</p>`);
        index += 1;
      }
      parts.push(`<blockquote>\n${quotes.join('\n')}\n</blockquote>`);
      continue;
    }
    if (block.kind === 'footnote') {
      parts.push(`<aside class="nota" epub:type="footnote"><p>${markup}</p></aside>`);
      index += 1;
      continue;
    }
    parts.push(`<p>${markup}</p>`);
    index += 1;
  }
  return parts.join('\n');
}

function stripTagText(markup: string): string {
  return String(markup ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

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

/** Nombre de archivo seguro para la descarga del EPUB. */
export function safeEpubFileName(title: string, languageLabel?: string): string {
  const cleanTitle = String(title ?? '').trim();
  const label = String(languageLabel ?? '').trim();
  // Si el título ya termina en «(Idioma)» no se repite el sufijo.
  const composed =
    label && !cleanTitle.toLowerCase().endsWith(`(${label.toLowerCase()})`) ? `${cleanTitle} (${label})` : cleanTitle;
  const base = composed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  return `${base || 'Libro traducido'}.epub`;
}

/** Construye el EPUB 3 traducido completo. */
export async function buildTranslatedEpub(input: BuildTranslatedEpubInput): Promise<BuiltEpub> {
  const language = (input.language || 'es').toLowerCase();
  const modified = (input.modified || input.date || new Date().toISOString()).replace(/\.\d+Z$/, 'Z');
  const date = input.date || modified;
  const generator = input.generator || 'Pliego';
  const chapters = input.chapters.filter((chapter) => chapter.blocks.length > 0);
  if (chapters.length === 0) throw new Error('No hay capítulos traducidos para construir el EPUB.');
  const fileMap = buildChapterFileMap(chapters);
  const zip = new JSZip();

  // 1. mimetype: SIEMPRE el primer archivo y sin comprimir.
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
  zip.file('OEBPS/styles/pliego.css', CHAPTER_CSS);

  // 4. Portada
  const coverExt = input.cover ? extensionFor(input.cover.mimeType, input.cover.fileName) : '';
  const coverHref = input.cover ? `images/cover.${coverExt}` : '';
  let coverDataUrl: string | undefined;
  if (input.cover) {
    zip.file(`OEBPS/${coverHref}`, input.cover.data, { binary: true });
    coverDataUrl = `data:${input.cover.mimeType};base64,${bytesToBase64(input.cover.data)}`;
    zip.file(
      'OEBPS/cover.xhtml',
      xhtmlDocument(
        language,
        input.title,
        `<div class="cover"><img src="${esc(coverHref)}" alt="${esc(input.title)}"/></div>`,
        'cover',
      ),
    );
  }

  // 5. Capítulos en orden
  const manifestItems: string[] = [];
  const spineItems: string[] = [];
  const navItems: string[] = [];
  const navPoints: string[] = [];
  manifestItems.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  manifestItems.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
  manifestItems.push('<item id="css" href="styles/pliego.css" media-type="text/css"/>');
  if (input.cover) {
    manifestItems.push(`<item id="cover-image" href="${esc(coverHref)}" media-type="${esc(input.cover.mimeType)}" properties="cover-image"/>`);
    manifestItems.push('<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>');
    spineItems.push('<itemref idref="cover" linear="yes"/>');
  }
  chapters.forEach((chapter, index) => {
    const file = chapterFileName(index);
    const id = `chapter-${index + 1}`;
    const headingId = `ch-${index + 1}`;
    const title = chapter.title.trim() || `Capítulo ${index + 1}`;
    const body = `<section class="chapter" epub:type="chapter" id="${headingId}-section">\n${chapterBody(chapter.blocks, fileMap, title, headingId)}\n</section>`;
    zip.file(`OEBPS/${file}`, xhtmlDocument(language, title, body));
    manifestItems.push(`<item id="${id}" href="${file}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${id}"/>`);
    navItems.push(`<li><a href="${file}#${headingId}">${esc(title)}</a></li>`);
    navPoints.push(`<navPoint id="navPoint-${index + 1}" playOrder="${index + 1}">
      <navLabel><text>${esc(title)}</text></navLabel>
      <content src="${file}#${headingId}"/>
    </navPoint>`);
  });

  // 6. Colofón discreto con el modelo usado
  const sourceLangText = input.sourceLanguageLabel || input.sourceLanguage || 'idioma original';
  const targetLangText = input.languageLabel || language;
  const colophon = `<section class="colofon" epub:type="colophon">
<p>Traducción automática del ${esc(sourceLangText)} al ${esc(targetLangText)} realizada con el modelo ${esc(input.model || 'de OpenRouter')} mediante ${esc(generator)}.</p>
<p>El texto puede contener errores o perder matices. Para citas, estudio o cualquier uso que dependa del original, consulta la edición de origen: «${esc(input.originalTitle)}».</p>
</section>`;
  zip.file('OEBPS/colophon.xhtml', xhtmlDocument(language, `Colofón · ${input.title}`, colophon));
  manifestItems.push('<item id="colophon" href="colophon.xhtml" media-type="application/xhtml+xml"/>');
  spineItems.push('<itemref idref="colophon"/>');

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
${input.cover ? '<li><a epub:type="cover" href="cover.xhtml">Portada</a></li>' : ''}
<li><a epub:type="bodymatter" href="${chapterFileName(0)}">Inicio del texto</a></li>
</ol>
</nav>
</body>
</html>
`,
  );

  // 8. toc.ncx (compatibilidad)
  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${esc(language)}">
<head>
<meta name="dtb:uid" content="${esc(input.identifier)}"/>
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
  const sourceValue = input.sourceIdentifier
    ? input.sourceIdentifier
    : input.originalTitle
      ? `${input.originalTitle}${input.author ? ` — ${input.author}` : ''}`
      : '';
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${esc(language)}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="pub-id">${esc(input.identifier)}</dc:identifier>
<dc:title id="title">${esc(input.title)}</dc:title>
${creatorXml}
<dc:language>${esc(language)}</dc:language>
${sourceValue ? `<dc:source>${esc(sourceValue)}</dc:source>` : ''}
<dc:date>${esc(date)}</dc:date>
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
  return {
    data,
    mimeType: EPUB_MIME,
    fileName: safeEpubFileName(input.title, targetLangText),
    coverDataUrl,
    chapterCount: chapters.length,
  };
}

/** Texto plano por capítulos/páginas para descargar (salida de PDF). */
export function buildTranslatedText(input: {
  title: string;
  originalTitle: string;
  languageLabel: string;
  model: string;
  chapters: Array<{ title: string; blocks: Array<{ translation: string }> }>;
  date: string;
}): string {
  const lines: string[] = [];
  lines.push(input.title);
  lines.push(`Traducción automática al ${input.languageLabel} · modelo ${input.model}`);
  lines.push(`Original: ${input.originalTitle}`);
  lines.push(`Fecha: ${input.date.slice(0, 10)}`);
  lines.push('');
  for (const chapter of input.chapters) {
    lines.push('');
    lines.push(`— ${chapter.title} —`);
    lines.push('');
    for (const block of chapter.blocks) {
      lines.push(stripTagText(block.translation));
      lines.push('');
    }
  }
  lines.push('');
  lines.push('— Fin del texto traducido —');
  lines.push('');
  return lines.join('\n');
}
