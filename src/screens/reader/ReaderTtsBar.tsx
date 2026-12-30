import { Headphones, Pause, Play, Square } from 'lucide-react';
import { IconButton } from '@/components/ui/Button';
import { cn } from '@/utils/cn';
import type { TtsStatus } from './useEpubTts';

export interface ReaderTtsBarProps {
  status: TtsStatus;
  /** Sube la barra cuando también se ve la barra inferior del lector. */
  raised: boolean;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onOpen: () => void;
}

/** Barra flotante con los controles de la lectura en voz alta mientras suena. */
export function ReaderTtsBar({ status, raised, onPause, onResume, onStop, onOpen }: ReaderTtsBarProps) {
  if (status === 'idle') return null;
  const playing = status === 'playing';
  return (
    <div className={cn('reader-ttsbar', raised && 'is-raised')} role="region" aria-label="Lectura en voz alta">
      <button type="button" className="reader-ttsbar__label" onClick={onOpen}>
        <Headphones size={16} aria-hidden="true" />
        <span>{playing ? 'Leyendo en voz alta' : 'En pausa'}</span>
      </button>
      <div className="reader-ttsbar__actions">
        <IconButton
          label={playing ? 'Pausar la lectura' : 'Reanudar la lectura'}
          variant="soft"
          onClick={playing ? onPause : onResume}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </IconButton>
        <IconButton label="Detener la lectura" variant="ghost" onClick={onStop}>
          <Square size={14} />
        </IconButton>
      </div>
    </div>
  );
}
