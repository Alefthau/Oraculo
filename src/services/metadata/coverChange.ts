/**
 * Cambio de portada de un libro desde un archivo del dispositivo (imagen o
 * EPUB) o desde un candidato de Open Library. La imagen se valida, se guarda
 * en `coverFiles` (deduplicada por sha256) y el libro apunta a ella con
 * `coverfile:<sha>`; la fuente del campo queda como manual. Si la portada está
 * bloqueada no se toca.
 */
import JSZip from 'jszip';
import type { Book, CanonicalCandidate, CoverFile } from '@/models';
import { runTransaction } from '@/storage/db';
import { coverFilesRepository } from '@/storage/repositories';
import { coverFileRef } from './coverRefs';
import {
  COVER_MAX_BYTES,
  analyzeImageBlob,
  createCoverThumbnail,
  downloadCoverForCandidate,
  sha256Blob,
  type CoverAnalysis,
  type CoverDeps,
  type CoverDownloadResult,
  type CoverStore,
} from './covers';

function isoNow(): string {
  return new Date().toISOString();
}

export const MANUAL_COVER_MIN_WIDTH = 100;
export const MANUAL_COVER_MIN_HEIGHT = 150;
export const MANUAL_COVER_MAX_BYTES = 12 * 1024 * 1024;
export const COVER_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'];
export const COVER_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif'];

export interface ManualCoverDeps extends CoverDeps {
  analyze?: (blob: Blob) => Promise<CoverAnalysis>;
  makeThumb?: (blob: Blob) => Promise<Blob | undefined>;
  store?: CoverStore;
}

export interface CoverChangeResult {
  ok: boolean;
  sha256?: string;
  reason?: string;
  /** Verdadero cuando el campo «cover» está bloqueado en el libro. */
  locked?: boolean;
}

function isEpubFile(file: Blob & { name?: string }): boolean {
  const name = (file.name ?? '').toLowerCase();
  if (name.endsWith('.epub')) return true;
  return file.type === 'application/epub+zip';
}

function isImageFile(file: Blob & { name?: string }): boolean {
  if (file.type.startsWith('image/')) return true;
  const name = (file.name ?? '').toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
  return COVER_IMAGE_EXTENSIONS.includes(ext);
}

function mimeForName(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'bmp':
      return 'image/bmp';
    case 'avif':
      return 'image/avif';
    default:
      return 'image/jpeg';
  }
}

/** Valida una portada elegida a mano: menos estricta que Open Library, pero rechaza imágenes en blanco. */
export function validateManualCoverAnalysis(analysis: CoverAnalysis): { ok: boolean; reason?: string } {
  if (analysis.width < MANUAL_COVER_MIN_WIDTH || analysis.height < MANUAL_COVER_MIN_HEIGHT) {
    return {
      ok: false,
      reason: `La imagen es demasiado pequeña (${analysis.width}×${analysis.height}). Usa una de al menos ${MANUAL_COVER_MIN_WIDTH}×${MANUAL_COVER_MIN_HEIGHT}.`,
    };
  }
  if (analysis.blank) return { ok: false, reason: 'La imagen está en blanco.' };
  return { ok: true };
}

/** Saca la primera imagen de un EPUB (portada declarada en EPUB 3 o EPUB 2, o la primera imagen). */
export async function extractCoverFromEpub(data: Blob | ArrayBuffer | Uint8Array): Promise<Blob | null> {
  try {
    const zip = await JSZip.loadAsync(data);
    let coverPath: string | null = null;
    const opfEntry = Object.values(zip.files).find((entry) => !entry.dir && entry.name.toLowerCase().endsWith('.opf'));
    if (opfEntry) {
      const opf = await opfEntry.async('string');
      const baseDir = opfEntry.name.includes('/') ? opfEntry.name.slice(0, opfEntry.name.lastIndexOf('/') + 1) : '';
      const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
      const itemPattern = /<item\b([^>]*)\/?>/gi;
      let match: RegExpExecArray | null;
      while ((match = itemPattern.exec(opf))) {
        const attrs = match[1];
        const id = /\bid\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '';
        const href = /\bhref\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '';
        const mediaType = /\bmedia-type\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '';
        const properties = /\bproperties\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '';
        if (id && href) manifest.set(id, { href: decodeURIComponent(href), mediaType, properties });
      }
      const cover3 = [...manifest.values()].find((item) => item.properties.split(/\s+/).includes('cover-image'));
      let coverHref = cover3?.href;
      if (!coverHref) {
        const meta = /<meta\b[^>]*\bname\s*=\s*"cover"[^>]*>/i.exec(opf)?.[0] ?? '';
        const coverId = /\bcontent\s*=\s*"([^"]*)"/i.exec(meta)?.[1] ?? '';
        coverHref = coverId ? manifest.get(coverId)?.href : undefined;
      }
      if (!coverHref) {
        const firstImage = [...manifest.values()].find((item) => /^image\//i.test(item.mediaType));
        coverHref = firstImage?.href;
      }
      if (coverHref) {
        const clean = coverHref.replace(/^\.\//, '');
        const parts: string[] = baseDir.split('/').filter(Boolean);
        for (const segment of clean.split('/')) {
          if (segment === '..') parts.pop();
          else if (segment && segment !== '.') parts.push(segment);
        }
        const resolved = parts.join('/');
        if (zip.files[resolved]) coverPath = resolved;
      }
    }
    if (!coverPath) {
      const imageEntry = Object.values(zip.files)
        .filter((entry) => !entry.dir && /\.(jpe?g|png|webp|gif)$/i.test(entry.name) && !/^__MACOSX\//.test(entry.name))
        .sort((a, b) => a.name.localeCompare(b.name))[0];
      if (imageEntry) coverPath = imageEntry.name;
    }
    if (!coverPath) return null;
    const bytes = await zip.files[coverPath].async('uint8array');
    if (!bytes || bytes.length === 0) return null;
    const copy = new Uint8Array(bytes);
    return new Blob([copy.buffer], { type: mimeForName(coverPath) });
  } catch {
    return null;
  }
}

/**
 * Si el archivo es un EPUB, devuelve su portada como imagen; si ya es una
 * imagen, lo devuelve tal cual. Null si no hay una portada aprovechable.
 */
export async function coverBlobFromFile(file: File): Promise<{ blob: Blob; fromEpub: boolean } | null> {
  if (isEpubFile(file)) {
    const blob = await extractCoverFromEpub(file);
    return blob ? { blob, fromEpub: true } : null;
  }
  if (isImageFile(file)) return { blob: file, fromEpub: false };
  return null;
}

/** Valida, deduplica y guarda una portada elegida a mano en `coverFiles`. */
export async function saveManualCoverBlob(blob: Blob, deps: ManualCoverDeps = {}): Promise<CoverDownloadResult> {
  if (blob.size === 0) return { cover: null, reason: 'El archivo está vacío.' };
  if (blob.size > MANUAL_COVER_MAX_BYTES) return { cover: null, reason: 'La imagen supera los 12 MB.' };
  const analyze = deps.analyze ?? analyzeImageBlob;
  const makeThumb = deps.makeThumb ?? createCoverThumbnail;
  const store: CoverStore = deps.store ?? {
    get: (id) => coverFilesRepository.get(id),
    save: (file) => coverFilesRepository.save(file),
  };
  let analysis: CoverAnalysis;
  try {
    analysis = await analyze(blob);
  } catch {
    return { cover: null, reason: 'El archivo no es una imagen que se pueda leer.' };
  }
  const validation = validateManualCoverAnalysis(analysis);
  if (!validation.ok) return { cover: null, reason: validation.reason };
  const sha256 = await sha256Blob(blob);
  const existing = await store.get(sha256);
  if (existing) return { cover: existing };
  let thumbBlob: Blob | undefined;
  try {
    thumbBlob = await makeThumb(blob);
  } catch {
    thumbBlob = undefined;
  }
  const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
  const cover: CoverFile = {
    id: sha256,
    sha256,
    width: analysis.width,
    height: analysis.height,
    mime,
    size: blob.size,
    blob,
    thumbBlob,
    createdAt: new Date(deps.now ? deps.now() : Date.now()).toISOString(),
  };
  await store.save(cover);
  return { cover };
}

/** Asigna una portada ya guardada en `coverFiles` al libro, respetando el bloqueo del campo. */
export async function setBookCover(bookId: string, cover: Pick<CoverFile, 'sha256'>, sourceUrl?: string): Promise<CoverChangeResult> {
  return runTransaction(['books', 'fieldSources'], 'readwrite', async (tx) => {
    const nowIso = isoNow();
    const book = await tx.get<Book>('books', bookId);
    if (!book) return { ok: false, reason: 'El libro ya no existe en la biblioteca.' };
    const locked = new Set(book.lockedFields ?? []);
    if (locked.has('cover')) {
      return { ok: false, locked: true, reason: 'La portada está bloqueada. Desbloquéala en la tabla de metadatos para cambiarla.' };
    }
    const value = sourceUrl ?? coverFileRef(cover.sha256);
    const next: Book = {
      ...book,
      coverRef: coverFileRef(cover.sha256),
      coverHash: cover.sha256,
      coverSourceUrl: sourceUrl,
      updatedAt: nowIso,
    };
    await tx.put('books', next);
    await tx.put('fieldSources', {
      id: `${bookId}:cover`,
      bookId,
      field: 'cover',
      value,
      source: 'manual',
      confidence: 100,
      appliedAt: nowIso,
      updatedAt: nowIso,
    });
    return { ok: true, sha256: cover.sha256 };
  });
}

/** Cambia la portada desde una imagen (o la portada de un EPUB). */
export async function setBookCoverFromFile(bookId: string, file: File, deps: ManualCoverDeps = {}): Promise<CoverChangeResult> {
  const extracted = await coverBlobFromFile(file);
  if (!extracted) {
    return {
      ok: false,
      reason: isEpubFile(file)
        ? 'El EPUB no tiene una portada que se pueda usar.'
        : 'Elige una imagen (JPG, PNG, WebP…) o un EPUB.',
    };
  }
  const saved = await saveManualCoverBlob(extracted.blob, deps);
  if (!saved.cover) return { ok: false, reason: saved.reason ?? 'La imagen no es válida.' };
  const result = await setBookCover(bookId, saved.cover);
  if (result.ok && extracted.fromEpub) {
    await runTransaction(['books'], 'readwrite', async (tx) => {
      const book = await tx.get<Book>('books', bookId);
      if (book) await tx.put('books', { ...book, coverSourceUrl: undefined });
    });
  }
  return result;
}

/** Cambia la portada por la de un candidato de Open Library (con su porcentaje que sea). */
export async function setBookCoverFromCandidate(
  bookId: string,
  candidate: Pick<CanonicalCandidate, 'coverId' | 'coverUrl'>,
  deps: CoverDeps = {},
): Promise<CoverChangeResult> {
  const book = await runTransaction(['books'], 'readonly', async (tx) => tx.get<Book>('books', bookId));
  if (!book) return { ok: false, reason: 'El libro ya no existe en la biblioteca.' };
  if ((book.lockedFields ?? []).includes('cover')) {
    return { ok: false, locked: true, reason: 'La portada está bloqueada. Desbloquéala en la tabla de metadatos para cambiarla.' };
  }
  const downloaded = await downloadCoverForCandidate(candidate, deps);
  if (!downloaded.cover) return { ok: false, reason: downloaded.reason ?? 'No se pudo descargar la portada.' };
  return setBookCover(bookId, downloaded.cover, downloaded.cover.sourceUrl);
}

export { COVER_MAX_BYTES };
