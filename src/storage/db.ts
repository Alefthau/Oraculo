/**
 * Capa de almacenamiento local (IndexedDB).
 *
 * Toda la persistencia de Pliego pasa por aquí. La interfaz de la aplicación
 * nunca toca IndexedDB directamente: usa los repositorios tipados de
 * `repositories.ts`. Así se podrá sustituir o añadir un backend (FastAPI) sin
 * tocar las pantallas.
 */

export const DB_NAME = 'folio';
export const DB_VERSION = 8;
export const STORES = {
  books: 'books',
  files: 'files',
  authors: 'authors',
  collections: 'collections',
  tags: 'tags',
  sources: 'sources',
  progress: 'progress',
  annotations: 'annotations',
  translations: 'translations',
  /**
   * Traducciones breves (Fase 11): un registro por fragmento o párrafo
   * traducido, con hash del original e idiomas para reutilizarlas sin API.
   */
  translationSegments: 'translationSegments',
  /**
   * Bloques de los trabajos de traducción de libro completo (Fase 12): un
   * registro por bloque, con su texto original, hash, estado y traducción.
   * La cola los lee y escribe para sobrevivir a recargas y cierres.
   */
  translationBlocks: 'translationBlocks',
  /** Glosario real (Fase 11): términos original → traducción preferida. */
  glossary: 'glossary',
  settings: 'settings',
  /**
   * Bóveda de secretos (Fase 10): solo guarda texto cifrado con AES-GCM y los
   * metadatos de la clave derivada (sal, iteraciones e IV). La clave en claro
   * nunca se escribe aquí ni en localStorage.
   */
  secrets: 'secrets',
  // ---- Metadatos, series y portadas (versión 6, aditivo) ----
  /** Obras canónicas de los proveedores de metadatos. */
  works: 'works',
  /** Ediciones concretas de una obra (editorial, año, idioma, ISBN, páginas). */
  editions: 'editions',
  /** Series canonizadas por nombre normalizado + autoría principal. */
  series: 'series',
  /** Relación obra ↔ serie (clave compuesta workId + seriesId; posición real). */
  workSeries: 'workSeries',
  /** Portadas descargadas y validadas, con su miniatura (id = sha256). */
  coverFiles: 'coverFiles',
  /** Identificadores externos del libro (ISBN, obra, edición, portada). */
  externalIds: 'externalIds',
  /** Procedencia de cada campo de la ficha: campo → valor → fuente. */
  fieldSources: 'fieldSources',
  /** Trabajos de búsqueda de metadatos en lote (cola persistente). */
  metadataJobs: 'metadataJobs',
  /** Respuestas JSON brutas de los proveedores, con TTL de 30 días. */
  providerCache: 'providerCache',
  // ---- Diario personal (versión 7, aditivo) ----
  /** Entradas del diario: título, HTML saneado, texto plano y fechas. */
  diaryEntries: 'diaryEntries',
  // ---- Perfiles, citas y valoraciones (versión 8, aditivo) ----
  /** Perfiles de usuario del dispositivo (nombre, color y ciudad). */
  profiles: 'profiles',
  /** Citas guardadas: seleccionadas en el lector o escritas a mano. */
  quotes: 'quotes',
  /** Frases candidatas extraídas del texto de cada libro para la portada. */
  quoteCandidates: 'quoteCandidates',
  /** Valoraciones con estrellas (1–5), una por perfil y libro. */
  ratings: 'ratings',
} as const;

export type StoreName = (typeof STORES)[keyof typeof STORES];

export type StorageErrorCode = 'unavailable' | 'blocked' | 'failed' | 'not-found';

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StorageError';
    this.code = code;
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;

function upgradeDatabase(db: IDBDatabase, tx: IDBTransaction): void {
  if (!db.objectStoreNames.contains(STORES.books)) {
    const books = db.createObjectStore(STORES.books, { keyPath: 'id' });
    books.createIndex('addedAt', 'addedAt');
    books.createIndex('readingStatus', 'readingStatus');
    books.createIndex('favorite', 'favorite');
  }
  if (!db.objectStoreNames.contains(STORES.files)) {
    // Archivos binarios originales (EPUB…): uno por libro, referenciado por Book.fileRef.
    const files = db.createObjectStore(STORES.files, { keyPath: 'id' });
    files.createIndex('bookId', 'bookId');
  }
  if (!db.objectStoreNames.contains(STORES.authors)) {
    db.createObjectStore(STORES.authors, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(STORES.collections)) {
    db.createObjectStore(STORES.collections, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(STORES.tags)) {
    db.createObjectStore(STORES.tags, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(STORES.sources)) {
    db.createObjectStore(STORES.sources, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(STORES.progress)) {
    const progress = db.createObjectStore(STORES.progress, { keyPath: 'id' });
    progress.createIndex('profileId', 'profileId');
    progress.createIndex('bookId', 'bookId');
  } else {
    migrateProgressStore(db, tx);
  }
  if (!db.objectStoreNames.contains(STORES.annotations)) {
    const annotations = db.createObjectStore(STORES.annotations, { keyPath: 'id' });
    annotations.createIndex('bookId', 'bookId');
    annotations.createIndex('profileId', 'profileId');
  } else {
    migrateProfileField(tx, STORES.annotations);
  }
  if (!db.objectStoreNames.contains(STORES.translations)) {
    const translations = db.createObjectStore(STORES.translations, { keyPath: 'id' });
    translations.createIndex('originalBookId', 'originalBookId');
  }
  if (!db.objectStoreNames.contains(STORES.translationSegments)) {
    const segments = db.createObjectStore(STORES.translationSegments, { keyPath: 'id' });
    segments.createIndex('bookId', 'bookId');
  }
  if (!db.objectStoreNames.contains(STORES.translationBlocks)) {
    const blocks = db.createObjectStore(STORES.translationBlocks, { keyPath: 'id' });
    blocks.createIndex('jobId', 'jobId');
  }
  if (!db.objectStoreNames.contains(STORES.glossary)) {
    db.createObjectStore(STORES.glossary, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(STORES.settings)) {
    db.createObjectStore(STORES.settings, { keyPath: 'key' });
  }
  if (!db.objectStoreNames.contains(STORES.secrets)) {
    db.createObjectStore(STORES.secrets, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(STORES.works)) {
    const works = db.createObjectStore(STORES.works, { keyPath: 'id' });
    works.createIndex('providerKey', 'providerKey');
  }
  if (!db.objectStoreNames.contains(STORES.editions)) {
    const editions = db.createObjectStore(STORES.editions, { keyPath: 'id' });
    editions.createIndex('workId', 'workId');
    editions.createIndex('isbn', 'isbn');
  }
  if (!db.objectStoreNames.contains(STORES.series)) {
    const series = db.createObjectStore(STORES.series, { keyPath: 'id' });
    series.createIndex('normalizedName', 'normalizedName');
  }
  if (!db.objectStoreNames.contains(STORES.workSeries)) {
    const workSeries = db.createObjectStore(STORES.workSeries, { keyPath: ['workId', 'seriesId'] });
    workSeries.createIndex('workId', 'workId');
    workSeries.createIndex('seriesId', 'seriesId');
  }
  if (!db.objectStoreNames.contains(STORES.coverFiles)) {
    db.createObjectStore(STORES.coverFiles, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(STORES.externalIds)) {
    const externalIds = db.createObjectStore(STORES.externalIds, { keyPath: 'id' });
    externalIds.createIndex('bookId', 'bookId');
    externalIds.createIndex('value', 'value');
  }
  if (!db.objectStoreNames.contains(STORES.fieldSources)) {
    const fieldSources = db.createObjectStore(STORES.fieldSources, { keyPath: 'id' });
    fieldSources.createIndex('bookId', 'bookId');
  }
  if (!db.objectStoreNames.contains(STORES.metadataJobs)) {
    const metadataJobs = db.createObjectStore(STORES.metadataJobs, { keyPath: 'id' });
    metadataJobs.createIndex('bookId', 'bookId');
    metadataJobs.createIndex('status', 'status');
  }
  if (!db.objectStoreNames.contains(STORES.providerCache)) {
    const providerCache = db.createObjectStore(STORES.providerCache, { keyPath: 'id' });
    providerCache.createIndex('expiresAt', 'expiresAt');
  }
  // Versión 7 (aditivo): entradas del diario, sin tocar ningún almacén anterior.
  if (!db.objectStoreNames.contains(STORES.diaryEntries)) {
    const diary = db.createObjectStore(STORES.diaryEntries, { keyPath: 'id' });
    diary.createIndex('updatedAt', 'updatedAt');
    diary.createIndex('createdAt', 'createdAt');
    diary.createIndex('profileId', 'profileId');
  } else {
    migrateProfileField(tx, STORES.diaryEntries);
  }
  // Versión 8 (aditivo): perfiles, citas, frases candidatas y valoraciones.
  if (!db.objectStoreNames.contains(STORES.profiles)) {
    db.createObjectStore(STORES.profiles, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(STORES.quotes)) {
    const quotes = db.createObjectStore(STORES.quotes, { keyPath: 'id' });
    quotes.createIndex('profileId', 'profileId');
    quotes.createIndex('bookId', 'bookId');
  }
  if (!db.objectStoreNames.contains(STORES.quoteCandidates)) {
    db.createObjectStore(STORES.quoteCandidates, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(STORES.ratings)) {
    const ratings = db.createObjectStore(STORES.ratings, { keyPath: 'id' });
    ratings.createIndex('profileId', 'profileId');
    ratings.createIndex('bookId', 'bookId');
  }
}

/** Perfil al que se asignan los datos que ya existían antes de los perfiles. */
const LEGACY_PROFILE_ID = 'default';

/**
 * Versión 8: el progreso pasa de una clave por libro a una clave por perfil y
 * libro (`${profileId}:${bookId}`). Los registros anteriores se asignan al
 * perfil por defecto sin perder nada.
 */
function migrateProgressStore(db: IDBDatabase, tx: IDBTransaction): void {
  const store = tx.objectStore(STORES.progress);
  if (store.keyPath === 'id') {
    if (!store.indexNames.contains('profileId')) store.createIndex('profileId', 'profileId');
    if (!store.indexNames.contains('bookId')) store.createIndex('bookId', 'bookId');
    return;
  }
  const legacy: Array<Record<string, unknown>> = [];
  const cursorRequest = store.openCursor();
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (cursor) {
      legacy.push(cursor.value as Record<string, unknown>);
      cursor.continue();
      return;
    }
    db.deleteObjectStore(STORES.progress);
    const next = db.createObjectStore(STORES.progress, { keyPath: 'id' });
    next.createIndex('profileId', 'profileId');
    next.createIndex('bookId', 'bookId');
    for (const row of legacy) {
      const profileId = typeof row.profileId === 'string' && row.profileId ? row.profileId : LEGACY_PROFILE_ID;
      const bookId = String(row.bookId ?? '');
      next.put({ ...row, profileId, bookId, id: `${profileId}:${bookId}` });
    }
  };
}

/**
 * Versión 8: añade el campo `profileId` (con su índice) a los almacenes que
 * guardan datos personales. Lo que ya existía queda en el perfil por defecto.
 */
function migrateProfileField(tx: IDBTransaction, storeName: StoreName): void {
  const store = tx.objectStore(storeName);
  if (!store.indexNames.contains('profileId')) store.createIndex('profileId', 'profileId');
  const cursorRequest = store.openCursor();
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    const value = cursor.value as Record<string, unknown>;
    if (typeof value.profileId !== 'string' || !value.profileId) {
      cursor.update({ ...value, profileId: LEGACY_PROFILE_ID });
    }
    cursor.continue();
  };
}

/** Abre (o crea) la base de datos. Reutiliza la conexión durante toda la sesión. */
export function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(
      new StorageError('unavailable', 'Este navegador no ofrece IndexedDB, necesario para guardar tu biblioteca.'),
    );
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(new StorageError('unavailable', 'No se pudo abrir el almacenamiento local.', { cause: error }));
      return;
    }

    request.onupgradeneeded = () => {
      upgradeDatabase(request.result, request.transaction as IDBTransaction);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      reject(
        new StorageError('failed', 'No se pudo abrir el almacenamiento local.', { cause: request.error ?? undefined }),
      );
    };
    request.onblocked = () => {
      reject(
        new StorageError('blocked', 'Otra pestaña de Pliego está usando una versión anterior de los datos. Ciérrala y vuelve a intentarlo.'),
      );
    };
  }).catch((error: unknown) => {
    dbPromise = null;
    throw error;
  });

  return dbPromise;
}

/** Cierra la conexión (útil en pruebas y al borrar todos los datos). */
export async function closeDatabase(): Promise<void> {
  if (!dbPromise) return;
  try {
    const db = await dbPromise;
    db.close();
  } catch {
    // Si la apertura falló no hay nada que cerrar.
  }
  dbPromise = null;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Error de IndexedDB'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Error de IndexedDB'));
    tx.onabort = () => reject(tx.error ?? new Error('Transacción cancelada'));
  });
}

async function withStore<T>(
  storeName: StoreName,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore, tx: IDBTransaction) => Promise<T> | T,
): Promise<T> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, mode);
  const store = tx.objectStore(storeName);
  const result = await action(store, tx);
  if (mode === 'readwrite') await transactionDone(tx);
  return result;
}

/** Acceso a varios almacenes dentro de una única transacción atómica. */
export interface TransactionContext {
  get<T>(storeName: StoreName, key: IDBValidKey): Promise<T | undefined>;
  getAll<T>(storeName: StoreName): Promise<T[]>;
  getAllByIndex<T>(storeName: StoreName, indexName: string, key: IDBValidKey): Promise<T[]>;
  put<T>(storeName: StoreName, value: T): Promise<void>;
  remove(storeName: StoreName, key: IDBValidKey): Promise<void>;
}

/**
 * Ejecuta una acción dentro de una sola transacción de IndexedDB sobre varios
 * almacenes: o se guarda todo, o no se guarda nada (rollback automático si la
 * acción lanza o si falla cualquier petición).
 *
 * La acción debe esperar solo peticiones de esta misma transacción (`tx.*`):
 * cualquier espera ajena (red, temporizadores) cerraría la transacción antes
 * de tiempo. Por eso los datos externos (portada, candidato) se preparan antes.
 */
export async function runTransaction<T>(
  storeNames: StoreName[],
  mode: IDBTransactionMode,
  action: (tx: TransactionContext) => Promise<T>,
): Promise<T> {
  const db = await openDatabase();
  const tx = db.transaction(storeNames, mode);
  const done = transactionDone(tx);
  // Evita un rechazo sin capturar si la acción falla antes de esperar `done`.
  done.catch(() => undefined);
  const context: TransactionContext = {
    get: <R>(storeName: StoreName, key: IDBValidKey) =>
      requestToPromise<R | undefined>(tx.objectStore(storeName).get(key) as IDBRequest<R | undefined>),
    getAll: <R>(storeName: StoreName) =>
      requestToPromise<R[]>(tx.objectStore(storeName).getAll() as IDBRequest<R[]>),
    getAllByIndex: <R>(storeName: StoreName, indexName: string, key: IDBValidKey) =>
      requestToPromise<R[]>(tx.objectStore(storeName).index(indexName).getAll(key) as IDBRequest<R[]>),
    put: async <R>(storeName: StoreName, value: R): Promise<void> => {
      await requestToPromise(tx.objectStore(storeName).put(value as unknown as object));
    },
    remove: (storeName: StoreName, key: IDBValidKey) => requestToPromise(tx.objectStore(storeName).delete(key)),
  };
  try {
    const result = await action(context);
    await done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // La transacción ya estaba cerrada.
    }
    throw error;
  }
}

export async function getAll<T>(storeName: StoreName): Promise<T[]> {
  return withStore(storeName, 'readonly', (store) => requestToPromise<T[]>(store.getAll() as IDBRequest<T[]>));
}

export async function getOne<T>(storeName: StoreName, key: IDBValidKey): Promise<T | undefined> {
  return withStore(storeName, 'readonly', (store) =>
    requestToPromise<T | undefined>(store.get(key) as IDBRequest<T | undefined>),
  );
}

/** Todos los registros cuyo índice coincide con `key` (p. ej. por `bookId`). */
export async function getAllByIndex<T>(storeName: StoreName, indexName: string, key: IDBValidKey): Promise<T[]> {
  return withStore(storeName, 'readonly', (store) => {
    const index = store.index(indexName);
    return requestToPromise<T[]>(index.getAll(key) as IDBRequest<T[]>);
  });
}
export async function putOne<T>(storeName: StoreName, value: T): Promise<void> {
  await withStore(storeName, 'readwrite', (store) => requestToPromise(store.put(value as unknown as object)));
}

export async function putMany<T>(storeName: StoreName, values: T[]): Promise<void> {
  if (values.length === 0) return;
  await withStore(storeName, 'readwrite', (store) => {
    for (const value of values) store.put(value as unknown as object);
  });
}

export async function removeOne(storeName: StoreName, key: IDBValidKey): Promise<void> {
  await withStore(storeName, 'readwrite', (store) => requestToPromise(store.delete(key)));
}

export async function clearStore(storeName: StoreName): Promise<void> {
  await withStore(storeName, 'readwrite', (store) => requestToPromise(store.clear()));
}

/** Vacía todas las tablas de datos (conserva la estructura de la base). */
export async function clearAllData(): Promise<void> {
  const db = await openDatabase();
  const names = Object.values(STORES);
  const tx = db.transaction(names, 'readwrite');
  for (const name of names) tx.objectStore(name).clear();
  await transactionDone(tx);
}

/** Borra la base de datos completa (se recreará al siguiente uso). */
export async function deleteDatabase(): Promise<void> {
  await closeDatabase();
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('No se pudo borrar la base de datos'));
    request.onblocked = () => resolve();
  });
}
