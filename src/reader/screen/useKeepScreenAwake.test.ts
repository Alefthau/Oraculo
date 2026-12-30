import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKeepScreenAwake } from './useKeepScreenAwake';

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

function stubWakeLock() {
  const releases: Array<ReturnType<typeof vi.fn>> = [];
  const request = vi.fn(async () => {
    const release = vi.fn(async () => undefined);
    releases.push(release);
    return { release };
  });
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
  return { request, releases };
}

afterEach(() => {
  delete window.PliegoAndroid;
  delete window.PliegoDesktop;
  delete (navigator as unknown as Record<string, unknown>).wakeLock;
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  vi.restoreAllMocks();
});

describe('useKeepScreenAwake', () => {
  it('con la opción desactivada no pide nada', () => {
    const { request } = stubWakeLock();
    renderHook(() => useKeepScreenAwake(false));
    expect(request).not.toHaveBeenCalled();
  });

  it('pide el bloqueo al activarse y lo suelta al salir del lector', async () => {
    const { request, releases } = stubWakeLock();
    const { unmount } = renderHook(() => useKeepScreenAwake(true));
    await act(async () => {
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledWith('screen');
    expect(releases).toHaveLength(1);
    unmount();
    expect(releases[0]).toHaveBeenCalledTimes(1);
  });

  it('lo suelta al desactivar la opción y lo vuelve a pedir al activarla', async () => {
    const { request, releases } = stubWakeLock();
    const { rerender, unmount } = renderHook(({ enabled }) => useKeepScreenAwake(enabled), {
      initialProps: { enabled: true },
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(1);
    rerender({ enabled: false });
    expect(releases[0]).toHaveBeenCalledTimes(1);
    rerender({ enabled: true });
    await act(async () => {
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(releases).toHaveLength(2);
    unmount();
    expect(releases[1]).toHaveBeenCalledTimes(1);
  });

  it('al volver a la pestaña pide de nuevo el bloqueo que el navegador soltó', async () => {
    const { request, releases } = stubWakeLock();
    const { unmount } = renderHook(() => useKeepScreenAwake(true));
    await act(async () => {
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(1);
    act(() => setVisibility('hidden'));
    expect(request).toHaveBeenCalledTimes(1);
    act(() => setVisibility('visible'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(releases[0]).toHaveBeenCalledTimes(1);
    unmount();
    expect(releases[1]).toHaveBeenCalledTimes(1);
  });

  it('no pide nada si la pestaña ya está oculta al montar', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const { request } = stubWakeLock();
    renderHook(() => useKeepScreenAwake(true));
    await act(async () => {
      await Promise.resolve();
    });
    expect(request).not.toHaveBeenCalled();
  });

  it('en Android usa el puente nativo', async () => {
    const setKeepScreenOn = vi.fn();
    window.PliegoAndroid = { setKeepScreenOn };
    const { unmount } = renderHook(() => useKeepScreenAwake(true));
    await act(async () => {
      await Promise.resolve();
    });
    expect(setKeepScreenOn).toHaveBeenCalledWith(true);
    unmount();
    expect(setKeepScreenOn).toHaveBeenLastCalledWith(false);
  });
});
