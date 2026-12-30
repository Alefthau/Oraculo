import { describe, expect, it } from 'vitest';
import { isCbrFile, isCbzFile, isComicFile } from './comicImporter';

describe('detección de cómics CBZ y CBR', () => {
  it('reconoce por extensión aunque el navegador dé un MIME equivocado', () => {
    // Chromium etiqueta los .cbz como «application/x-cbr»; la extensión manda.
    const cbz = { name: 'El faro de hierro.cbz', type: 'application/x-cbr' };
    expect(isCbzFile(cbz)).toBe(true);
    expect(isCbrFile(cbz)).toBe(false);
    expect(isComicFile(cbz)).toBe(true);
  });

  it('reconoce el CBR por extensión y también por MIME cuando no hay extensión', () => {
    expect(isCbrFile({ name: 'comic.cbr', type: '' })).toBe(true);
    expect(isCbzFile({ name: 'comic.cbr', type: '' })).toBe(false);
    expect(isCbrFile({ name: 'sin-extension', type: 'application/x-cbr' })).toBe(true);
    expect(isCbzFile({ name: 'sin-extension', type: 'application/vnd.comicbook+zip' })).toBe(true);
  });

  it('no confunde un EPUB o un PDF con un cómic', () => {
    expect(isComicFile({ name: 'libro.epub', type: 'application/epub+zip' })).toBe(false);
    expect(isComicFile({ name: 'manual.pdf', type: 'application/pdf' })).toBe(false);
  });
});
