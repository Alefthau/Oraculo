import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopImportFile } from '@/utils/env';

vi.mock('@/components/feedback/AddBooksDialog', () => ({
  AddBooksDialog: ({
    open,
    initialFiles,
    onClose,
  }: {
    open: boolean;
    initialFiles?: File[];
    onClose: () => void;
  }) =>
    open ? (
      <div data-testid="import-dialog" data-count={String(initialFiles?.length ?? 0)}>
        {initialFiles?.map((file) => (
          <span key={file.name} data-testid="file">
            {file.name}|{file.type}|{file.size}
          </span>
        ))}
        <button type="button" onClick={onClose}>
          cerrar
        </button>
      </div>
    ) : null,
}));

import { DesktopImportBridge } from './DesktopImportBridge';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let mounted = true;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  mounted = true;
});

afterEach(() => {
  if (mounted) act(() => root.unmount());
  container.remove();
  delete window.PliegoDesktop;
});

describe('DesktopImportBridge', () => {
  it('abre el diálogo de importación con los archivos que llegan del menú', () => {
    let listener: ((files: DesktopImportFile[]) => void) | null = null;
    const unsubscribe = vi.fn();
    window.PliegoDesktop = {
      platform: 'win32',
      onImportFiles: (callback) => {
        listener = callback;
        return unsubscribe;
      },
    };

    act(() => root.render(<DesktopImportBridge />));
    expect(container.querySelector('[data-testid="import-dialog"]')).toBeNull();

    act(() => {
      listener?.([
        {
          name: 'Cuaderno de faros.epub',
          type: 'application/epub+zip',
          lastModified: 1700000000000,
          data: new Uint8Array([1, 2, 3, 4]),
        },
        {
          name: 'sin-tipo.cbz',
          type: '',
          lastModified: 0,
          data: new Uint8Array([9]),
        },
      ]);
    });

    const dialog = container.querySelector('[data-testid="import-dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('data-count')).toBe('2');
    const files = Array.from(container.querySelectorAll('[data-testid="file"]')).map((node) => node.textContent);
    expect(files).toEqual(['Cuaderno de faros.epub|application/epub+zip|4', 'sin-tipo.cbz|application/octet-stream|1']);

    act(() => {
      container.querySelector('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="import-dialog"]')).toBeNull();

    act(() => root.unmount());
    mounted = false;
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('sin puente de escritorio no hace nada', () => {
    act(() => root.render(<DesktopImportBridge />));
    expect(container.innerHTML).toBe('');
  });
});
