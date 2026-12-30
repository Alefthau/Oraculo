import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** La PWA se actualiza sola: sin aviso «Nueva versión» ni botón «Actualizar». */
function source(relative: string): string {
  return readFileSync(resolve(process.cwd(), relative), 'utf8');
}

const viteConfig = source('vite.config.ts');
const register = source('src/pwa/registerServiceWorker.ts');
const updater = source('src/pwa/PwaUpdater.tsx');

describe('actualización automática de la PWA', () => {
  it('vite-plugin-pwa registra el service worker en modo autoUpdate', () => {
    expect(viteConfig).toContain("registerType: 'autoUpdate'");
    expect(viteConfig).toContain('injectRegister: null');
  });

  it('el service worker nuevo toma el control sin esperar', () => {
    expect(viteConfig).toContain('skipWaiting: true');
    expect(viteConfig).toContain('clientsClaim: true');
    expect(viteConfig).toContain('cleanupOutdatedCaches: true');
  });

  it('mantiene el aviso de funcionar sin conexión y el registro inmediato', () => {
    expect(register).toContain('immediate: true');
    expect(register).toContain('onOfflineReady()');
    expect(register).toContain('listo para funcionar sin conexión');
    expect(register).toContain('onRegisterError');
  });

  it('ya no ofrece el aviso con botón «Actualizar»', () => {
    for (const text of [register, updater]) {
      expect(text).not.toContain('onNeedRefresh');
      expect(text).not.toContain('updateSW');
      expect(text).not.toContain('Nueva versión');
      expect(text).not.toContain("'Actualizar'");
    }
  });
});
