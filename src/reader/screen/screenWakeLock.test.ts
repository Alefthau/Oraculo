import { afterEach, describe, expect, it, vi } from 'vitest';
import { acquireScreenWakeLock, isScreenWakeLockSupported } from './screenWakeLock';

interface FakeSentinel {
  release: ReturnType<typeof vi.fn>;
}

function stubBrowserWakeLock(request: (type: string) => Promise<FakeSentinel>): void {
  Object.defineProperty(navigator, 'wakeLock', {
    value: { request: vi.fn(request) },
    configurable: true,
  });
}

afterEach(() => {
  delete window.PliegoAndroid;
  delete window.PliegoDesktop;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (navigator as any).wakeLock;
  vi.restoreAllMocks();
});

describe('detección de soporte', () => {
  it('sin puentes ni Screen Wake Lock no está disponible', () => {
    expect(isScreenWakeLockSupported()).toBe(false);
    return expect(acquireScreenWakeLock()).resolves.toBeNull();
  });

  it('detecta la Screen Wake Lock API del navegador', () => {
    stubBrowserWakeLock(async () => ({ release: vi.fn(async () => undefined) }));
    expect(isScreenWakeLockSupported()).toBe(true);
  });

  it('detecta el puente Android y el de escritorio', () => {
    window.PliegoAndroid = { setKeepScreenOn: vi.fn() };
    expect(isScreenWakeLockSupported()).toBe(true);
    delete window.PliegoAndroid;
    window.PliegoDesktop = { setKeepScreenOn: vi.fn() };
    expect(isScreenWakeLockSupported()).toBe(true);
  });

  it('un puente antiguo sin setKeepScreenOn no cuenta como soporte', () => {
    window.PliegoAndroid = { version: () => '0.15.0' };
    expect(isScreenWakeLockSupported()).toBe(false);
  });
});

describe('adquisición y liberación', () => {
  it('en Android usa el puente nativo y lo libera una sola vez', async () => {
    const setKeepScreenOn = vi.fn();
    window.PliegoAndroid = { setKeepScreenOn };
    const handle = await acquireScreenWakeLock();
    expect(handle).not.toBeNull();
    expect(setKeepScreenOn).toHaveBeenCalledWith(true);
    handle?.release();
    handle?.release();
    expect(setKeepScreenOn).toHaveBeenCalledTimes(2);
    expect(setKeepScreenOn).toHaveBeenLastCalledWith(false);
  });

  it('en la app de Windows usa el puente de escritorio', async () => {
    const setKeepScreenOn = vi.fn();
    window.PliegoDesktop = { platform: 'win32', setKeepScreenOn };
    const handle = await acquireScreenWakeLock();
    expect(setKeepScreenOn).toHaveBeenCalledWith(true);
    handle?.release();
    expect(setKeepScreenOn).toHaveBeenLastCalledWith(false);
  });

  it('el puente Android tiene prioridad sobre el de escritorio y sobre la API web', async () => {
    const android = vi.fn();
    const desktop = vi.fn();
    const request = vi.fn(async () => ({ release: vi.fn(async () => undefined) }));
    window.PliegoAndroid = { setKeepScreenOn: android };
    window.PliegoDesktop = { setKeepScreenOn: desktop };
    stubBrowserWakeLock(request);
    const handle = await acquireScreenWakeLock();
    expect(android).toHaveBeenCalledWith(true);
    expect(desktop).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    handle?.release();
    expect(android).toHaveBeenCalledWith(false);
  });

  it('si el puente falla al activarse, el permiso se puede liberar igualmente', async () => {
    window.PliegoAndroid = {
      setKeepScreenOn: vi.fn(() => {
        throw new Error('ventana cerrada');
      }),
    };
    const handle = await acquireScreenWakeLock();
    expect(handle).not.toBeNull();
    expect(() => handle?.release()).not.toThrow();
  });

  it('en el navegador pide un Screen Wake Lock y lo suelta al terminar', async () => {
    const release = vi.fn(async () => undefined);
    const request = vi.fn(async () => ({ release }));
    stubBrowserWakeLock(request);
    const handle = await acquireScreenWakeLock();
    expect(request).toHaveBeenCalledWith('screen');
    expect(handle).not.toBeNull();
    handle?.release();
    handle?.release();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('si el navegador deniega el permiso devuelve null sin lanzar', async () => {
    stubBrowserWakeLock(async () => {
      throw new Error('NotAllowedError');
    });
    await expect(acquireScreenWakeLock()).resolves.toBeNull();
  });

  it('tolera que el navegador lance al liberar', async () => {
    const release = vi.fn(async () => {
      throw new Error('ya liberado');
    });
    stubBrowserWakeLock(async () => ({ release }));
    const handle = await acquireScreenWakeLock();
    expect(() => handle?.release()).not.toThrow();
  });
});
