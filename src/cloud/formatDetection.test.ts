import { describe, expect, it } from 'vitest';
import {
  CLOUD_SUPPORTED_FORMATS,
  detectBookFormat,
  fileExtension,
  formatFromMime,
  formatFromName,
  isGoogleNativeMime,
  isSupportedCloudBook,
} from './formatDetection';

describe('detección de formatos en la nube', () => {
  it('reconoce los formatos que Pliego importa por la extensión, sin distinguir mayúsculas', () => {
    expect(formatFromName('Cuaderno de faros.EPUB')).toBe('epub');
    expect(formatFromName('manual.pdf')).toBe('pdf');
    expect(formatFromName('notas.txt')).toBe('txt');
    expect(formatFromName('diario.md')).toBe('markdown');
    expect(formatFromName('diario.markdown')).toBe('markdown');
    expect(formatFromName('novela.fb2')).toBe('fb2');
    expect(formatFromName('comic.cbz')).toBe('cbz');
    expect(formatFromName('comic.cbr')).toBe('cbr');
    expect(formatFromName('tesis.docx')).toBe('docx');
    expect(formatFromName('carta.rtf')).toBe('rtf');
    expect(CLOUD_SUPPORTED_FORMATS).toEqual(expect.arrayContaining(['epub', 'pdf', 'txt', 'markdown', 'fb2', 'cbz', 'cbr', 'docx', 'rtf']));
  });

  it('rechaza formatos que no se admiten (MOBI, AZW3, ZIP, imágenes) y nombres sin extensión', () => {
    expect(formatFromName('libro.mobi')).toBeUndefined();
    expect(formatFromName('libro.azw3')).toBeUndefined();
    expect(formatFromName('portada.jpg')).toBeUndefined();
    expect(formatFromName('sin-extension')).toBeUndefined();
    expect(formatFromName('.epub')).toBeUndefined();
    expect(formatFromName('')).toBeUndefined();
    expect(fileExtension('carpeta/libro.tar.gz')).toBe('gz');
  });

  it('reconoce el formato por MIME cuando el nombre no trae extensión', () => {
    expect(formatFromMime('application/epub+zip')).toBe('epub');
    expect(formatFromMime('application/pdf; charset=binary')).toBe('pdf');
    expect(formatFromMime('text/plain')).toBe('txt');
    expect(formatFromMime('text/markdown')).toBe('markdown');
    expect(formatFromMime('application/vnd.comicbook+zip')).toBe('cbz');
    expect(formatFromMime('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('docx');
    expect(formatFromMime('image/jpeg')).toBeUndefined();
    expect(formatFromMime(undefined)).toBeUndefined();
    // Manda la extensión: un EPUB subido como octet-stream sigue siendo EPUB.
    expect(detectBookFormat({ name: 'libro.epub', mimeType: 'application/octet-stream' })).toBe('epub');
    expect(detectBookFormat({ name: 'libro', mimeType: 'application/pdf' })).toBe('pdf');
  });

  it('identifica los documentos nativos de Google, que no se descargan como libro', () => {
    expect(isGoogleNativeMime('application/vnd.google-apps.document')).toBe(true);
    expect(isGoogleNativeMime('application/vnd.google-apps.spreadsheet')).toBe(true);
    // La carpeta de Drive no es un documento nativo: se reconoce por su MIME aparte.
    expect(isGoogleNativeMime('application/vnd.google-apps.folder')).toBe(false);
    expect(isGoogleNativeMime('application/pdf')).toBe(false);
    expect(isGoogleNativeMime(undefined)).toBe(false);
    // Un documento nativo nunca se considera libro aunque su nombre acabe en .pdf.
    expect(isSupportedCloudBook({ name: 'notas.pdf', mimeType: 'application/vnd.google-apps.document' })).toBe(false);
  });

  it('decide si un archivo de la nube se puede importar como libro', () => {
    expect(isSupportedCloudBook({ name: 'Cuaderno de faros.epub', mimeType: 'application/epub+zip' })).toBe(true);
    expect(isSupportedCloudBook({ name: 'manual.pdf', mimeType: 'application/pdf' })).toBe(true);
    expect(isSupportedCloudBook({ name: 'foto.png', mimeType: 'image/png' })).toBe(false);
    expect(isSupportedCloudBook({ name: 'carpeta', mimeType: 'application/vnd.google-apps.folder' })).toBe(false);
  });
});
