/**
 * Conversor de Markdown a HTML seguro para el EPUB interno.
 *
 * No usa ninguna librería externa y nunca deja pasar HTML del archivo: el
 * texto se escapa siempre y solo se generan las etiquetas que produce este
 * módulo (títulos, párrafos, listas, citas, código, negritas, cursivas,
 * tachado y enlaces http/https/mailto). Las imágenes se muestran como texto
 * («[imagen: descripción]») para no cargar recursos externos.
 *
 * Capítulos: cada título `#` o `##` abre un capítulo nuevo; el texto anterior
 * al primer título va en un capítulo «Inicio». El primer `#` da el título del
 * libro. Los títulos `###` a `######` se conservan dentro del capítulo.
 */
import { escapeHtmlText } from '@/services/translations/translationFormat';
import { titleFromFileName } from './epubImporter';
import type { ParsedChapter, ParsedDocument } from './parsedDocument';

function escapeAttr(value: string): string {
  return escapeHtmlText(String(value ?? '')).replace(/"/g, '&quot;');
}

/** Solo se permiten enlaces web, correo y anclas internas. */
export function sanitizeMarkdownUrl(url: string): string | undefined {
  const trimmed = String(url ?? '').trim().replace(/^<|>$/g, '');
  if (!trimmed) return undefined;
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed;
  if (/^#[A-Za-z0-9_-]+$/.test(trimmed)) return trimmed;
  return undefined;
}

function renderEmphasis(escaped: string): string {
  let out = escaped;
  out = out.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__(?=\S)([\s\S]*?\S)__/g, '<strong>$1</strong>');
  out = out.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<s>$1</s>');
  out = out.replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\*)/g, '$1<em>$2</em>');
  out = out.replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?![\w_])/g, '$1<em>$2</em>');
  return out;
}

/** Convierte el marcado en línea (código, enlaces, énfasis) a HTML seguro. */
export function renderMarkdownInline(raw: string): string {
  const tokens: string[] = [];
  const hold = (html: string): string => {
    tokens.push(html);
    return `\u0000${tokens.length - 1}\u0000`;
  };
  let text = String(raw ?? '').replace(/\u0000/g, '');
  // Escapes con barra invertida: \* \_ \# …
  text = text.replace(/\\([\\`*_{}\[\]()#+\-.!~|>])/g, (_, ch: string) => hold(escapeHtmlText(ch)));
  // Código en línea
  text = text.replace(/`([^`]+)`/g, (_, code: string) => hold(`<code>${escapeHtmlText(code)}</code>`));
  // Imágenes: solo el texto alternativo (sin cargar recursos externos)
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt: string) =>
    hold(escapeHtmlText(alt ? `[imagen: ${alt}]` : '[imagen]')),
  );
  // Enlaces
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label: string, url: string) => {
    const safe = sanitizeMarkdownUrl(url);
    const labelHtml = renderEmphasis(escapeHtmlText(label));
    if (!safe) return hold(labelHtml);
    return hold(`<a href="${escapeAttr(safe)}" rel="noopener noreferrer">${labelHtml}</a>`);
  });
  // Enlaces automáticos <https://…>
  text = text.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/g, (_, url: string) =>
    hold(`<a href="${escapeAttr(url)}" rel="noopener noreferrer">${escapeHtmlText(url)}</a>`),
  );
  let html = escapeHtmlText(text);
  html = renderEmphasis(html);
  html = html.replace(/\u0000(\d+)\u0000/g, (_, index: string) => tokens[Number(index)] ?? '');
  return html;
}

const FENCE_RE = /^\s*(```+|~~~+)\s*([\w-]*)\s*$/;
const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR_RE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;

function isBlockStart(line: string): boolean {
  return FENCE_RE.test(line) || HEADING_RE.test(line) || HR_RE.test(line) || LIST_RE.test(line) || QUOTE_RE.test(line);
}

/** Convierte líneas de Markdown (sin títulos de capítulo) en HTML seguro. */
export function renderMarkdownBlocks(lines: string[]): string {
  const out: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    // Bloque de código cercado
    const fence = line.match(FENCE_RE);
    if (fence) {
      const marker = fence[1].slice(0, 3);
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith(marker)) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1; // línea de cierre
      const language = fence[2] ? ` class="language-${escapeAttr(fence[2])}"` : '';
      out.push(`<pre><code${language}>${escapeHtmlText(code.join('\n'))}</code></pre>`);
      continue;
    }

    // Separador horizontal
    if (HR_RE.test(line)) {
      out.push('<hr/>');
      index += 1;
      continue;
    }

    // Título interno (### a ######); # y ## ya se usaron para los capítulos
    const heading = line.match(HEADING_RE);
    if (heading) {
      const level = Math.min(6, Math.max(3, heading[1].length));
      out.push(`<h${level}>${renderMarkdownInline(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    // Cita
    if (QUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && (QUOTE_RE.test(lines[index]) || lines[index].trim() === '')) {
        const match = lines[index].match(QUOTE_RE);
        if (match) quoteLines.push(match[1]);
        else if (quoteLines.length > 0 && index + 1 < lines.length && QUOTE_RE.test(lines[index + 1])) quoteLines.push('');
        else break;
        index += 1;
      }
      out.push(`<blockquote>\n${renderMarkdownBlocks(quoteLines)}\n</blockquote>`);
      continue;
    }

    // Listas (ordenadas o con viñetas)
    const listItem = line.match(LIST_RE);
    if (listItem) {
      const ordered = /\d/.test(listItem[2]);
      const items: string[] = [];
      while (index < lines.length) {
        const current = lines[index].match(LIST_RE);
        if (current) {
          const itemOrdered = /\d/.test(current[2]);
          if (itemOrdered !== ordered) break;
          items.push(`<li>${renderMarkdownInline(current[3])}</li>`);
          index += 1;
          continue;
        }
        // Continuación de un elemento (línea indentada que no abre otro bloque)
        if (lines[index].trim() && /^\s{2,}/.test(lines[index]) && items.length > 0 && !isBlockStart(lines[index])) {
          items[items.length - 1] = items[items.length - 1].replace(/<\/li>$/, ` ${renderMarkdownInline(lines[index].trim())}</li>`);
          index += 1;
          continue;
        }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>\n${items.join('\n')}\n</${tag}>`);
      continue;
    }

    // Párrafo: líneas consecutivas hasta una línea en blanco o un bloque nuevo
    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    if (paragraph.length === 0) {
      // Línea que abre un bloque pero no coincidió (por ejemplo, un título mal formado)
      paragraph.push(lines[index].trim());
      index += 1;
    }
    out.push(`<p>${renderMarkdownInline(paragraph.join(' '))}</p>`);
  }
  return out.join('\n');
}

interface FrontMatter {
  title?: string;
  author?: string;
  description?: string;
  language?: string;
}

function stripFrontMatter(lines: string[]): { meta: FrontMatter; lines: string[] } {
  const meta: FrontMatter = {};
  if (lines.length === 0 || lines[0].trim() !== '---') return { meta, lines };
  let end = -1;
  for (let index = 1; index < Math.min(lines.length, 60); index += 1) {
    if (lines[index].trim() === '---' || lines[index].trim() === '...') {
      end = index;
      break;
    }
  }
  if (end < 0) return { meta, lines };
  for (let index = 1; index < end; index += 1) {
    const match = lines[index].match(/^([A-Za-z_][\w-]*)\s*:\s*(.+?)\s*$/);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2].replace(/^["']|["']$/g, '').trim();
    if (!value) continue;
    if (key === 'title') meta.title = value;
    else if (key === 'author' || key === 'authors') meta.author = value;
    else if (key === 'description' || key === 'summary' || key === 'abstract') meta.description = value;
    else if (key === 'lang' || key === 'language') meta.language = value;
  }
  return { meta, lines: lines.slice(end + 1) };
}

function cleanHeading(value: string): string {
  return value
    .replace(/\s+#+\s*$/, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function countWords(lines: string[]): number {
  let count = 0;
  for (const line of lines) {
    const trimmed = line.replace(/[#>*_`~\-]/g, ' ').trim();
    if (trimmed) count += trimmed.split(/\s+/).length;
  }
  return count;
}

interface RawChapter {
  title: string;
  level: number;
  lines: string[];
}

/** Analiza un documento Markdown y lo devuelve como capítulos listos para el EPUB interno. */
export function parseMarkdown(rawText: string, fileName: string): ParsedDocument {
  const allLines = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const { meta, lines } = stripFrontMatter(allLines);

  const rawChapters: RawChapter[] = [];
  let current: RawChapter | null = null;
  let inFence = false;
  let documentTitle: string | undefined;

  for (const line of lines) {
    if (FENCE_RE.test(line)) inFence = !inFence;
    const heading = !inFence ? line.match(HEADING_RE) : null;
    if (heading && heading[1].length <= 2) {
      const title = cleanHeading(heading[2]) || `Capítulo ${rawChapters.length + 1}`;
      if (heading[1].length === 1 && !documentTitle) documentTitle = title;
      if (current && current.lines.some((entry) => entry.trim().length > 0)) {
        rawChapters.push(current);
        current = { title, level: heading[1].length, lines: [] };
      } else if (current) {
        current.title = title;
        current.level = heading[1].length;
      } else {
        current = { title, level: heading[1].length, lines: [] };
      }
      continue;
    }
    if (!current) current = { title: '', level: 0, lines: [] };
    current.lines.push(line);
  }
  if (current && current.lines.some((entry) => entry.trim().length > 0)) rawChapters.push(current);

  const title = meta.title || documentTitle || titleFromFileName(fileName);
  const chapters: ParsedChapter[] = [];

  rawChapters.forEach((chapter, index) => {
    const chapterTitle = chapter.title || (index === 0 ? title : `Capítulo ${index + 1}`);
    const body = renderMarkdownBlocks(chapter.lines);
    const headingHtml = chapter.title ? `<h2 class="chapter-title">${renderMarkdownInline(chapter.title)}</h2>\n` : '';
    if (body.trim() || chapter.title) {
      chapters.push({ title: chapterTitle, html: `${headingHtml}${body}`.trim() });
    }
  });

  return {
    title,
    authors: meta.author ? [meta.author] : [],
    description: meta.description,
    language: meta.language,
    chapters,
    wordCount: countWords(lines),
  };
}
