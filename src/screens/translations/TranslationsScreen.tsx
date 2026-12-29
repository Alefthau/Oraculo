import { Link } from 'react-router-dom';
import { Languages, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { PageHeader } from '@/components/layout/PageHeader';
import { TranslationJobsPanel } from '@/components/translation/TranslationJobsPanel';
import { ROUTES } from '@/navigation/routes';
import { jobIsActive } from '@/services/translations/book/jobView';
import { useTranslationQueue } from '@/services/translations/book/useTranslationQueue';

/**
 * Pantalla «Traducciones» (Fase 12): trabajos de libro completo con su
 * progreso, consumo real de la sesión y acciones. El panel de la ficha de
 * cada libro muestra los mismos trabajos filtrados por libro.
 */
export function TranslationsScreen() {
  const snapshot = useTranslationQueue();
  const jobs = snapshot.jobs;
  const running = jobs.filter((job) => jobIsActive(job)).length;
  const paused = jobs.filter((job) => job.status === 'paused').length;
  const completed = jobs.filter((job) => job.status === 'completed').length;
  const session = snapshot.session;

  return (
    <div className="translations-screen">
      <PageHeader
        eyebrow="Fase 12 · Traducción completa"
        title="Traducciones"
        subtitle="Trabajos de libro completo con tu clave de OpenRouter: progreso, pausa, reanudación y EPUB traducido guardado en tu biblioteca."
        actions={
          <Link to={ROUTES.settingsSection('traduccion')} className="btn btn--secondary btn--md">
            <Languages size={17} aria-hidden="true" />
            <span className="btn__label">Ajustes de traducción</span>
          </Link>
        }
      />

      <div className="translations-summary">
        <div className="panel translations-summary__card">
          <h2 className="panel__title">Resumen</h2>
          <dl className="translations-summary__stats">
            <div>
              <dt>En marcha</dt>
              <dd data-testid="translations-running">{running}</dd>
            </div>
            <div>
              <dt>En pausa</dt>
              <dd data-testid="translations-paused">{paused}</dd>
            </div>
            <div>
              <dt>Completadas</dt>
              <dd data-testid="translations-completed">{completed}</dd>
            </div>
          </dl>
          <p className="settings-hint">
            La cola traduce de una tanda en cada petición y nunca corta una frase. Mientras la app está abierta avanza sola; si la
            cierras, el trabajo queda en pausa y se reanuda al abrirla si tu clave sigue disponible en la sesión.
          </p>
        </div>

        <div className="panel translations-summary__card">
          <h2 className="panel__title">Consumo de esta sesión</h2>
          {session ? (
            <p className="translations-summary__session" data-testid="session-usage">
              <strong>{session.requests}</strong> {session.requests === 1 ? 'petición' : 'peticiones'} ·{' '}
              <strong>{session.blocksDone}</strong> {session.blocksDone === 1 ? 'bloque traducido' : 'bloques traducidos'}
              {session.cacheHits > 0 ? ` · ${session.cacheHits} desde caché sin pedir nada` : ''}
            </p>
          ) : (
            <p className="panel__empty">No hay ninguna traducción ejecutándose ahora mismo.</p>
          )}
          <p className="settings-hint">
            Es consumo medido: las peticiones son las que de verdad se han hecho a OpenRouter. Los tokens de cada trabajo solo se
            suman si la API los informa; Pliego no los estima ni los inventa.
          </p>
          <div className="privacy-note translations-summary__privacy">
            <span className="privacy-note__icon" aria-hidden="true">
              <ShieldCheck size={18} />
            </span>
            <div>
              <p className="privacy-note__title">Límites gratuitos y privacidad</p>
              <p className="privacy-note__text">
                Los modelos gratuitos de OpenRouter suelen limitar a ~20 peticiones por minuto y ~50 al día, según el modelo y tu
                cuenta. Ante un 429 la cola espera lo que indique OpenRouter y, si la espera es larga, pausa el trabajo para no
                insistir. Cada fragmento enviado llega a OpenRouter y al proveedor del modelo elegido; Pliego no tiene servidor propio.
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="translations-screen__jobs">
        <div className="translations-screen__head">
          <h2 className="translations-screen__title">Trabajos</h2>
          <Badge tone="outline">{jobs.length}</Badge>
        </div>
        <TranslationJobsPanel />
      </div>
    </div>
  );
}
