import { useState } from 'react';
import { CloudCog, DatabaseBackup, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { PendingFeatureDialog } from '@/components/feedback/PendingFeatureDialog';
import { FEATURES, type FeatureId } from '@/translations';
import { SettingsBlock } from '../usePreferenceActions';

const ITEMS: Array<{ feature: FeatureId; icon: typeof CloudCog }> = [
  { feature: 'sync', icon: CloudCog },
  { feature: 'backup', icon: DatabaseBackup },
];

/** Sincronización y copias de seguridad: preparadas, llegan en la Fase 13. */
export function SincronizacionSection() {
  const [pending, setPending] = useState<FeatureId | null>(null);

  return (
    <>
      <SettingsBlock
        title="Sincronización entre dispositivos"
        description="Tu biblioteca vive en este dispositivo y funciona sin cuenta ni servidor. La sincronización será opcional y llegará más adelante."
      >
        <div className="pending-cards">
          {ITEMS.map(({ feature, icon: Icon }) => {
            const info = FEATURES[feature];
            return (
              <article key={feature} className="pending-card">
                <span className="pending-card__icon" aria-hidden="true">
                  <Icon size={22} strokeWidth={1.7} />
                </span>
                <div className="pending-card__body">
                  <div className="pending-card__head">
                    <h4 className="pending-card__title">{info.title}</h4>
                    <Badge tone="brass">Fase {info.phase}</Badge>
                  </div>
                  <p className="pending-card__text">{info.summary}</p>
                </div>
                <Button variant="secondary" size="sm" icon={<Sparkles size={15} />} onClick={() => setPending(feature)}>
                  Ver detalle
                </Button>
              </article>
            );
          })}
        </div>
        <p className="settings-hint">
          Mientras tanto, tus datos se guardan en IndexedDB y sobreviven a recargas y cierres del navegador. Borrarlos es una acción
          manual desde Ajustes › Almacenamiento.
        </p>
      </SettingsBlock>

      <PendingFeatureDialog feature={pending} onClose={() => setPending(null)} />
    </>
  );
}
