import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/Progress';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { useLibrary } from '@/library/LibraryContext';
import { usePreferences } from '@/settings/PreferencesContext';
import { secretVault } from '@/services/security/secretVault';
import { formatBytes } from '@/utils/format';
import { SettingsBlock } from '../usePreferenceActions';

interface StorageEstimate {
  usage?: number;
  quota?: number;
}

export function AlmacenamientoSection() {
  const { toast } = useToast();
  const { resetPreferences } = usePreferences();
  const {
    books,
    authors,
    collections,
    tags,
    annotations,
    translations,
    progress,
    loadDemo,
    removeDemo,
    clearAll,
  } = useLibrary();

  const [estimate, setEstimate] = useState<StorageEstimate | null>(null);
  const [estimateState, setEstimateState] = useState<'idle' | 'loading' | 'ready' | 'unsupported'>('idle');
  const [busy, setBusy] = useState<'demo' | 'clear' | null>(null);
  const [confirmRemoveDemo, setConfirmRemoveDemo] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const refreshEstimate = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      setEstimateState('unsupported');
      return;
    }
    setEstimateState('loading');
    try {
      const result = await navigator.storage.estimate();
      setEstimate({ usage: result.usage, quota: result.quota });
      setEstimateState('ready');
    } catch {
      setEstimateState('unsupported');
    }
  }, []);

  useEffect(() => {
    void refreshEstimate();
  }, [refreshEstimate, books.length, collections.length]);

  const demoCount = books.filter((book) => book.isDemo).length;
  const usagePercent = estimate?.usage != null && estimate?.quota ? Math.min(100, (estimate.usage / estimate.quota) * 100) : 0;

  const handleLoadDemo = async () => {
    setBusy('demo');
    try {
      await loadDemo();
      toast('Datos de demostración cargados.', { tone: 'success' });
    } catch {
      toast('No se pudieron cargar los datos de demostración.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveDemo = async () => {
    setBusy('demo');
    try {
      await removeDemo();
      toast('Datos de demostración retirados.');
      setConfirmRemoveDemo(false);
    } catch {
      toast('No se pudieron retirar los datos de demostración.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleClear = async () => {
    setBusy('clear');
    try {
      await secretVault.clear();
      await clearAll();
      await resetPreferences();
      toast('Se borraron todos los datos locales de Pliego.');
      setConfirmClear(false);
    } catch {
      toast('No se pudieron borrar los datos.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const counters: Array<{ label: string; value: number }> = [
    { label: 'Libros', value: books.length },
    { label: 'Autores', value: authors.length },
    { label: 'Colecciones', value: collections.length },
    { label: 'Etiquetas', value: tags.length },
    { label: 'Registros de progreso', value: progress.length },
    { label: 'Anotaciones', value: annotations.length },
    { label: 'Traducciones', value: translations.length },
  ];

  return (
    <>
      <SettingsBlock
        title="Uso en este dispositivo"
        description="Espacio que ocupa Pliego en el almacenamiento del navegador (IndexedDB y caché de la app)."
      >
        {estimateState === 'unsupported' ? (
          <p className="settings-inline-status">
            Este navegador no permite consultar el espacio utilizado. Tus datos siguen guardados en IndexedDB.
          </p>
        ) : (
          <>
            <div className="storage-meter">
              <div className="storage-meter__head">
                <span className="storage-meter__used">
                  {estimateState === 'ready' && estimate?.usage != null ? formatBytes(estimate.usage) : 'Calculando…'}
                </span>
                <span className="storage-meter__quota">
                  {estimateState === 'ready' && estimate?.quota != null ? `de ${formatBytes(estimate.quota)} disponibles` : ''}
                </span>
              </div>
              <ProgressBar
                value={usagePercent}
                size="md"
                label={estimateState === 'ready' ? `Almacenamiento usado: ${Math.round(usagePercent)} %` : 'Calculando almacenamiento'}
              />
              <p className="settings-hint">
                La cuota la fija el navegador y puede variar. El uso incluye la app en caché para funcionar sin conexión.
              </p>
            </div>
            <div className="settings-actions">
              <Button
                variant="ghost"
                size="sm"
                icon={<RefreshCw size={15} />}
                loading={estimateState === 'loading'}
                onClick={() => void refreshEstimate()}
              >
                Volver a medir
              </Button>
            </div>
          </>
        )}
      </SettingsBlock>

      <SettingsBlock title="Contenido de la biblioteca" description="Registros guardados ahora mismo en IndexedDB.">
        <dl className="stat-grid">
          {counters.map((item) => (
            <div key={item.label} className="stat-grid__item">
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
        {demoCount > 0 && (
          <p className="settings-hint">
            {demoCount} de esos libros son de demostración y se pueden retirar sin tocar los tuyos.
          </p>
        )}
      </SettingsBlock>

      <SettingsBlock
        title="Datos de demostración"
        description="Carga o retira la selección de ejemplo. Se marcan como «Demostración» en toda la interfaz."
      >
        <div className="settings-actions">
          <Button variant="secondary" icon={<Sparkles size={16} />} loading={busy === 'demo'} onClick={() => void handleLoadDemo()}>
            Cargar demostración
          </Button>
          <Button
            variant="secondary"
            icon={<Trash2 size={16} />}
            disabled={demoCount === 0}
            onClick={() => setConfirmRemoveDemo(true)}
          >
            Quitar demostración
          </Button>
        </div>
        {demoCount === 0 && <p className="settings-hint">No hay datos de demostración cargados.</p>}
      </SettingsBlock>

      <SettingsBlock
        title="Borrar todos los datos locales"
        description="Elimina de este navegador la biblioteca, las colecciones, el progreso, las anotaciones, las traducciones, la clave de OpenRouter cifrada y los ajustes. No se puede deshacer."
        tone="danger"
      >
        <div className="settings-actions">
          <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => setConfirmClear(true)}>
            Borrar todos los datos locales
          </Button>
        </div>
      </SettingsBlock>

      <ConfirmDialog
        open={confirmRemoveDemo}
        title="¿Quitar los datos de demostración?"
        description={
          <p>
            Se retirarán los <strong>{demoCount} libros de ejemplo</strong> junto con sus autores, etiquetas, colecciones y progreso de
            demostración. Tus libros propios y tus colecciones no se tocan.
          </p>
        }
        confirmLabel="Quitar demostración"
        busy={busy === 'demo'}
        onConfirm={() => void handleRemoveDemo()}
        onClose={() => setConfirmRemoveDemo(false)}
      />

      <ConfirmDialog
        open={confirmClear}
        title="¿Borrar todos los datos locales?"
        description={
          <>
            <p>
              Se borrarán <strong>{books.length} libros</strong>, {collections.length} colecciones, el progreso de lectura, las
              anotaciones, las traducciones, la clave de OpenRouter cifrada y los ajustes guardados en este navegador.
            </p>
            <p>Esta acción no se puede deshacer.</p>
          </>
        }
        confirmLabel="Borrar todo"
        busy={busy === 'clear'}
        onConfirm={() => void handleClear()}
        onClose={() => setConfirmClear(false)}
      />
    </>
  );
}
