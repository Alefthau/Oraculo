import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadBlob, downloadText } from './download';

afterEach(() => {
  delete window.PliegoAndroid;
  delete window.PliegoDesktop;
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

  it('en la app de escritorio guarda con PliegoDesktop.saveFile y no usa enlaces', async () => {
    const saveFile = vi.fn(async () => 'C:\\Users\\Alba\\Descargas\\glosario.json');
    const androidSave = vi.fn(() => 'Descargas/Pliego/glosario.json');
    window.PliegoDesktop = { platform: 'win32', saveFile };
    window.PliegoAndroid = { saveFile: androidSave };
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    downloadText('glosario.json', 'hola mundo', 'application/json;charset=utf-8');

    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(saveFile).toHaveBeenCalledWith('glosario.json', 'application/json;charset=utf-8', 'aG9sYSBtdW5kbw==');
    expect(androidSave).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });

  it('en escritorio mantiene el tipo MIME y usa octet-stream si el blob no tiene tipo', async () => {
    const saveFile = vi.fn(async () => '');
    window.PliegoDesktop = { platform: 'win32', saveFile };

    downloadBlob('datos.bin', new Blob([new Uint8Array([1, 2, 3])]));

    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(saveFile).toHaveBeenCalledWith('datos.bin', 'application/octet-stream', 'AQID');
  });
});
