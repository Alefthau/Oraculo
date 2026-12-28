import { useState } from 'react';
import { LayoutGrid, List, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SegmentedControl, Select, Switch } from '@/components/ui/Controls';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { useLibrary } from '@/library/LibraryContext';
import { usePreferences } from '@/settings/PreferencesContext';
import {
  LIBRARY_SORTS,
  LIBRARY_SORT_LABELS,
  LIBRARY_VIEWS,
  type LibrarySort,
  type LibraryView,
} from '@/models';
import { SettingsBlock, usePreferenceActions } from '../usePreferenceActions';

export function BibliotecaSection() {
  const { preferences } = usePreferences();
  const { setPreference } = usePreferenceActions();
  const { toast } = useToast();
  const { books, loadDemo, removeDemo } = useLibrary();
  const [busy, setBusy] = useState<'load' | 'remove' | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const demoCount = books.filter((book) => book.isDemo).length;

  const handleLoad = async () => {
    setBusy('load');
    try {
      await loadDemo();
      toast('Datos de demostración cargados.', { tone: 'success' });
    } catch {
      toast('No se pudieron cargar los datos de demostración.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleRemove = async () => {
    setBusy('remove');
    try {
      await removeDemo();
      toast('Datos de demostración retirados.');
      setConfirmRemove(false);
    } catch {
      toast('No se pudieron retirar los datos de demostración.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <SettingsBlock title="Vista predeterminada" description="Cómo se muestran los libros en la pantalla Biblioteca.">
        <div className="settings-field">
          <span className="field__label">Disposición</span>
          <SegmentedControl<LibraryView>
            ariaLabel="Disposición de la biblioteca"
            value={preferences.libraryView}
            onChange={(value) => void setPreference({ libraryView: value })}
            options={LIBRARY_VIEWS.map((view) => ({
              value: view,
              label: view === 'grid' ? 'Cuadrícula' : 'Lista',
              icon: view === 'grid' ? <LayoutGrid size={15} /> : <List size={15} />,
            }))}
          />
        </div>
        <div className="settings-field">
          <label className="field__label" htmlFor="default-sort">
            Orden predeterminado
          </label>
          <Select
            id="default-sort"
            ariaLabel="Orden predeterminado de la biblioteca"
            value={preferences.librarySort}
            options={LIBRARY_SORTS.map((sort) => ({ value: sort, label: LIBRARY_SORT_LABELS[sort] }))}
            onChange={(value) => void setPreference({ librarySort: value as LibrarySort })}
          />
        </div>
        <Switch
          label="Mostrar el progreso en las tarjetas"
          description="Una barra fina bajo cada libro con lo que llevas leído. Solo aparece en los libros que has empezado."
          checked={preferences.showProgress}
          onChange={(next) => void setPreference({ showProgress: next })}
        />
      </SettingsBlock>

      <SettingsBlock
        title="Datos de demostración"
        description="Una selección de doce obras de dominio público con portadas generadas, pensada para probar la interfaz. Todo lo que veas marcado como «Demostración» es de ejemplo y se puede retirar sin tocar tus libros."
      >
        {demoCount > 0 ? (
          <>
            <p className="settings-inline-status">
              Hay <strong>{demoCount} libros de demostración</strong> en tu biblioteca.
            </p>
            <div className="settings-actions">
              <Button variant="secondary" icon={<Trash2 size={16} />} onClick={() => setConfirmRemove(true)}>
                Quitar demostración
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="settings-inline-status">No hay datos de demostración cargados.</p>
            <div className="settings-actions">
              <Button variant="secondary" icon={<Sparkles size={16} />} loading={busy === 'load'} onClick={() => void handleLoad()}>
                Cargar datos de demostración
              </Button>
            </div>
          </>
        )}
      </SettingsBlock>

      <ConfirmDialog
        open={confirmRemove}
        title="¿Quitar los datos de demostración?"
        description={
          <p>
            Se retirarán los <strong>{demoCount} libros de ejemplo</strong> junto con sus autores, etiquetas, colecciones y progreso de
            demostración. Tus libros propios y tus colecciones no se tocan.
          </p>
        }
        confirmLabel="Quitar demostración"
        busy={busy === 'remove'}
        onConfirm={() => void handleRemove()}
        onClose={() => setConfirmRemove(false)}
      />
    </>
  );
}
