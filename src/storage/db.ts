/**
 * Capa de almacenamiento local (IndexedDB).
 *
 * Toda la persistencia de Pliego pasa por aquí. La interfaz de la aplicación
 * nunca toca IndexedDB directamente: usa los repositorios tipados de
 * `repositories.ts`. Así se podrá sustituir o añadir un backend (FastAPI) sin
 * tocar las pantallas.
 */

export const DB_NAME = 'folio';
export const DB_VERSION = 5;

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

function upgradeDatabase(db: IDBDatabase): void {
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
    db.createObjectStore(STORES.progress, { keyPath: 'bookId' });
  }
  if (!db.objectStoreNames.contains(STORES.annotations)) {
    const annotations = db.createObjectStore(STORES.annotations, { keyPath: 'id' });
    annotations.createIndex('bookId', 'bookId');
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
      upgradeDatabase(request.result);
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
