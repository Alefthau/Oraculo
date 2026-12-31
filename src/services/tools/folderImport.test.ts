import { describe, expect, it } from 'vitest';
import type { ImportResult } from '@/services/import/localImporter';
import {
  fileExtensionOf,
  folderRelativePath,
  importFolderFiles,
  summarizeFolderImport,
  walkFolderFiles,
} from './folderImport';

function folderFile(path: string, content = 'x', type = ''): File {
  const name = path.split('/').pop() ?? path;
  const file = new File([content], name, { type });
  Object.defineProperty(file, 'webkitRelativePath', { value: path, configurable: true });
  return file;
}

describe('Carpetas · recorrido recursivo', () => {
  it('recorre subcarpetas, separa formatos admitidos y no admitidos e ignora ocultos y basura', () => {
    const files = [
      folderFile('Mi carpeta/raiz.epub'),
      folderFile('Mi carpeta/sub/capitulo.pdf'),
      folderFile('Mi carpeta/sub/mas/hondo.txt'),
      folderFile('Mi carpeta/nota.mobi'),
      folderFile('Mi carpeta/imagen.jpg'),
      folderFile('Mi carpeta/.oculto/secreto.epub'),
      folderFile('Mi carpeta/__MACOSX/._raiz.epub'),
      folderFile('Mi carpeta/sub/Thumbs.db'),
      folderFile('Mi carpeta/sub/.DS_Store'),
    ];
    const walk = walkFolderFiles(files);
    expect(walk.folderName).toBe('Mi carpeta');
    expect(walk.total).toBe(5);
    expect(walk.ignored).toBe(4);
    expect(walk.folders).toBe(3);
    expect(walk.supported.map((entry) => entry.path)).toEqual([
      'Mi carpeta/raiz.epub',
      'Mi carpeta/sub/capitulo.pdf',
      'Mi carpeta/sub/mas/hondo.txt',
    ]);
    expect(walk.unsupported.map((entry) => entry.path)).toEqual(['Mi carpeta/imagen.jpg', 'Mi carpeta/nota.mobi']);
    expect(walk.unsupported.map((entry) => entry.extension)).toEqual(['.jpg', '.mobi']);
  });

  it('admite todos los formatos del importador y rechaza MOBI, AZW3 y otros', () => {
    const supported = ['epub', 'pdf', 'txt', 'md', 'markdown', 'fb2', 'cbz', 'cbr', 'docx', 'rtf'];
    const files = [
      ...supported.map((ext) => folderFile(`Carpeta/libro.${ext}`)),
      folderFile('Carpeta/libro.EPUB'),
      folderFile('Carpeta/libro.mobi'),
      folderFile('Carpeta/libro.azw3'),
      folderFile('Carpeta/portada.png'),
      folderFile('Carpeta/notas.zip'),
      folderFile('Carpeta/sin-extension'),
    ];
    const walk = walkFolderFiles(files);
    expect(walk.supported).toHaveLength(supported.length + 1);
    expect(walk.unsupported.map((entry) => entry.name).sort()).toEqual([
      'libro.azw3',
      'libro.mobi',
      'notas.zip',
      'portada.png',
      'sin-extension',
    ]);
    expect(walk.unsupported.find((entry) => entry.name === 'sin-extension')!.extension).toBe('(sin extensión)');
  });

  it('ordena las rutas de forma natural y calcula la extensión', () => {
    const files = [
      folderFile('C/10-capitulo.epub'),
      folderFile('C/2-capitulo.epub'),
      folderFile('C/1-capitulo.epub'),
      folderFile('C/Sub/otro.pdf'),
    ];
    expect(walkFolderFiles(files).supported.map((entry) => entry.path)).toEqual([
      'C/1-capitulo.epub',
      'C/2-capitulo.epub',
      'C/10-capitulo.epub',
      'C/Sub/otro.pdf',
    ]);
    expect(fileExtensionOf('Libro.EPUB')).toBe('.epub');
    expect(fileExtensionOf('sin-extension')).toBe('');
    expect(folderRelativePath(folderFile('A/B/c.epub'))).toBe('A/B/c.epub');
  });
});

describe('Carpetas · importación y resumen', () => {
  it('importa con el flujo real y resume añadidos, duplicados, no admitidos y errores', async () => {
    const files = [
      folderFile('Biblioteca/bueno.epub'),
      folderFile('Biblioteca/sub/duplicado.pdf'),
      folderFile('Biblioteca/sub/roto.epub'),
      folderFile('Biblioteca/ajeno.mobi'),
      folderFile('Biblioteca/sub/portada.jpg'),
      folderFile('Biblioteca/.oculto.epub'),
    ];
    const progress: Array<{ phase: string; index: number; total: number }> = [];
    const counters: Array<{ phase: string; folders?: number; books?: number }> = [];
    const imported: string[] = [];
    const importFile = async (file: File): Promise<ImportResult> => {
      imported.push(file.name);
      if (file.name === 'bueno.epub') return { fileName: file.name, status: 'imported', message: 'Importado.' };
      if (file.name === 'duplicado.pdf') return { fileName: file.name, status: 'duplicate', code: 'duplicate', message: 'Ya está en tu biblioteca.' };
      return { fileName: file.name, status: 'error', code: 'corrupt', message: 'El archivo está dañado.' };
    };
    const summary = await importFolderFiles(files, {
      importFile,
      existingBooks: [],
      existingAuthors: [],
      onProgress: (p) => {
        progress.push({ phase: p.phase, index: p.index, total: p.total });
        counters.push({ phase: p.phase, folders: p.folders, books: p.books });
      },
    });
    expect(imported).toEqual(['bueno.epub', 'duplicado.pdf', 'roto.epub']);
    expect(summary.folderName).toBe('Biblioteca');
    expect(summary.total).toBe(5);
    expect(summary.folders).toBe(2);
    expect(summary.supported).toBe(3);
    expect(counters[0]).toEqual({ phase: 'walking', folders: 2, books: 3 });
    expect(counters.at(-1)).toEqual({ phase: 'importing', folders: 2, books: 3 });
    expect(summary.imported).toBe(1);
    expect(summary.duplicates).toBe(1);
    expect(summary.unsupported).toBe(2);
    expect(summary.errors).toBe(1);
    expect(summary.ignored).toBe(1);
    expect(summary.importedPaths).toEqual(['Biblioteca/bueno.epub']);
    expect(summary.duplicateDetails).toEqual([
      { path: 'Biblioteca/sub/duplicado.pdf', message: 'Ya está en tu biblioteca.' },
    ]);
    expect(summary.unsupportedDetails.map((item) => item.path)).toEqual(['Biblioteca/ajeno.mobi', 'Biblioteca/sub/portada.jpg']);
    expect(summary.unsupportedDetails[0].message).toMatch(/Formato no admitido \(\.mobi\)/);
    expect(summary.errorDetails).toEqual([{ path: 'Biblioteca/sub/roto.epub', message: 'El archivo está dañado.' }]);
    expect(progress[0].phase).toBe('walking');
    expect(progress.at(-1)).toMatchObject({ phase: 'importing', index: 3, total: 3 });
    expect(summarizeFolderImport(summary)).toBe('1 añadido · 1 duplicado · 2 no admitidos · 1 con error');
  });

  it('cuenta como no admitido lo que el importador rechaza con código unsupported', async () => {
    const summary = await importFolderFiles([folderFile('C/raro.epub')], {
      existingBooks: [],
      existingAuthors: [],
      importFile: async (file) => ({ fileName: file.name, status: 'error', code: 'unsupported', message: 'No admitido.' }),
    });
    expect(summary.unsupported).toBe(1);
    expect(summary.errors).toBe(0);
    expect(summary.unsupportedDetails[0]).toEqual({ path: 'C/raro.epub', message: 'No admitido.' });
  });

  it('convierte una excepción del importador en error con detalle, sin detener el resto', async () => {
    let calls = 0;
    const summary = await importFolderFiles([folderFile('C/a.epub'), folderFile('C/b.epub')], {
      existingBooks: [],
      existingAuthors: [],
      importFile: async (file) => {
        calls += 1;
        if (calls === 1) throw new Error('Fallo inesperado');
        return { fileName: file.name, status: 'imported', message: 'Importado.' };
      },
    });
    expect(summary.imported).toBe(1);
    expect(summary.errors).toBe(1);
    expect(summary.errorDetails[0]).toEqual({ path: 'C/a.epub', message: 'Fallo inesperado' });
  });

  it('usa los recuentos del selector de Android y suma los archivos omitidos como no admitidos', async () => {
    const seen: Array<{ phase: string; reviewed?: number; folders?: number; books?: number }> = [];
    const summary = await importFolderFiles([folderFile('Mi biblioteca/sub/a.epub'), folderFile('Mi biblioteca/b.pdf')], {
      existingBooks: [],
      existingAuthors: [],
      context: {
        folderName: 'Mi biblioteca',
        totalEntries: 1200,
        folderCount: 14,
        skipped: [{ path: 'sub/foto.jpg', name: 'foto.jpg' }],
      },
      importFile: async (file) => ({ fileName: file.name, status: 'imported', message: 'Importado.' }),
      onProgress: (progress) => seen.push({ phase: progress.phase, reviewed: progress.reviewed, folders: progress.folders, books: progress.books }),
    });
    expect(summary.total).toBe(1200);
    expect(summary.folders).toBe(14);
    expect(summary.supported).toBe(2);
    expect(summary.imported).toBe(2);
    expect(summary.unsupported).toBe(1);
    expect(summary.unsupportedDetails).toEqual([
      { path: 'Mi biblioteca/sub/foto.jpg', message: 'Formato no admitido (.jpg).' },
    ]);
    expect(seen[0]).toEqual({ phase: 'walking', reviewed: 1200, folders: 14, books: 2 });
    expect(seen.at(-1)).toEqual({ phase: 'importing', reviewed: 1200, folders: 14, books: 2 });
  });
});
