/**
 * Configuración común de las pruebas unitarias (Vitest + jsdom).
 * - `jest-dom` añade aserciones legibles sobre el DOM.
 * - `fake-indexeddb` implementa IndexedDB en memoria para probar el almacenamiento.
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
