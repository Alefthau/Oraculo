import { Check, Info, Sparkles } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { getFeature, type FeatureId } from '@/translations';

export interface PendingFeatureDialogProps {
  feature: FeatureId | null;
  onClose: () => void;
  /** Sustituye el título de la ficha (por ejemplo, según el formato del libro). */
  title?: string;
  /** Sustituye la fase mostrada cuando la función llega en otra fase para ese caso. */
  phase?: number;
  /** Sustituye el texto de la ficha (por ejemplo, según el formato del libro). */
  summary?: string;
  bullets?: string[];
}

/**
 * Ficha informativa de una función pendiente. Nunca simula el resultado:
 * explica qué hará, en qué fase llega y qué se puede hacer mientras tanto.
 */
export function PendingFeatureDialog({ feature, onClose, title, phase, summary, bullets }: PendingFeatureDialogProps) {
  if (!feature) return null;
  const info = getFeature(feature);
  return (
    <Dialog
      open
      onClose={onClose}
      title={title ?? info.title}
      description={`Fase ${phase ?? info.phase} · Próximamente`}
      icon={<Sparkles size={20} />}
      size="sm"
      footer={
        <Button variant="primary" onClick={onClose}>
          Entendido
        </Button>
      }
    >
      <p className="pending__summary">{summary ?? info.summary}</p>
      <ul className="pending__list">
        {(bullets ?? info.bullets).map((item) => (
          <li key={item}>
            <span className="pending__check" aria-hidden="true">
              <Check size={14} />
            </span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
      <p className="pending__note">
        <Info size={15} aria-hidden="true" />
        <span>Esta función aún no está disponible. Pliego no simula resultados.</span>
      </p>
    </Dialog>
  );
}
