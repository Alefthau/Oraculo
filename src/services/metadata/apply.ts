/**
 * Aplicar metadatos a la ficha de un libro.
 *
 * Todo lo que cambia en un libro (ficha, autores, obra, edición, serie,
 * vínculo con la serie, procedencia de cada campo e identificadores externos)
 * se escribe en UNA sola transacción de IndexedDB: o se guarda todo, o no se
 * guarda nada. Los campos bloqueados por el usuario (`book.lockedFields`)
 * nunca se sobrescriben.
 *
 * La portada se descarga y valida ANTES de llamar aquí (ver `covers.ts`): la
 * transacción no puede esperar a la red.
 */
import type {
  Author,
  Book,
  CanonicalCandidate,
  Edition,
  ExternalId,
  FieldSource,
  ID,
  MetadataField,
  MetadataFieldSource,
  MetadataStatus,
  Series,
  SeriesKind,
  SeriesSource,
  Work,
  WorkSeries,
} from '@/models';
import { METADATA_FIELDS, METADATA_FIELD_LABELS, METADATA_SOURCE_LABELS, matchBookCategory, toSortName } from '@/models';
import type { StoreName, TransactionContext } from '@/storage/db';
import { runTransaction } from '@/storage/db';
import { newId } from '@/utils/id';
import { normalizeAuthorName, normalizeIsbn, normalizeLanguage, normalizeSeriesName, toIsbn13, yearFromDate } from './normalize';
import { cleanSeriesName, deriveSeriesLabel, detectSeriesFromTitle, formatPosition, isOmnibusTitle, pickSeriesMatch } from './series';
import { coverFileRef } from './coverRefs';

const APPLY_STORES: StoreName[] = [
  'books',
  'authors',
  'works',
  'editions',
  'series',
  'workSeries',
  'fieldSources',
  'externalIds',
];
const SERIES_STORES: StoreName[] = ['books', 'authors', 'works', 'series', 'workSeries', 'fieldSources'];
export const LOCAL_PROVIDER_ID = 'local';
export interface ApplyCoverInput {
  sha256: string;
  sourceUrl?: string;
}
export interface ApplyCandidateOptions {
  /** Confianza (0–100) del candidato; se guarda en la ficha y en cada campo. */
  score?: number;
  source?: MetadataFieldSource;
  /** Limita los campos que se pueden aplicar (por defecto, todos). */
  fields?: MetadataField[];
  /** Portada ya descargada y validada (o null si no había). */
  cover?: ApplyCoverInput | null;
  now?: () => Date;
}
export interface AppliedField {
  field: MetadataField;
  label: string;
  value?: string;
  source: MetadataFieldSource;
  /** Verdadero si el campo estaba bloqueado y no se ha tocado. */
  locked: boolean;
  applied: boolean;
}
export interface ApplyCandidateResult {
  book: Book;
  fields: AppliedField[];
  applied: MetadataField[];
  skipped: MetadataField[];
  workId: ID;
  editionId?: ID;
  series?: Series;
  seriesLink?: WorkSeries;
}
export class MetadataApplyError extends Error {
  readonly code: 'book_not_found' | 'invalid';
  constructor(code: 'book_not_found' | 'invalid', message: string) {
    super(message);
    this.name = 'MetadataApplyError';
    this.code = code;
  }
}
interface SeriesDraft {
  name: string;
  position: number | null;
  total?: number;
  isComplete?: boolean;
  kind: SeriesKind;
  source: SeriesSource;
  confidence: number;
  isPrimary?: boolean;
}
function isoNow(now?: () => Date): string {
  return (now ? now() : new Date()).toISOString();
}
function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const clean = value.trim().replace(/\s+/g, ' ');
    if (!clean) continue;
    const key = normalizeAuthorName(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}
async function writeFieldSource(
  tx: TransactionContext,
  bookId: ID,
  field: MetadataField,
  value: string,
  source: MetadataFieldSource,
  providerId: string | undefined,
  confidence: number | undefined,
  nowIso: string,
): Promise<void> {
  const id = `${bookId}:${field}`;
  const existing = await tx.get<FieldSource>('fieldSources', id);
  const row: FieldSource = {
    id,
    bookId,
    field,
    value,
    source,
    providerId,
    confidence,
    appliedAt: existing?.appliedAt ?? nowIso,
    updatedAt: nowIso,
  };
  await tx.put('fieldSources', row);
}
/** Busca un autor existente por nombre normalizado o crea uno nuevo sin duplicar. */
async function ensureAuthors(tx: TransactionContext, names: string[]): Promise<{ ids: ID[]; all: Author[] }> {
  const clean = uniqueStrings(names);
  if (clean.length === 0) return { ids: [], all: await tx.getAll<Author>('authors') };
  const all = await tx.getAll<Author>('authors');
  const byKey = new Map<string, Author>();
  for (const author of all) byKey.set(normalizeAuthorName(author.name), author);
  const ids: ID[] = [];
  for (const name of clean) {
    const key = normalizeAuthorName(name);
    let author = byKey.get(key);
    if (!author) {
      author = { id: newId('author'), name, sortName: toSortName(name) };
      all.push(author);
      byKey.set(key, author);
      await tx.put('authors', author);
    }
    ids.push(author.id);
  }
  return { ids, all };
}
function bookAuthorNames(book: Book, authors: Author[]): string[] {
  const byId = new Map(authors.map((author) => [author.id, author]));
  return book.authorIds.map((id) => byId.get(id)?.name).filter((name): name is string => Boolean(name));
}
/**
 * Crea o reutiliza la serie (canonizada por nombre normalizado + autoría
 * principal, fusionando alias) y guarda el vínculo obra ↔ serie.
 */
async function upsertSeriesLink(
  tx: TransactionContext,
  book: Book,
  workId: ID,
  draft: SeriesDraft,
  authorName: string | undefined,
  nowIso: string,
): Promise<{ series: Series; link: WorkSeries; label: string }> {
  const name = cleanSeriesName(draft.name);
  if (!name) throw new MetadataApplyError('invalid', 'La serie necesita un nombre.');
  const normalized = normalizeSeriesName(name);
  const existingSeries = await tx.getAll<Series>('series');
  let series = pickSeriesMatch(existingSeries, name, authorName ? normalizeAuthorName(authorName) : undefined);
  const isComplete = draft.isComplete === true && Boolean(draft.total && draft.total >= 2);
  if (!series) {
    series = {
      id: newId('ser'),
      name,
      normalizedName: normalized,
      authorName,
      aliases: normalized !== normalizeSeriesName(name) ? [name] : [],
      totalBooks: draft.total,
      isComplete: isComplete || undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } else {
    const aliases = new Set(series.aliases ?? []);
    if (normalizeSeriesName(series.name) !== normalized) aliases.add(name);
    if (aliases.size !== (series.aliases ?? []).length) series.aliases = Array.from(aliases);
    if (draft.total != null) series.totalBooks = draft.total;
    if (draft.isComplete != null) series.isComplete = draft.isComplete || undefined;
    if (!series.authorName && authorName) series.authorName = authorName;
    series.updatedAt = nowIso;
  }
  await tx.put('series', series);
  const existingLink = await tx.get<WorkSeries>('workSeries', [workId, series.id]);
  const position = draft.kind === 'omnibus' ? null : draft.position;
  const link: WorkSeries = {
    workId,
    seriesId: series.id,
    bookId: book.id,
    position,
    positionLabel: position != null ? formatPosition(position) : undefined,
    kind: draft.kind,
    isPrimary: draft.isPrimary ?? true,
    totalBooks: draft.total ?? series.totalBooks,
    isComplete: isComplete || undefined,
    confidence: draft.confidence,
    source: draft.source,
    createdAt: existingLink?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };
  // Los demás vínculos de la obra dejan de ser primarios; los de patrón se sustituyen.
  const siblings = await tx.getAllByIndex<WorkSeries>('workSeries', 'workId', workId);
  for (const sibling of siblings) {
    if (sibling.seriesId === series.id) continue;
    if (draft.source === 'provider' && sibling.source === 'pattern') {
      await tx.remove('workSeries', [sibling.workId, sibling.seriesId]);
      await pruneSeries(tx, sibling.seriesId);
    } else if (sibling.isPrimary) {
      await tx.put('workSeries', { ...sibling, isPrimary: false, updatedAt: nowIso });
    }
  }
  await tx.put('workSeries', link);
  const label = deriveSeriesLabel({
    position: link.position,
    total: link.totalBooks,
    isComplete: link.isComplete,
    isOmnibus: link.kind === 'omnibus',
  });
  return { series, link, label };
}
/** Borra una serie que se queda sin ningún libro enlazado (al cambiar o quitar la serie a mano). */
async function pruneSeries(tx: TransactionContext, seriesId: ID | undefined): Promise<void> {
  if (!seriesId) return;
  const links = await tx.getAllByIndex<WorkSeries>('workSeries', 'seriesId', seriesId);
  if (links.length === 0) await tx.remove('series', seriesId);
}
/** Obra local mínima para poder colgar una serie manual de un libro sin datos de proveedor. */
async function ensureWork(tx: TransactionContext, book: Book, authors: Author[], nowIso: string): Promise<ID> {
  if (book.workId) return book.workId;
  const workId = `${LOCAL_PROVIDER_ID}:${book.id}`;
  const existing = await tx.get<Work>('works', workId);
  const work: Work = {
    id: workId,
    providerId: LOCAL_PROVIDER_ID,
    providerKey: book.id,
    title: book.title,
    subtitle: book.subtitle,
    authors: bookAuthorNames(book, authors),
    firstPublishYear: book.publishYear,
    description: book.description,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };
  await tx.put('works', work);
  return workId;
}
/** Índice de la posición en la serie: número o null (ómnibus, desconocida). */
function seriesIndexValue(link: WorkSeries | undefined): number | undefined {
  if (!link || link.position == null) return undefined;
  return link.position;
}
// ------------------------------------------------------------------ aplicar ---
/**
 * Aplica un candidato a la ficha del libro en una única transacción.
 * Devuelve qué campos se aplicaron y cuáles se omitieron (bloqueados o vacíos).
 */
export async function applyCandidateToBook(
  bookId: ID,
  candidate: CanonicalCandidate,
  options: ApplyCandidateOptions = {},
): Promise<ApplyCandidateResult> {
  const source: MetadataFieldSource = options.source ?? 'provider';
  const allowed = new Set<MetadataField>(options.fields ?? METADATA_FIELDS);
  return runTransaction(APPLY_STORES, 'readwrite', async (tx) => {
    const nowIso = isoNow(options.now);
    const book = await tx.get<Book>('books', bookId);
    if (!book) throw new MetadataApplyError('book_not_found', 'El libro ya no existe en la biblioteca.');
    const locked = new Set(book.lockedFields ?? []);
    const score = options.score;
    const patch: Partial<Book> = {};
    const fields: AppliedField[] = [];
    const applied: MetadataField[] = [];
    const skipped: MetadataField[] = [];
    const authorsBefore = await tx.getAll<Author>('authors');
    const canApply = (field: MetadataField): boolean => {
      if (!allowed.has(field)) return false;
      if (locked.has(field)) {
        skipped.push(field);
        return false;
      }
      return true;
    };
    const mark = async (field: MetadataField, value: string, apply: () => void): Promise<void> => {
      apply();
      applied.push(field);
      fields.push({ field, label: METADATA_FIELD_LABELS[field], value, source, locked: false, applied: true });
      await writeFieldSource(tx, bookId, field, value, source, candidate.providerId, score, nowIso);
    };
    const noteSkipped = (field: MetadataField): void => {
      fields.push({ field, label: METADATA_FIELD_LABELS[field], source, locked: true, applied: false });
    };
    // --- Campos textuales ---
    const title = candidate.title?.trim();
    if (title) {
      if (canApply('title')) await mark('title', title, () => (patch.title = title));
      else noteSkipped('title');
    }
    const subtitle = candidate.subtitle?.trim();
    if (subtitle) {
      if (canApply('subtitle')) await mark('subtitle', subtitle, () => (patch.subtitle = subtitle));
      else noteSkipped('subtitle');
    }
    if (candidate.authors && candidate.authors.length > 0) {
      if (canApply('authors')) {
        const { ids } = await ensureAuthors(tx, candidate.authors);
        if (ids.length > 0) {
          const value = uniqueStrings(candidate.authors).join(', ');
          await mark('authors', value, () => (patch.authorIds = ids));
        }
      } else noteSkipped('authors');
    }
    const publisher = candidate.publisher?.trim();
    if (publisher) {
      if (canApply('publisher')) await mark('publisher', publisher, () => (patch.publisher = publisher));
      else noteSkipped('publisher');
    }
    const year = candidate.publishYear && Number.isFinite(candidate.publishYear) ? candidate.publishYear : undefined;
    if (year) {
      if (canApply('publicationDate')) {
        await mark('publicationDate', String(year), () => {
          patch.publicationDate = String(year);
          patch.publishYear = year;
        });
      } else noteSkipped('publicationDate');
    }
    if (candidate.language) {
      if (canApply('language')) await mark('language', candidate.language, () => (patch.language = candidate.language));
      else noteSkipped('language');
    }
    const isbn = candidate.isbn ? toIsbn13(candidate.isbn) ?? candidate.isbn.replace(/[\s-]/g, '') : undefined;
    if (isbn) {
      if (canApply('isbn')) await mark('isbn', isbn, () => (patch.isbn = isbn));
      else noteSkipped('isbn');
    }
    const description = candidate.description?.trim();
    if (description) {
      if (canApply('description')) await mark('description', description, () => (patch.description = description));
      else noteSkipped('description');
    }
    const pageCount = candidate.pageCount && candidate.pageCount > 0 ? Math.round(candidate.pageCount) : undefined;
    if (pageCount) {
      if (canApply('pageCount')) {
        await mark('pageCount', String(pageCount), () => {
          patch.metadata = { ...(book.metadata ?? {}), pageCount };
        });
      } else noteSkipped('pageCount');
    }
    const category = candidate.category ? matchBookCategory(candidate.category) : undefined;
    if (category) {
      if (canApply('category')) await mark('category', category, () => (patch.category = category));
      else noteSkipped('category');
    }
    if (options.cover?.sha256) {
      if (canApply('cover')) {
        const sha = options.cover.sha256;
        const value = options.cover.sourceUrl ?? coverFileRef(sha);
        await mark('cover', value, () => {
          patch.coverRef = coverFileRef(sha);
          patch.coverHash = sha;
          patch.coverSourceUrl = options.cover?.sourceUrl;
        });
      } else noteSkipped('cover');
    }
    // --- Obra y edición canónicas ---
    const workKey = candidate.workKey ?? candidate.providerKey;
    const workId = `${candidate.providerId}:${workKey}`;
    const existingWork = await tx.get<Work>('works', workId);
    const authorNames = uniqueStrings(candidate.authors ?? []);
    const work: Work = {
      id: workId,
      providerId: candidate.providerId,
      providerKey: workKey,
      title: candidate.title,
      subtitle: candidate.subtitle,
      authors: authorNames.length > 0 ? authorNames : existingWork?.authors ?? [],
      firstPublishYear: year ?? existingWork?.firstPublishYear,
      description: description ?? existingWork?.description,
      coverId: candidate.coverId ?? existingWork?.coverId,
      createdAt: existingWork?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
    await tx.put('works', work);
    let editionId: ID | undefined;
    const editionKey = candidate.editionKey ?? candidate.providerKey;
    if (editionKey) {
      editionId = `${candidate.providerId}:${editionKey}`;
      const existingEdition = await tx.get<Edition>('editions', editionId);
      const edition: Edition = {
        id: editionId,
        workId,
        providerId: candidate.providerId,
        providerKey: editionKey,
        title: candidate.title,
        subtitle: candidate.subtitle,
        publisher: publisher ?? existingEdition?.publisher,
        publishYear: year ?? existingEdition?.publishYear,
        language: candidate.language ?? existingEdition?.language,
        isbn: isbn ?? existingEdition?.isbn,
        pageCount: pageCount ?? existingEdition?.pageCount,
        coverId: candidate.coverId ?? existingEdition?.coverId,
        createdAt: existingEdition?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };
      await tx.put('editions', edition);
    }
    patch.workId = workId;
    if (editionId) patch.editionId = editionId;
    // --- Serie y posición ---
    const previousWorkId = book.workId;
    let seriesResult: { series: Series; link: WorkSeries; label: string } | undefined;
    const authorName = authorNames[0] ?? bookAuthorNames(book, authorsBefore)[0];
    const omnibus = isOmnibusTitle(candidate.title) || isOmnibusTitle(book.title);
    let draft: SeriesDraft | undefined;
    if (candidate.seriesName && cleanSeriesName(candidate.seriesName)) {
      draft = {
        name: candidate.seriesName,
        position: candidate.seriesPosition ?? null,
        total: candidate.seriesTotal,
        kind: omnibus ? 'omnibus' : 'series',
        source: 'provider',
        confidence: score ?? 95,
      };
    } else {
      const detected = detectSeriesFromTitle(candidate.title) ?? detectSeriesFromTitle(book.title);
      if (detected) {
        draft = {
          name: detected.name,
          position: detected.position,
          total: detected.total,
          kind: detected.isOmnibus ? 'omnibus' : 'series',
          source: 'pattern',
          confidence: Math.round(detected.confidence * 100),
        };
      }
    }
    if (draft) {
      if (canApply('series')) {
        seriesResult = await upsertSeriesLink(tx, book, workId, draft, authorName, nowIso);
        const { series, link, label } = seriesResult;
        const value = `${series.name} · ${label}`;
        patch.seriesId = series.id;
        patch.seriesIndex = seriesIndexValue(link);
        applied.push('series');
        fields.push({ field: 'series', label: METADATA_FIELD_LABELS.series, value, source: draft.source === 'manual' ? 'manual' : draft.source, locked: false, applied: true });
        await writeFieldSource(tx, bookId, 'series', value, draft.source, candidate.providerId, draft.confidence, nowIso);
      } else noteSkipped('series');
    } else if (book.seriesId && (!previousWorkId || previousWorkId === workId)) {
      // El candidato no trae serie: se conserva la que ya tenía el libro y se
      // enlaza a la obra nueva para que aparezca en la vista de la serie.
      const link = await tx.get<WorkSeries>('workSeries', [workId, book.seriesId]);
      if (!link) {
        await tx.put('workSeries', {
          workId,
          seriesId: book.seriesId,
          bookId: book.id,
          position: book.seriesIndex ?? null,
          positionLabel: book.seriesIndex != null ? formatPosition(book.seriesIndex) : undefined,
          kind: omnibus ? 'omnibus' : 'series',
          isPrimary: true,
          confidence: 100,
          source: 'manual',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }
    // --- Vínculo con la obra anterior (series manuales o locales) ---
    if (previousWorkId && previousWorkId !== workId) {
      const oldLinks = await tx.getAllByIndex<WorkSeries>('workSeries', 'workId', previousWorkId);
      for (const oldLink of oldLinks) {
        const keepLink = !applied.includes('series') && book.seriesId != null && oldLink.seriesId === book.seriesId;
        if (keepLink) {
          // El candidato no trae serie (o el campo está bloqueado): el vínculo
          // que ya tenía el libro pasa a la obra nueva para no perder la serie.
          const migrated: WorkSeries = { ...oldLink, workId, bookId: book.id, updatedAt: nowIso };
          await tx.put('workSeries', migrated);
          await tx.remove('workSeries', [oldLink.workId, oldLink.seriesId]);
        } else if (oldLink.source !== 'provider') {
          await tx.remove('workSeries', [oldLink.workId, oldLink.seriesId]);
          await pruneSeries(tx, oldLink.seriesId);
        }
      }
      if (previousWorkId.startsWith(`${LOCAL_PROVIDER_ID}:`)) await tx.remove('works', previousWorkId);
    }
    // --- Identificadores externos ---
    const external: Array<Pick<ExternalId, 'type' | 'value'>> = [];
    if (isbn) external.push({ type: 'isbn', value: isbn });
    if (candidate.workKey) external.push({ type: 'work', value: candidate.workKey });
    if (candidate.editionKey) external.push({ type: 'edition', value: candidate.editionKey });
    if (candidate.coverId) external.push({ type: 'cover', value: String(candidate.coverId) });
    for (const item of external) {
      const id = `${bookId}:${item.type}:${item.value}`;
      const existing = await tx.get<ExternalId>('externalIds', id);
      const row: ExternalId = {
        id,
        bookId,
        workId,
        providerId: candidate.providerId,
        type: item.type,
        value: item.value,
        createdAt: existing?.createdAt ?? nowIso,
      };
      await tx.put('externalIds', row);
    }
    // --- Ficha ---
    const nextBook: Book = {
      ...book,
      ...patch,
      metadataStatus: applied.length > 0 ? 'matched' : book.metadataStatus ?? 'pending',
      metadataConfidence: score ?? book.metadataConfidence,
      updatedAt: nowIso,
    };
    await tx.put('books', nextBook);
    return {
      book: nextBook,
      fields,
      applied,
      skipped,
      workId,
      editionId,
      series: seriesResult?.series,
      seriesLink: seriesResult?.link,
    };
  });
}
/** Cambia solo el estado de metadatos del libro (sin tocar el resto de la ficha). */
export async function markBookMetadataStatus(bookId: ID, status: MetadataStatus, confidence?: number): Promise<void> {
  await runTransaction(['books'], 'readwrite', async (tx) => {
    const book = await tx.get<Book>('books', bookId);
    if (!book) return;
    const next: Book = {
      ...book,
      metadataStatus: status,
      metadataConfidence: confidence ?? book.metadataConfidence,
      updatedAt: isoNow(),
    };
    await tx.put('books', next);
  });
}
/** Bloquea o desbloquea un campo de la ficha. */
export async function toggleFieldLock(bookId: ID, field: MetadataField, locked: boolean): Promise<Book | undefined> {
  return runTransaction(['books'], 'readwrite', async (tx) => {
    const book = await tx.get<Book>('books', bookId);
    if (!book) return undefined;
    const current = new Set(book.lockedFields ?? []);
    if (locked) current.add(field);
    else current.delete(field);
    const next: Book = { ...book, lockedFields: Array.from(current), updatedAt: isoNow() };
    await tx.put('books', next);
    return next;
  });
}
export interface ManualSeriesInput {
  name: string;
  position: number | null;
  total?: number;
  isComplete?: boolean;
}
export interface ManualSeriesResult {
  book: Book;
  series?: Series;
  link?: WorkSeries;
  label?: string;
}
/**
 * Guarda la serie editada a mano desde la ficha. Bloquea el campo «series»
 * para que una búsqueda posterior no la pise. Con el nombre vacío se quita la
 * serie y se libera el bloqueo.
 */
export async function saveManualSeries(bookId: ID, input: ManualSeriesInput): Promise<ManualSeriesResult> {
  return runTransaction(SERIES_STORES, 'readwrite', async (tx) => {
    const nowIso = isoNow();
    const book = await tx.get<Book>('books', bookId);
    if (!book) throw new MetadataApplyError('book_not_found', 'El libro ya no existe en la biblioteca.');
    const name = cleanSeriesName(input.name);
    const authors = await tx.getAll<Author>('authors');
    const locked = new Set(book.lockedFields ?? []);
    if (!name) {
      // Quitar la serie.
      if (book.workId) {
        const links = await tx.getAllByIndex<WorkSeries>('workSeries', 'workId', book.workId);
        for (const link of links) {
          if (link.bookId === bookId || !link.bookId) {
            await tx.remove('workSeries', [link.workId, link.seriesId]);
            await pruneSeries(tx, link.seriesId);
          }
        }
        if (book.workId.startsWith(`${LOCAL_PROVIDER_ID}:`)) await tx.remove('works', book.workId);
      }
      locked.delete('series');
      const next: Book = { ...book, seriesId: undefined, seriesIndex: undefined, lockedFields: Array.from(locked), updatedAt: nowIso };
      await tx.put('books', next);
      await tx.remove('fieldSources', `${bookId}:series`);
      return { book: next };
    }
    const workId = await ensureWork(tx, book, authors, nowIso);
    const authorName = bookAuthorNames(book, authors)[0];
    const position = input.position != null && Number.isFinite(input.position) ? input.position : null;
    const total = input.total && input.total >= 1 ? Math.round(input.total) : undefined;
    const draft: SeriesDraft = {
      name,
      position,
      total,
      isComplete: input.isComplete === true && Boolean(total && total >= 2),
      kind: isOmnibusTitle(book.title) ? 'omnibus' : 'series',
      source: 'manual',
      confidence: 100,
      isPrimary: true,
    };
    const previousSeriesId = book.seriesId;
    const { series, link, label } = await upsertSeriesLink(tx, book, workId, draft, authorName, nowIso);
    if (previousSeriesId && previousSeriesId !== series.id) {
      await tx.remove('workSeries', [workId, previousSeriesId]);
      await pruneSeries(tx, previousSeriesId);
    }
    locked.add('series');
    const value = `${series.name} · ${label}`;
    const next: Book = {
      ...book,
      workId,
      seriesId: series.id,
      seriesIndex: seriesIndexValue(link),
      lockedFields: Array.from(locked),
      updatedAt: nowIso,
    };
    await tx.put('books', next);
    await writeFieldSource(tx, bookId, 'series', value, 'manual', undefined, 100, nowIso);
    return { book: next, series, link, label };
  });
}
/**
 * Detecta la serie por el patrón del título («Saga X (libro 2)», «Saga X #3»…)
 * y la aplica con confianza baja si el libro aún no tiene serie ni la tiene
 * bloqueada. Nunca pisa un dato del proveedor.
 */
export async function applyPatternSeries(bookId: ID): Promise<ManualSeriesResult | null> {
  return runTransaction(SERIES_STORES, 'readwrite', async (tx) => {
    const nowIso = isoNow();
    const book = await tx.get<Book>('books', bookId);
    if (!book) return null;
    if (book.seriesId) return null;
    if ((book.lockedFields ?? []).includes('series')) return null;
    const detected = detectSeriesFromTitle(book.title);
    if (!detected) return null;
    const authors = await tx.getAll<Author>('authors');
    const workId = await ensureWork(tx, book, authors, nowIso);
    const authorName = bookAuthorNames(book, authors)[0];
    const draft: SeriesDraft = {
      name: detected.name,
      position: detected.position,
      total: detected.total,
      kind: detected.isOmnibus ? 'omnibus' : 'series',
      source: 'pattern',
      confidence: Math.round(detected.confidence * 100),
      isPrimary: true,
    };
    const { series, link, label } = await upsertSeriesLink(tx, book, workId, draft, authorName, nowIso);
    const value = `${series.name} · ${label}`;
    const next: Book = { ...book, workId, seriesId: series.id, seriesIndex: seriesIndexValue(link), updatedAt: nowIso };
    await tx.put('books', next);
    await writeFieldSource(tx, bookId, 'series', value, 'pattern', undefined, draft.confidence, nowIso);
    return { book: next, series, link, label };
  });
}
/** Campos de la ficha que se pueden editar a mano en la tabla de metadatos. */
export const MANUAL_EDITABLE_FIELDS: MetadataField[] = [
  'title',
  'subtitle',
  'authors',
  'publisher',
  'publicationDate',
  'language',
  'isbn',
  'description',
  'pageCount',
  'category',
];
export interface ManualFieldResult {
  book: Book;
  /** Fila de procedencia guardada; ausente si el campo se ha vaciado. */
  fieldSource?: FieldSource;
}
function splitAuthorNames(raw: string): string[] {
  return raw
    .split(/[;\n]+|,\s*/)
    .map((name) => name.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}
/**
 * Guarda a mano un campo de la ficha desde la tabla de metadatos. El campo
 * queda bloqueado automáticamente para que una búsqueda posterior no lo pise
 * y su procedencia pasa a «Manual». Con el valor vacío se limpia el campo y su
 * procedencia (el bloqueo, si lo había, se conserva tal cual).
 */
export async function saveManualField(bookId: ID, field: MetadataField, rawValue: string): Promise<ManualFieldResult> {
  if (!MANUAL_EDITABLE_FIELDS.includes(field)) {
    throw new MetadataApplyError('invalid', 'Ese campo no se puede editar a mano en la tabla.');
  }
  return runTransaction(['books', 'authors', 'fieldSources'], 'readwrite', async (tx) => {
    const nowIso = isoNow();
    const book = await tx.get<Book>('books', bookId);
    if (!book) throw new MetadataApplyError('book_not_found', 'El libro ya no existe en la biblioteca.');
    const value = String(rawValue ?? '').replace(/\s+/g, ' ').trim();
    const locked = new Set(book.lockedFields ?? []);
    const patch: Partial<Book> = {};
    let stored = value;
    if (field === 'title' && !value) {
      throw new MetadataApplyError('invalid', 'El título no puede quedar vacío.');
    }
    if (!value) {
      switch (field) {
        case 'title':
          break;
        case 'subtitle':
          patch.subtitle = undefined;
          break;
        case 'authors':
          patch.authorIds = [];
          break;
        case 'publisher':
          patch.publisher = undefined;
          break;
        case 'publicationDate':
          patch.publicationDate = undefined;
          patch.publishYear = undefined;
          break;
        case 'language':
          patch.language = undefined;
          break;
        case 'isbn':
          patch.isbn = undefined;
          break;
        case 'description':
          patch.description = undefined;
          break;
        case 'pageCount':
          patch.metadata = { ...(book.metadata ?? {}), pageCount: undefined };
          break;
        case 'category':
          patch.category = undefined;
          break;
        default:
          break;
      }
      const next: Book = { ...book, ...patch, updatedAt: nowIso };
      await tx.put('books', next);
      await tx.remove('fieldSources', `${bookId}:${field}`);
      return { book: next };
    }
    switch (field) {
      case 'title':
        patch.title = value;
        break;
      case 'subtitle':
        patch.subtitle = value;
        break;
      case 'authors': {
        const names = uniqueStrings(splitAuthorNames(value));
        const { ids } = await ensureAuthors(tx, names);
        patch.authorIds = ids;
        stored = names.join(', ');
        break;
      }
      case 'publisher':
        patch.publisher = value;
        break;
      case 'publicationDate': {
        const year = yearFromDate(value);
        patch.publicationDate = value;
        patch.publishYear = year;
        stored = String(year ?? value);
        break;
      }
      case 'language': {
        const language = normalizeLanguage(value);
        if (!language) throw new MetadataApplyError('invalid', 'Indica un idioma válido (por ejemplo «es» o «español»).');
        patch.language = language;
        stored = language;
        break;
      }
      case 'isbn': {
        const normalized = normalizeIsbn(value);
        if (!normalized) throw new MetadataApplyError('invalid', 'El ISBN debe tener 10 o 13 dígitos.');
        const isbn13 = toIsbn13(normalized) ?? normalized;
        patch.isbn = isbn13;
        stored = isbn13;
        break;
      }
      case 'description':
        patch.description = value;
        break;
      case 'pageCount': {
        const pages = Number.parseInt(value.replace(/[^0-9]/g, ''), 10);
        if (!Number.isFinite(pages) || pages <= 0) {
          throw new MetadataApplyError('invalid', 'Las páginas deben ser un número mayor que cero.');
        }
        patch.metadata = { ...(book.metadata ?? {}), pageCount: pages };
        stored = String(pages);
        break;
      }
      case 'category': {
        const category = matchBookCategory(value);
        if (!category) throw new MetadataApplyError('invalid', 'Elige una categoría de la lista.');
        patch.category = category;
        stored = category;
        break;
      }
      default:
        break;
    }
    locked.add(field);
    const next: Book = {
      ...book,
      ...patch,
      lockedFields: Array.from(locked),
      metadataStatus: 'matched',
      updatedAt: nowIso,
    };
    await tx.put('books', next);
    await writeFieldSource(tx, bookId, field, stored, 'manual', undefined, 100, nowIso);
    const fieldSource = await tx.get<FieldSource>('fieldSources', `${bookId}:${field}`);
    return { book: next, fieldSource };
  });
}
/** Texto legible de la fuente de un campo («Open Library», «Manual»…). */
export function fieldSourceLabel(source: MetadataFieldSource): string {
  return METADATA_SOURCE_LABELS[source] ?? source;
}
