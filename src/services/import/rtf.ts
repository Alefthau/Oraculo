/**
 * Conversor de RTF a documento interno para el EPUB.
 *
 * Es un intérprete propio y deliberadamente acotado del formato RTF: entiende
 * grupos `{…}`, párrafos (`\par`), saltos de línea (`\line`), negritas (`\b`),
 * cursivas (`\i`), subrayado (`\ul`), tachado (`\strike`), caracteres Unicode
 * (`\uN`), bytes en la página de códigos del documento (`\'hh` con `\ansicpg`,
 * por defecto Windows-1252), títulos por estilo (`\s1`–`\s3`, `\outlinelevel`)
 * y los destinos que deben ignorarse (`\fonttbl`, `\colortbl`, `\stylesheet`,
 * `\info`, `\pict`, `\object`…). Los metadatos de título y autor se leen de
 * `{\info …}`.
 *
 * Limitaciones reales: las tablas se convierten en texto corrido (cada fila es
 * un párrafo), las imágenes y objetos incrustados se omiten, los campos se
 * sustituyen por su texto visible y no se conserva la alineación ni el color.
 */
import { escapeHtmlText } from '@/services/translations/translationFormat';
import { ImportError, cleanMetadataText, titleFromFileName } from './epubImporter';
import type { ParsedChapter, ParsedDocument } from './parsedDocument';

export interface RtfRun {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
}

export interface RtfParagraph {
  runs: RtfRun[];
  headingLevel: number;
}

export interface RtfParseResult {
  title?: string;
  author?: string;
  paragraphs: RtfParagraph[];
  wordCount: number;
}

interface RtfState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  hidden: boolean;
  headingLevel: number;
  uc: number;
  skip: boolean;
}

/** Destinos que no son texto legible y se saltan completos. */
const SKIP_DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'headerl', 'headerr',
  'headerf', 'footerl', 'footerr', 'footerf', 'listtable', 'listoverridetable', 'rsidtbl', 'generator',
  'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'xmlnstbl', 'mmathPr', 'fldinst',
  'shppict', 'nonshppict', 'bkmkstart', 'bkmkend', 'filetbl', 'revtbl', 'pgdsctbl', 'aftncn', 'footnote',
  'ftnsep', 'ftnsepc', 'ftncn', 'annotation', 'atnid', 'atnauthor', 'xe', 'tc', 'tcn', 'company', 'category',
  'keywords', 'operator', 'subject', 'manager', 'doccomm', 'hlinkbase', 'creatim', 'revtim', 'printim',
  'buptim', 'version', 'edmins', 'nofpages', 'nofwords', 'nofchars', 'nofcharsws', 'pn', 'pntext', 'listtext',
  'listlevel', 'listname', 'listid', 'listoverride', 'ls', 'ilvl', 'shp', 'shpinst', 'sp', 'sn', 'sv', 'shptxt',
  'objdata', 'result', 'nonshppict', 'blipuid', 'picprop', 'fchars', 'lchars', 'mmath', 'passwordhash', 'password',
]);

function freshState(): RtfState {
  return { bold: false, italic: false, underline: false, strike: false, hidden: false, headingLevel: 0, uc: 1, skip: false };
}

function decoderLabel(codepage: number): string {
  if (codepage === 65001) return 'utf-8';
  if (codepage === 932) return 'shift_jis';
  if (codepage === 936) return 'gbk';
  if (codepage === 949) return 'euc-kr';
  if (codepage === 950) return 'big5';
  if (codepage === 874) return 'windows-874';
  if (codepage >= 1250 && codepage <= 1258) return `windows-${codepage}`;
  return 'windows-1252';
}

function decodeCodepage(bytes: Uint8Array, codepage: number): string {
  try {
    return new TextDecoder(decoderLabel(codepage)).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Texto plano de un fragmento RTF (para los campos de `{\info …}`). */
export function decodeRtfPlain(fragment: string): string {
  let out = '';
  let index = 0;
  let skipNext = 0;
  const bytes: number[] = [];
  const flush = () => {
    if (bytes.length === 0) return;
    out += decodeCodepage(new Uint8Array(bytes.splice(0, bytes.length)), 1252);
  };
  while (index < fragment.length) {
    const ch = fragment[index];
    if (ch === '{' || ch === '}' || ch === '\r' || ch === '\n') {
      index += 1;
      continue;
    }
    if (ch === '\\') {
      const next = fragment[index + 1];
      if (next === "'") {
        const value = parseInt(fragment.slice(index + 2, index + 4), 16);
        index += 4;
        if (Number.isFinite(value)) {
          if (skipNext > 0) skipNext -= 1;
          else bytes.push(value);
        }
        continue;
      }
      if (next === '\\' || next === '{' || next === '}') {
        flush();
        if (skipNext > 0) skipNext -= 1;
        else out += next;
        index += 2;
        continue;
      }
      if (next && /[a-zA-Z]/.test(next)) {
        let end = index + 1;
        while (end < fragment.length && /[a-zA-Z]/.test(fragment[end])) end += 1;
        const word = fragment.slice(index + 1, end).toLowerCase();
        let cursor = end;
        let param = '';
        if (fragment[cursor] === '-') {
          param = '-';
          cursor += 1;
        }
        while (cursor < fragment.length && fragment[cursor] >= '0' && fragment[cursor] <= '9') {
          param += fragment[cursor];
          cursor += 1;
        }
        if (fragment[cursor] === ' ') cursor += 1;
        index = cursor;
        if (word === 'u' && param && param !== '-') {
          flush();
          const value = parseInt(param, 10);
          const code = value < 0 ? value + 65536 : value;
          out += String.fromCharCode(code);
          skipNext = 1;
        }
        continue;
      }
      index += 2;
      continue;
    }
    index += 1;
    if (skipNext > 0) {
      skipNext -= 1;
      continue;
    }
    flush();
    out += ch;
  }
  flush();
  return out.replace(/\s+/g, ' ').trim();
}

/** Devuelve el contenido del grupo `{…}` que empieza en `start` (con llaves equilibradas). */
function readGroup(source: string, start: number): { content: string; end: number } | null {
  if (source[start] !== '{') return null;
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    const ch = source[index];
    if (ch === '\\') {
      index += 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return { content: source.slice(start, index + 1), end: index };
    }
  }
  return null;
}

function extractInfoField(infoGroup: string, key: string): string | undefined {
  const pattern = new RegExp(`\\{\\\\${key}(?![a-zA-Z])`, 'i');
  const match = pattern.exec(infoGroup);
  if (!match) return undefined;
  const group = readGroup(infoGroup, match.index);
  if (!group) return undefined;
  const inner = group.content.slice(1, -1).replace(/^\\[a-zA-Z]+-?\d*\s?/, '');
  const text = decodeRtfPlain(inner);
  return text || undefined;
}

function extractInfo(source: string): { title?: string; author?: string } {
  const start = source.search(/\{\\info(?![a-zA-Z])/);
  if (start < 0) return {};
  const group = readGroup(source, start);
  if (!group) return {};
  return {
    title: extractInfoField(group.content, 'title'),
    author: extractInfoField(group.content, 'author'),
  };
}

function runsToHtml(runs: RtfRun[]): string {
  return runs
    .map((run) => {
      let html = escapeHtmlText(run.text).replace(/\n/g, '<br/>');
      if (run.strike) html = `<s>${html}</s>`;
      if (run.underline) html = `<u>${html}</u>`;
      if (run.italic) html = `<em>${html}</em>`;
      if (run.bold) html = `<strong>${html}</strong>`;
      return html;
    })
    .join('');
}

/** Interpreta el cuerpo RTF y devuelve los párrafos con sus estilos. */
export function parseRtfText(source: string): RtfParseResult {
  const info = extractInfo(source);
  const paragraphs: RtfParagraph[] = [];
  let runs: RtfRun[] = [];
  let byteBuffer: number[] = [];
  let codepage = 1252;
  let state: RtfState = freshState();
  const stack: RtfState[] = [];
  let skipFallback = 0;
  let index = 0;

  const flushBytes = () => {
    if (byteBuffer.length === 0) return;
    const bytes = new Uint8Array(byteBuffer);
    byteBuffer = [];
    appendString(decodeCodepage(bytes, codepage));
  };

  const appendString = (text: string) => {
    if (!text || state.skip || state.hidden) return;
    const last = runs[runs.length - 1];
    if (
      last &&
      last.bold === state.bold &&
      last.italic === state.italic &&
      last.underline === state.underline &&
      last.strike === state.strike
    ) {
      last.text += text;
    } else {
      runs.push({ text, bold: state.bold, italic: state.italic, underline: state.underline, strike: state.strike });
    }
  };
  /** Antes de añadir texto literal, vuelca los bytes hex pendientes para no desordenarlos. */
  const pushText = (text: string) => {
    flushBytes();
    appendString(text);
  };

  const endParagraph = () => {
    flushBytes();
    const hasText = runs.some((run) => run.text.trim().length > 0);
    if (hasText) paragraphs.push({ runs: runs.map((run) => ({ ...run })), headingLevel: state.headingLevel });
    runs = [];
  };

  const handleControlWord = (word: string, param: number | undefined) => {
    if (SKIP_DESTINATIONS.has(word)) {
      state.skip = true;
      return;
    }
    if (state.skip) return;
    switch (word) {
      case 'ansicpg':
        if (param && param > 0) codepage = param;
        break;
      case 'par':
        endParagraph();
        break;
      case 'line':
        pushText('\n');
        break;
      case 'tab':
        pushText(' ');
        break;
      case 'b':
        state.bold = param !== 0;
        break;
      case 'i':
        state.italic = param !== 0;
        break;
      case 'ul':
        state.underline = param !== 0;
        break;
      case 'ulnone':
        state.underline = false;
        break;
      case 'strike':
        state.strike = param !== 0;
        break;
      case 'v':
        state.hidden = param !== 0;
        break;
      case 'plain':
        state.bold = false;
        state.italic = false;
        state.underline = false;
        state.strike = false;
        state.hidden = false;
        break;
      case 'pard':
        state.headingLevel = 0;
        break;
      case 's':
        if (param !== undefined && param >= 1 && param <= 3) state.headingLevel = param;
        else if (param === 0) state.headingLevel = 0;
        break;
      case 'outlinelevel':
        if (param !== undefined && param >= 0 && param <= 2) state.headingLevel = param + 1;
        break;
      case 'uc':
        if (param !== undefined) state.uc = Math.max(0, param);
        break;
      case 'u': {
        const raw = param ?? 0;
        const code = raw < 0 ? raw + 65536 : raw;
        if (code > 0) pushText(String.fromCharCode(code));
        skipFallback = state.uc;
        break;
      }
      case 'emdash':
        pushText('—');
        break;
      case 'endash':
        pushText('–');
        break;
      case 'lquote':
        pushText('‘');
        break;
      case 'rquote':
        pushText('’');
        break;
      case 'ldblquote':
        pushText('“');
        break;
      case 'rdblquote':
        pushText('”');
        break;
      case 'bullet':
        pushText('•');
        break;
      case 'emspace':
      case 'enspace':
      case 'qmspace':
        pushText(' ');
        break;
      case 'cell':
        pushText(' ');
        break;
      case 'row':
      case 'page':
      case 'sect':
      case 'column':
        endParagraph();
        break;
      default:
        break;
    }
  };

  while (index < source.length) {
    const ch = source[index];
    if (ch === '{') {
      flushBytes();
      stack.push({ ...state });
      index += 1;
      continue;
    }
    if (ch === '}') {
      flushBytes();
      const previous = stack.pop();
      if (previous) state = previous;
      index += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      index += 1;
      continue;
    }
    if (ch === '\\') {
      const next = source[index + 1];
      if (next === undefined) {
        index += 1;
        continue;
      }
      if (next === "'") {
        const value = parseInt(source.slice(index + 2, index + 4), 16);
        index += 4;
        if (skipFallback > 0) {
          skipFallback -= 1;
          continue;
        }
        if (!state.skip && Number.isFinite(value)) byteBuffer.push(value);
        continue;
      }
      if (next === '\\' || next === '{' || next === '}') {
        index += 2;
        if (skipFallback > 0) {
          skipFallback -= 1;
          continue;
        }
        pushText(next);
        continue;
      }
      if (next === '~') {
        index += 2;
        pushText('\u00A0');
        continue;
      }
      if (next === '-' || next === '_' || next === ':' || next === '|') {
        index += 2;
        if (next === '_') pushText('-');
        continue;
      }
      if (next === '*') {
        index += 2;
        state.skip = true;
        continue;
      }
      if (next === '\n' || next === '\r') {
        index += 2;
        endParagraph();
        continue;
      }
      if (/[a-zA-Z]/.test(next)) {
        let end = index + 1;
        while (end < source.length && /[a-zA-Z]/.test(source[end])) end += 1;
        const word = source.slice(index + 1, end).toLowerCase();
        let cursor = end;
        let paramText = '';
        if (source[cursor] === '-') {
          paramText = '-';
          cursor += 1;
        }
        while (cursor < source.length && source[cursor] >= '0' && source[cursor] <= '9') {
          paramText += source[cursor];
          cursor += 1;
        }
        const hasParam = paramText.length > 0 && paramText !== '-';
        const param = hasParam ? parseInt(paramText, 10) : undefined;
        if (source[cursor] === ' ') cursor += 1;
        index = cursor;
        if (word === 'bin') {
          index += Math.max(0, param ?? 0);
          continue;
        }
        handleControlWord(word, param);
        continue;
      }
      index += 2;
      continue;
    }
    index += 1;
    if (skipFallback > 0) {
      skipFallback -= 1;
      continue;
    }
    if (state.skip) continue;
    pushText(ch === '\t' ? ' ' : ch);
  }
  endParagraph();

  let wordCount = 0;
  for (const paragraph of paragraphs) {
    const text = paragraph.runs.map((run) => run.text).join(' ').trim();
    if (text) wordCount += text.split(/\s+/).length;
  }
  return { title: info.title, author: info.author, paragraphs, wordCount };
}

/** Convierte un RTF en el documento común para el EPUB interno. */
export function parseRtf(source: string, fileName: string): ParsedDocument {
  if (!/^\s*\{\\rtf/.test(source)) {
    throw new ImportError('corrupt', `«${fileName}» no es un archivo RTF válido (no empieza por {\\rtf).`);
  }
  const result = parseRtfText(source);
  const title = cleanMetadataText(result.title, 300) || titleFromFileName(fileName);
  const chapters: ParsedChapter[] = [];
  let current: { title: string; parts: string[] } = { title, parts: [] };
  let hasHeadings = false;

  const flush = () => {
    if (current.parts.some((part) => part.trim().length > 0)) {
      chapters.push({ title: current.title || title, html: current.parts.join('\n') });
    }
  };

  for (const paragraph of result.paragraphs) {
    const html = runsToHtml(paragraph.runs).trim();
    if (!html) continue;
    if (paragraph.headingLevel >= 1 && paragraph.headingLevel <= 3) {
      hasHeadings = true;
      if (paragraph.headingLevel <= 2) {
        const headingText = paragraph.runs.map((run) => run.text).join(' ').replace(/\s+/g, ' ').trim();
        flush();
        current = {
          title: headingText || `Capítulo ${chapters.length + 1}`,
          parts: [`<h2 class="chapter-title">${html}</h2>`],
        };
        continue;
      }
      current.parts.push(`<h3>${html}</h3>`);
      continue;
    }
    current.parts.push(`<p>${html}</p>`);
  }
  flush();

  if (chapters.length === 0) {
    throw new ImportError('no-content', `«${fileName}» no contiene texto legible.`);
  }
  // Si no hay títulos, el libro queda en un único capítulo con el título del documento.
  void hasHeadings;

  return {
    title,
    authors: result.author ? [cleanMetadataText(result.author, 200) || result.author] : [],
    chapters,
    wordCount: result.wordCount,
  };
}
