import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadBlob, downloadText } from './download';

afterEach(() => {
  delete window.PliegoAndroid;
  vi.restoreAllMocks();
});

describe('descargas', () => {
  it('en el navegador descarga con un enlace temporal', () => {
    const createObjectURL = vi.fn(() => 'blob:pliego');
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    try {
      downloadText('notas.md', '# Notas', 'text/markdown;charset=utf-8');
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(click).toHaveBeenCalledTimes(1);
      const anchor = click.mock.instances[0] as unknown as HTMLAnchorElement;
      expect(anchor.download).toBe('notas.md');
      expect(anchor.href).toBe('blob:pliego');
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it('en la app Android guarda con el puente nativo y no usa enlaces', async () => {
    const saveFile = vi.fn(() => 'Descargas/Pliego/glosario.json');
    window.PliegoAndroid = { saveFile };
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    downloadText('glosario.json', 'hola mundo', 'application/json;charset=utf-8');

    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(saveFile).toHaveBeenCalledWith('glosario.json', 'application/json;charset=utf-8', 'aG9sYSBtdW5kbw==');
    expect(click).not.toHaveBeenCalled();
  });

  it('downloadBlob mantiene el tipo MIME del archivo', async () => {
    const saveFile = vi.fn(() => 'ok');
    window.PliegoAndroid = { saveFile };

    downloadBlob('datos.csv', new Blob(['a,b'], { type: 'text/csv' }));

    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(saveFile).toHaveBeenCalledWith('datos.csv', 'text/csv', 'YSxi');
  });
});
