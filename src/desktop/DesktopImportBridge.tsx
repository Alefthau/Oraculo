import { useEffect, useState } from 'react';
import { AddBooksDialog } from '@/components/feedback/AddBooksDialog';
import { desktopBridge, type DesktopImportFile } from '@/utils/env';

function toFile(item: DesktopImportFile): File {
  const source = item.data instanceof Uint8Array ? item.data : new Uint8Array(item.data);
  const bytes = new Uint8Array(source.byteLength);
  bytes.set(source);
  return new File([bytes], item.name, {
    type: item.type || 'application/octet-stream',
    lastModified: item.lastModified || Date.now(),
  });
}

/**
 * Puente entre el menú de la app de escritorio y el importador.
 *
 * «Archivo › Importar libros…» abre el diálogo nativo de Windows; los archivos
 * elegidos llegan por el preload (window.PliegoDesktop.onImportFiles) y se
 * importan con el mismo diálogo «Añadir libros» que usa el resto de la app.
 * En el navegador y en Android no hace nada.
 */
export function DesktopImportBridge() {
  const [files, setFiles] = useState<File[] | null>(null);

  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge?.onImportFiles) return;
    return bridge.onImportFiles((incoming) => {
      const next = incoming.map(toFile);
      if (next.length > 0) setFiles(next);
    });
  }, []);

  if (!files) return null;
  return <AddBooksDialog open onClose={() => setFiles(null)} initialFiles={files} />;
}
