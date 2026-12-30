import { afterEach, describe, expect, it, vi } from 'vitest';
import { desktopBridge, isAndroidApp, isDesktopApp, isStandalone, supportsServiceWorker } from './env';

afterEach(() => {
  delete window.PliegoAndroid;
  delete window.PliegoDesktop;
  vi.restoreAllMocks();
});

describe('entorno de escritorio', () => {
  it('detecta el puente PliegoDesktop y lo devuelve', () => {
    const bridge = { platform: 'win32', saveFile: vi.fn(async () => 'C:\\libro.epub') };
    window.PliegoDesktop = bridge;
    expect(isDesktopApp()).toBe(true);
    expect(desktopBridge()).toBe(bridge);
    expect(isAndroidApp()).toBe(false);
  });

  it('en un navegador normal no hay puente de escritorio', () => {
    expect(isDesktopApp()).toBe(false);
    expect(desktopBridge()).toBeNull();
  });

  it('la app de escritorio cuenta como instalada (standalone)', () => {
    window.PliegoDesktop = { platform: 'win32' };
    expect(isStandalone()).toBe(true);
  });

  it('no registra service worker en escritorio ni en Android', () => {
    Object.defineProperty(navigator, 'serviceWorker', { value: {}, configurable: true });
    expect(supportsServiceWorker()).toBe(true);
    window.PliegoDesktop = { platform: 'win32' };
    expect(supportsServiceWorker()).toBe(false);
    delete window.PliegoDesktop;
    window.PliegoAndroid = { version: () => '0.10.0' };
    expect(supportsServiceWorker()).toBe(false);
  });
});
