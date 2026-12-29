/**
 * Extracción de texto de un PDF para traducirlo (Fase 12).
 *
 * Usa la capa de texto de PDF.js (la misma que el lector usa para buscar y
 * seleccionar). Cada página se convierte en un capítulo y sus líneas se
 * agrupan en párrafos por proximidad vertical y tamaño de fuente; los
 * encabezados se detectan por tamaño. Un PDF no guarda la estructura del
 * libro, así que la salida es un EPUB reflowable (o texto por páginas) y se
 * avisa de que no reproduce la maquetación exacta. Si el PDF es un escaneo
 * sin capa de texto se lanza `TranslationSourceError('scanned')`.
 */
import { loadPdfjs, pdfResourceOptions } from '@/reader/pdf/pdfjs';
import { hashTranslationSource, normalizeMarkup, stripMarkup, escapeHtmlText } from '../translationFormat';
import { detectLanguage } from './detectLanguage';
import { TranslationSourceError, type ExtractedBlock, type ExtractedBook, type ExtractedChapter } from './types';

interface RawItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hasEOL: boolean;
}

interface Line {
  text: string;
  x: number;
  y: number;
  size: number;
}

/** Texto mínimo para considerar que una página tiene capa de texto real. */
const MIN_TEXT_CHARS = 40;

function toRawItems(items: unknown[]): RawItem[] {
  const result: RawItem[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { str?: unknown; transform?: unknown; width?: unknown; height?: unknown; hasEOL?: unknown };
    if (typeof candidate.str !== 'string' || !candidate.str.trim()) continue;
    const transform = Array.isArray(candidate.transform) ? candidate.transform.map(Number) : [];
    const x = Number.isFinite(transform[4]) ? transform[4] : 0;
    const y = Number.isFinite(transform[5]) ? transform[5] : 0;
    const size = Math.hypot(Number(transform[2]) || 0, Number(transform[3]) || 0) || Number(candidate.height) || 12;
    result.push({
      str: candidate.str,
      x,
      y,
      width: Number(candidate.width) || 0,
      height: size,
      hasEOL: candidate.hasEOL === true,
    });
  }
  return result;
}

function median(values: number[]): number {
  if (values.length === 0) return 12;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Agrupa los fragmentos de texto en líneas visuales (misma altura, por x). */
function buildLines(items: RawItem[]): Line[] {
  const sorted = [...items].sort((a, b) => {
    const dy = b.y - a.y;
    if (Math.abs(dy) > 2) return dy;
    return a.x - b.x;
  });
  const lines: Line[] = [];
  for (const item of sorted) {
    const current = lines[lines.length - 1];
    if (current && Math.abs(current.y - item.y) <= Math.max(2, item.height * 0.25)) {
      const needsSpace = item.x - (current.x + current.text.length * 0) > 0 && !/\s$/.test(current.text) && !/^\s/.test(item.str);
      current.text += needsSpace ? ` ${item.str.trim()}` : item.str.trim();
      current.size = Math.max(current.size, item.height);
      continue;
    }
    lines.push({ text: item.str.trim(), x: item.x, y: item.y, size: item.height });
  }
  return lines.filter((line) => line.text.length > 0);
}

function joinLineText(previous: string, next: string): string {
  if (/[A-Za-zÀ-ÖØ-öø-ÿ]-$/.test(previous)) return previous.slice(0, -1) + next;
  return `${previous} ${next}`;
}

function toBlock(kind: ExtractedBlock['kind'], text: string): ExtractedBlock | null {
  const plain = stripMarkup(normalizeMarkup(escapeHtmlText(text)));
  if (!plain || !/[A-Za-zÀ-ÖØ-öø-ÿ0-9]/.test(plain)) return null;
  const sourceText = normalizeMarkup(escapeHtmlText(text));
  return { kind, sourceText, sourcePlain: plain, sourceHash: hashTranslationSource(sourceText) };
}

/** Convierte las líneas de una página en bloques (títulos, encabezados, párrafos). */
export function blocksFromPdfLines(lines: Line[]): ExtractedBlock[] {
  if (lines.length === 0) return [];
  const bodySize = median(lines.filter((line) => line.text.length > 20).map((line) => line.size)) || median(lines.map((line) => line.size));
  const blocks: ExtractedBlock[] = [];
  let paragraph: Line[] = [];
  const flush = () => {
    if (paragraph.length === 0) return;
    let text = paragraph[0].text;
    for (let i = 1; i < paragraph.length; i += 1) text = joinLineText(text, paragraph[i].text);
    const block = toBlock('paragraph', text.replace(/\s+/g, ' ').trim());
    if (block) blocks.push(block);
    paragraph = [];
  };
  for (const line of lines) {
    // Números de página y pies diminutos: no se traducen.
    if (line.size < bodySize * 0.82 && line.text.length <= 8) {
      flush();
      continue;
    }
    if (line.size >= bodySize * 1.3) {
      flush();
      const kind = line.size >= bodySize * 1.55 ? 'title' : 'heading';
      const block = toBlock(kind, line.text);
      if (block) blocks.push(block);
      continue;
    }
    const previous = paragraph[paragraph.length - 1];
    if (previous) {
      const gap = previous.y - line.y;
      const expected = Math.max(previous.size, line.size) * 1.75;
      if (gap > expected) flush();
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}

/**
 * Extrae un PDF: metadatos, una página por capítulo y párrafos por página.
 * Lanza `scanned` si no hay capa de texto suficiente.
 */
export async function extractPdf(data: ArrayBuffer | Uint8Array, fallbackTitle = 'Documento sin título'): Promise<ExtractedBook> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let pdfjs: Awaited<ReturnType<typeof loadPdfjs>>;
  try {
    pdfjs = await loadPdfjs();
  } catch (error) {
    throw new TranslationSourceError('unreadable', 'No se pudo cargar el motor de lectura PDF. Comprueba la conexión e inténtalo de nuevo.', {
      cause: error,
    });
  }
  const task = pdfjs.getDocument({ data: bytes, ...pdfResourceOptions(), verbosity: 0 });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (error) {
    const name = (error as { name?: string } | null)?.name ?? '';
    if (name === 'PasswordException') {
      throw new TranslationSourceError('password', 'El PDF está protegido con contraseña; no se puede leer su texto para traducirlo.', {
        cause: error,
      });
    }
    throw new TranslationSourceError('corrupt', 'El archivo está dañado o no es un PDF válido.', { cause: error });
  }
  try {
    let infoTitle = '';
    let infoAuthor = '';
    try {
      const metadata = await doc.getMetadata();
      const info = (metadata.info ?? {}) as { Title?: unknown; Author?: unknown };
      infoTitle = typeof info.Title === 'string' ? info.Title.trim() : '';
      infoAuthor = typeof info.Author === 'string' ? info.Author.trim() : '';
    } catch {
      // Sin metadatos: se sigue con el texto.
    }
    const chapters: ExtractedChapter[] = [];
    let totalChars = 0;
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const items = toRawItems((content.items ?? []) as unknown[]);
      const lines = buildLines(items);
      const blocks = blocksFromPdfLines(lines);
      const pageChars = blocks.reduce((sum, block) => sum + block.sourcePlain.length, 0);
      totalChars += pageChars;
      if (blocks.length === 0) continue;
      const firstHeading = blocks.find((block) => block.kind === 'title' || block.kind === 'heading');
      chapters.push({
        index: chapters.length,
        title: firstHeading?.sourcePlain || `Página ${pageNumber}`,
        href: `page-${pageNumber}`,
        blocks,
      });
      page.cleanup();
    }
    if (totalChars < MIN_TEXT_CHARS || chapters.length === 0) {
      throw new TranslationSourceError(
        'scanned',
        'Este PDF no tiene capa de texto (parece un escaneo o solo imágenes). No se puede extraer el texto para traducirlo; necesitaría OCR, que Pliego aún no incluye.',
      );
    }
    const sample = chapters
      .slice(0, 3)
      .flatMap((chapter) => chapter.blocks.slice(0, 20))
      .map((block) => block.sourcePlain)
      .join(' ');
    const language = detectLanguage(sample);
    return {
      format: 'pdf',
      title: infoTitle || fallbackTitle,
      author: infoAuthor || undefined,
      language,
      languageSource: language ? 'detected' : 'unknown',
      chapters,
    };
  } finally {
    try {
      await task.destroy();
    } catch {
      // Nada que liberar.
    }
  }
}
