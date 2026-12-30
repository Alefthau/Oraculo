import { useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useLibrary } from '@/library/LibraryContext';
import { ROUTES } from '@/navigation/routes';
import { SOURCE_PROVIDERS_INFO } from '@/services/sources/sourceRegistry';
import { SOURCE_STATUS_LABELS } from '@/models';
import { SettingsBlock } from '../usePreferenceActions';

const STATUS_TONE = {
  connected: 'success',
  syncing: 'warning',
  error: 'danger',
  disconnected: 'neutral',
  unchecked: 'neutral',
} as const;

/** Resumen de las fuentes; la gestión completa vive en la pantalla Fuentes. */
export function FuentesSection() {
  const navigate = useNavigate();
  const { sources, books } = useLibrary();

  return (
    <SettingsBlock
      title="Fuentes configuradas"
      description="Resumen de los conectores de este dispositivo. La biblioteca local guarda tus libros en IndexedDB y funciona sin conexión."
    >
      <div className="source-mini-list">
        {sources.map((source) => {
          const info = SOURCE_PROVIDERS_INFO[source.provider];
          const count = books.filter((book) => (book.sourceId ?? 'local') === source.id).length;
          return (
            <div key={source.id} className="source-mini">
              <div className="source-mini__text">
                <p className="source-mini__name">{source.displayName}</p>
                <p className="source-mini__meta">
                  {info.tagline} · {count} {count === 1 ? 'libro' : 'libros'}
                </p>
              </div>
              <StatusPill tone={STATUS_TONE[source.status]}>{SOURCE_STATUS_LABELS[source.status]}</StatusPill>
            </div>
          );
        })}
      </div>

      <p className="settings-hint">
        Los catálogos OPDS y los servidores Calibre se añaden en Fuentes con su dirección. Google Drive y Box se conectan con tu propia
        aplicación gratuita (OAuth): guarda tus credenciales cifradas en Ajustes › Nube y elige la carpeta en Fuentes.
      </p>

      <div className="settings-actions">
        <Button variant="secondary" iconRight={<ArrowRight size={16} />} onClick={() => navigate(ROUTES.sources)}>
          Gestionar fuentes
        </Button>
        <Button variant="secondary" onClick={() => navigate(ROUTES.settingsSection('nube'))}>
          Configurar Google Drive y Box
        </Button>
      </div>
    </SettingsBlock>
  );
}
