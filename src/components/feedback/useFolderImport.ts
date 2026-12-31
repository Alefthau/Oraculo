import { useCallback, useRef, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import { importFolderFiles, summarizeFolderImport, type FolderImportProgress, type FolderImportSummary } from '@/services/tools/folderImport';
import {
  pickAndroidFolderFiles,
  supportsAndroidFolderPicker,
  type AndroidFolderFetchProgress,
  type AndroidFolderScanProgress,
} from '@/services/tools/androidFolderPicker';

export type FolderImportStatus = 'idle' | 'picking' | 'scanning' | 'walking' | 'importing' | 'done' | 'error';

export interface FolderImportState {
  status: FolderImportStatus;
  progress?: FolderImportProgress;
  /** Recorrido de la carpeta en el lado Android (carpetas, archivos y libros). */
  scan?: AndroidFolderScanProgress;
  /** Descarga de archivos desde el selector de Android. */
  download?: AndroidFolderFetchProgress;
  summary?: FolderImportSummary;
  error?: string;
}

const ANDROID_UNAVAILABLE =
  'El selector de carpetas del sistema no está disponible en este dispositivo. Usa «Elegir archivos» o añade los libros desde la nube.';

/**
 * Estado y acciones de «Añadir una carpeta», compartido por el diálogo
 * «Añadir libros» y la pantalla Herramientas. Usa el importador real.
 */
export function useFolderImport() {
  const { reload } = useLibrary();
  const { toast } = useToast();
  const [state, setState] = useState<FolderImportState>({ status: 'idle' });
  const runningRef = useRef(false);

  const reset = useCallback(() => {
    if (runningRef.current) return;
    setState({ status: 'idle' });
  }, []);

  const startWithFiles = useCallback(
    async (files: File[], context?: { folderName?: string; totalEntries?: number; folderCount?: number; skipped?: Array<{ path: string; name: string }> }) => {
      if (runningRef.current) return;
      runningRef.current = true;
      setState({ status: 'walking' });
      try {
        const summary = await importFolderFiles(files, {
          context,
          onProgress: (progress) => {
            setState((current) => ({
              ...current,
              status: progress.phase === 'walking' ? 'walking' : 'importing',
              progress,
            }));
          },
        });
        setState({ status: 'done', summary });
        const text = summarizeFolderImport(summary);
        if (summary.imported > 0) {
          await reload();
          toast(text);
        } else {
          toast(text, { tone: summary.errors > 0 ? 'error' : 'info' });
        }
      } catch (error) {
        setState({ status: 'error', error: error instanceof Error ? error.message : 'No se pudo importar la carpeta.' });
      } finally {
        runningRef.current = false;
      }
    },
    [reload, toast],
  );

  const startAndroid = useCallback(async () => {
    if (runningRef.current) return;
    if (!supportsAndroidFolderPicker()) {
      setState({ status: 'error', error: ANDROID_UNAVAILABLE });
      return;
    }
    runningRef.current = true;
    setState({ status: 'picking' });
    try {
      const picked = await pickAndroidFolderFiles({
        onScanProgress: (scan) => setState((current) => ({ ...current, status: 'scanning', scan })),
        onProgress: (download) => setState((current) => ({ ...current, status: 'picking', download })),
      });
      if (!picked) {
        runningRef.current = false;
        setState({ status: 'idle' });
        return;
      }
      runningRef.current = false;
      if (picked.files.length === 0) {
        const summary: FolderImportSummary = {
          folderName: picked.name,
          total: picked.totalEntries,
          folders: picked.folderCount,
          supported: 0,
          imported: 0,
          duplicates: 0,
          unsupported: picked.skipped,
          errors: 0,
          ignored: 0,
          importedPaths: [],
          duplicateDetails: [],
          unsupportedDetails: [],
          errorDetails: [],
        };
        setState({ status: 'done', summary });
        toast('La carpeta no tiene libros con formatos admitidos.', { tone: 'info' });
        return;
      }
      await startWithFiles(picked.files, {
        folderName: picked.name,
        totalEntries: picked.totalEntries,
        folderCount: picked.folderCount,
        skipped: picked.skippedEntries,
      });
    } catch (error) {
      runningRef.current = false;
      setState({ status: 'error', error: error instanceof Error ? error.message : 'No se pudo abrir la carpeta.' });
    }
  }, [startWithFiles, toast]);

  const busy = state.status === 'picking' || state.status === 'scanning' || state.status === 'walking' || state.status === 'importing';
  return { state, busy, startWithFiles, startAndroid, reset };
}
