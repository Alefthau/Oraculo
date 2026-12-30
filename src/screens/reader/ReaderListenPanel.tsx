import { Headphones, Pause, Play, Square } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SegmentedControl, Select } from '@/components/ui/Controls';
import type { EpubTtsController } from './useEpubTts';
import { TTS_RATES } from './ttsPreference';

export interface ReaderListenPanelProps {
  tts: EpubTtsController;
}

const RATE_LABELS: Record<number, string> = {
  0.8: '0,8×',
  1: '1×',
  1.25: '1,25×',
  1.5: '1,5×',
};

/** Panel «Escuchar»: leer el libro en voz alta con la voz gratuita del dispositivo. */
export function ReaderListenPanel({ tts }: ReaderListenPanelProps) {
  const { status, supported, engineKind, voices, voiceId, rate, currentText, error } = tts;
  const playing = status === 'playing';
  const paused = status === 'paused';

  if (!supported) {
    return (
      <div className="reader-listen">
        <p className="reader-listen__notice">
          Este dispositivo no ofrece ninguna voz gratuita para leer en voz alta. En Android instala una voz de texto a voz
          en los ajustes del sistema; en el ordenador o el navegador, comprueba que el sistema tiene voces instaladas.
        </p>
      </div>
    );
  }

  return (
    <div className="reader-listen">
      <section className="reader-field">
        <h3 className="reader-field__label">Lectura en voz alta</h3>
        <p className="reader-field__hint">
          Escucha el libro con la voz gratuita de tu dispositivo. Empieza por el párrafo que estás viendo y, al acabar el
          capítulo, sigue con el siguiente.
        </p>
        <div className="reader-listen__actions">
          {status === 'idle' ? (
            <Button variant="primary" icon={<Play size={16} />} onClick={tts.start}>
              Escuchar desde aquí
            </Button>
          ) : (
            <>
              <Button
                variant="primary"
                icon={playing ? <Pause size={16} /> : <Play size={16} />}
                onClick={playing ? tts.pause : tts.resume}
              >
                {playing ? 'Pausar' : 'Reanudar'}
              </Button>
              <Button variant="secondary" icon={<Square size={14} />} onClick={tts.stop}>
                Detener
              </Button>
            </>
          )}
        </div>
        <p className="reader-listen__status" role="status" aria-live="polite">
          {playing ? 'Leyendo en voz alta…' : paused ? 'En pausa' : 'Listo para escuchar.'}
        </p>
        {currentText && (playing || paused) && <p className="reader-listen__snippet">{currentText}</p>}
      </section>

      {voices.length > 0 && (
        <section className="reader-field">
          <h3 className="reader-field__label">Voz</h3>
          <Select
            ariaLabel="Voz de la lectura"
            value={voiceId}
            className="select--block"
            onChange={(value) => tts.setVoice(value)}
            options={[
              { value: '', label: 'Automática (la del libro)' },
              ...voices.map((voice) => ({ value: voice.id, label: `${voice.name} · ${voice.lang}` })),
            ]}
          />
        </section>
      )}

      <section className="reader-field">
        <h3 className="reader-field__label">Velocidad</h3>
        <SegmentedControl
          ariaLabel="Velocidad de lectura"
          value={String(rate)}
          options={TTS_RATES.map((value) => ({ value: String(value), label: RATE_LABELS[value] ?? `${value}×` }))}
          onChange={(value) => tts.setRate(Number(value))}
        />
      </section>

      <p className="reader-field__hint">
        {engineKind === 'android'
          ? 'Usa el motor de texto a voz de Android, incluido en el sistema: sin cuentas, claves ni pagos.'
          : 'Usa la voz gratuita del navegador o del sistema: sin cuentas, claves ni conexión.'}
      </p>

      {error && (
        <p className="reader-listen__error" role="alert">
          <Headphones size={16} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
