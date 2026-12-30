import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, Globe, ImageOff, Layers, LoaderCircle, RefreshCw, Search, Sparkles } from 'lucide-react';
import type { Book, CanonicalCandidate, MatchDecision } from '@/models';
import { MATCH_APPLY_THRESHOLD, MATCH_REVIEW_THRESHOLD } from '@/models';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import { applyCandidateToBook } from '@/services/metadata/apply';
import {
  downloadCoverForCandidate,
  getCandidateThumbSync,
  loadCandidateThumb,
  subscribeCandidateThumbs,
} from '@/services/metadata/covers';
import { notifyLibraryChanged } from '@/services/metadata/events';
import { metadataQueue } from '@/services/metadata/queue';
import { matchInputFromBook, scoreCandidate } from '@/services/metadata/matcher';
import type { RankedCandidate } from '@/services/metadata/matcher';
import { describeProviderError } from '@/services/metadata/providers/errors';
import { searchMetadataForBook } from '@/services/metadata/search';
import { formatPosition } from '@/services/metadata/series';
import { formatLanguage } from '@/utils/format';
import { cn } from '@/utils/cn';

type SearchPhase = 'idle' | 'loading' | 'ready' | 'error';

function CandidateThumb({ coverId, title }: { coverId?: number; title: string }) {
  const url = useSyncExternalStore(
    subscribeCandidateThumbs,
    () => getCandidateThumbSync(coverId),
    () => getCandidateThumbSync(coverId),
  );
  useEffect(() => {
    if (coverId && !url) void loadCandidateThumb(coverId);
  }, [coverId, url]);
  if (url) {
    return <img className="candidate__thumb" src={url} alt={`Portada de ${title}`} loading="lazy" decoding="async" />;
  }
  return (
    <span className="candidate__thumb candidate__thumb--empty" aria-hidden="true">
      <ImageOff size={20} />
    </span>
  );
}
function scoreTone(decision: MatchDecision): BadgeTone {
  if (decision === 'apply') return 'success';
  if (decision === 'review') return 'warning';
  return 'danger';
}
function decisionLabel(decision: MatchDecision): string {
  if (decision === 'apply') return 'Coincidencia alta: se aplica tal cual.';
  if (decision === 'review') return 'Coincidencia media: revísala antes de aplicar.';
  return 'Coincidencia baja: compruébala antes de aplicar; puedes aplicarla igualmente.';
}
function formatPoints(points: number): string {
  if (points === 0) return '0';
  return points > 0 ? `+${points}` : `−${Math.abs(points)}`;
}
function candidateMeta(candidate: CanonicalCandidate): string {
  const parts: string[] = [];
  if (candidate.publisher) parts.push(candidate.publisher);
  if (candidate.publishYear) parts.push(String(candidate.publishYear));
  if (candidate.language) parts.push(formatLanguage(candidate.language));
  if (candidate.pageCount) parts.push(`${candidate.pageCount} págs.`);
  return parts.length > 0 ? parts.join(' · ') : 'Sin editorial, año ni idioma';
}
function candidateSeriesLine(candidate: CanonicalCandidate): string | undefined {
  if (!candidate.seriesName) return undefined;
  const position = candidate.seriesPosition;
  const total = candidate.seriesTotal;
  if (position != null) return `${candidate.seriesName} · Libro ${formatPosition(position)}${total ? ` de ${total}` : ''}`;
  return candidate.seriesName;
}

export interface MetadataSearchDialogProps {
  open: boolean;
  book: Book | null;
  /** Candidato guardado por la búsqueda en lote para revisar (sin volver a buscar). */
  initialCandidate?: CanonicalCandidate;
  initialScore?: number;
  onClose: () => void;
}

/**
 * Modal de candidatos de Open Library para un libro: miniatura de portada,
 * título, autoría, editorial/año/idioma, serie y posición, porcentaje de
 * coincidencia con su desglose por señal, elección y «Aplicar metadatos».
 */
export function MetadataSearchDialog({ open, book, initialCandidate, initialScore, onClose }: MetadataSearchDialogProps) {
  const { authors } = useLibrary();
  const { toast } = useToast();
  const [phase, setPhase] = useState<SearchPhase>('idle');
  const [candidates, setCandidates] = useState<RankedCandidate[]>([]);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [fromReview, setFromReview] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  const runSearch = useCallback(
    async (bypassCache: boolean) => {
      if (!book) return;
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setFromReview(false);
      setPhase('loading');
      setError(null);
      try {
        const result = await searchMetadataForBook(book, authors, { bypassCache, signal: controller.signal });
        if (controller.signal.aborted) return;
        setCandidates(result.candidates);
        setSelected(0);
        setPhase('ready');
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(describeProviderError(cause));
        setPhase('error');
      }
    },
    [book, authors],
  );

  const bookId = book?.id;
  const initialKey = initialCandidate ? `${initialCandidate.providerKey}|${initialCandidate.editionKey ?? ''}` : '';
  useEffect(() => {
    if (!open || !book) return;
    if (initialCandidate) {
      const match = scoreCandidate(matchInputFromBook(book, authors), initialCandidate);
      setCandidates([{ candidate: initialCandidate, match: { ...match, score: initialScore ?? match.score } }]);
      setSelected(0);
      setError(null);
      setPhase('ready');
      setFromReview(true);
      return;
    }
    void runSearch(false);
    return () => controllerRef.current?.abort();
    // La búsqueda se lanza al abrir o al cambiar de libro/candidato, no en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bookId, initialKey]);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  const chosen = candidates[selected];
  const canApply = phase === 'ready' && Boolean(chosen) && !applying;

  const handleApply = async () => {
    if (!book || !chosen) return;
    setApplying(true);
    let cover: { sha256: string; sourceUrl?: string } | null = null;
    let coverFailed = false;
    if (chosen.candidate.coverId || chosen.candidate.coverUrl) {
      try {
        const result = await downloadCoverForCandidate(chosen.candidate);
        if (result.cover) cover = { sha256: result.cover.sha256, sourceUrl: result.cover.sourceUrl };
        else coverFailed = true;
      } catch {
        coverFailed = true;
      }
    }
    try {
      const result = await applyCandidateToBook(book.id, chosen.candidate, { score: chosen.match.score, cover });
      // Si el candidato venía de un trabajo «por revisar», queda aplicado en el panel de lote.
      await metadataQueue.resolveReview(book.id).catch(() => 0);
      notifyLibraryChanged();
      const parts = [
        `Metadatos aplicados: ${result.applied.length} ${result.applied.length === 1 ? 'campo' : 'campos'}`,
        result.skipped.length > 0 ? `${result.skipped.length} ${result.skipped.length === 1 ? 'campo bloqueado' : 'campos bloqueados'} sin tocar` : null,
        coverFailed ? 'sin portada válida' : null,
      ].filter(Boolean);
      toast(`${parts.join(' · ')}.`, { tone: 'success' });
      onClose();
    } catch {
      toast('No se pudieron aplicar los metadatos.', { tone: 'error' });
    } finally {
      setApplying(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      icon={<Globe size={20} />}
      title="Buscar metadatos en Internet"
      description={
        book
          ? `«${book.title}» · Open Library es gratuito y no necesita cuenta ni clave.`
          : 'Open Library es gratuito y no necesita cuenta ni clave.'
      }
      footer={
        <div className="metadata-search__foot">
          <span className="metadata-search__attribution">Datos: Open Library</span>
          <div className="metadata-search__foot-actions">
            {phase === 'ready' && (
              <Button variant="ghost" icon={<RefreshCw size={15} />} disabled={applying} onClick={() => void runSearch(true)}>
                Buscar de nuevo
              </Button>
            )}
            <Button variant="secondary" disabled={applying} onClick={onClose}>
              Cerrar
            </Button>
            <Button variant="primary" icon={<Sparkles size={16} />} loading={applying} disabled={!canApply} onClick={() => void handleApply()}>
              Aplicar metadatos
            </Button>
          </div>
        </div>
      }
    >
      <div className="metadata-search" data-testid="metadata-search">
        {phase === 'loading' && (
          <div className="metadata-search__state" role="status">
            <LoaderCircle size={22} className="spin" aria-hidden="true" />
            <p>
              <strong>Buscando en Open Library…</strong>
            </p>
            <p className="metadata-search__state-text">Consultando por ISBN, título y autoría. Puede tardar unos segundos.</p>
          </div>
        )}

        {phase === 'error' && (
          <div className="metadata-search__error" role="alert">
            <AlertTriangle size={22} aria-hidden="true" />
            <div>
              <p>
                <strong>No se pudo consultar Open Library.</strong>
              </p>
              <p className="metadata-search__state-text">{error}</p>
              <Button variant="secondary" size="sm" icon={<RefreshCw size={15} />} onClick={() => void runSearch(true)}>
                Reintentar
              </Button>
            </div>
          </div>
        )}

        {phase === 'ready' && candidates.length === 0 && (
          <div className="metadata-search__state" role="status">
            <Search size={22} aria-hidden="true" />
            <p>
              <strong>Sin resultados en Open Library</strong>
            </p>
            <p className="metadata-search__state-text">
              No hay coincidencias para «{book?.title}». Completa el título, el autor o el ISBN en la ficha y vuelve a intentarlo.
            </p>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={15} />} onClick={() => void runSearch(true)}>
              Reintentar
            </Button>
          </div>
        )}

        {phase === 'ready' && candidates.length > 0 && (
          <>
            {fromReview && (
              <p className="metadata-search__from-review" role="status">
                Este es el candidato que guardó la búsqueda en lote para que lo revises. Puedes aplicarlo o buscar de nuevo.
              </p>
            )}
            <p className="metadata-search__hint">
              Elige un candidato y aplícalo con el porcentaje que sea. A partir del {MATCH_APPLY_THRESHOLD} % la coincidencia es alta;
              entre el {MATCH_REVIEW_THRESHOLD} % y el {MATCH_APPLY_THRESHOLD - 1} % conviene revisarla, y por debajo del {MATCH_REVIEW_THRESHOLD} %
              solo cambia lo que no tengas bloqueado.
            </p>
            <ul className="candidate-list" role="radiogroup" aria-label="Candidatos de Open Library">
              {candidates.map((item, index) => {
                const { candidate, match } = item;
                const isSelected = index === selected;
                const seriesLine = candidateSeriesLine(candidate);
                const details = match.breakdown.filter((entry) => entry.detail);
                return (
                  <li key={`${candidate.providerKey}-${candidate.editionKey ?? index}`}>
                    <label className={cn('candidate', isSelected && 'is-selected')} data-testid="metadata-candidate">
                      <input
                        type="radio"
                        name="metadata-candidate"
                        className="candidate__radio"
                        checked={isSelected}
                        onChange={() => setSelected(index)}
                      />
                      <CandidateThumb coverId={candidate.coverId} title={candidate.title} />
                      <span className="candidate__body">
                        <span className="candidate__head">
                          <span className="candidate__title">
                            {candidate.title}
                            {candidate.subtitle && <span className="candidate__subtitle"> · {candidate.subtitle}</span>}
                          </span>
                          <span data-testid="candidate-score" className="candidate__score">
                            <Badge tone={scoreTone(match.decision)}>{match.score} %</Badge>
                          </span>
                        </span>
                        <span className="candidate__authors">
                          {candidate.authors.length > 0 ? candidate.authors.join(', ') : 'Autoría desconocida'}
                        </span>
                        <span className="candidate__meta">{candidateMeta(candidate)}</span>
                        {seriesLine && (
                          <span className="candidate__series">
                            <Layers size={12} aria-hidden="true" />
                            Serie: {seriesLine}
                          </span>
                        )}
                        {candidate.category && (
                          <span className="candidate__series candidate__category" data-testid="candidate-category">
                            <Sparkles size={12} aria-hidden="true" />
                            Categoría sugerida: {candidate.category}
                          </span>
                        )}
                        <span className={cn('candidate__decision', `candidate__decision--${match.decision}`)}>
                          {decisionLabel(match.decision)}
                        </span>
                        <span className="candidate__breakdown" aria-label="Desglose de la coincidencia">
                          {match.breakdown.map((entry) => (
                            <span
                              key={entry.key}
                              className={cn('candidate__signal', entry.points < 0 && 'is-negative')}
                              title={entry.detail}
                              data-signal={entry.key}
                            >
                              <span className="candidate__signal-label">{entry.label}</span>
                              <span className="candidate__signal-points">
                                {formatPoints(entry.points)}/{entry.max}
                              </span>
                            </span>
                          ))}
                        </span>
                        {details.length > 0 && (
                          <span className="candidate__detail">
                            {details.map((entry) => `${entry.label}: ${entry.detail}`).join(' · ')}
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {chosen && chosen.match.decision === 'reject' && (
              <p className="metadata-search__warn" role="status" data-testid="metadata-low-match-note">
                La coincidencia con este candidato es baja ({chosen.match.score} %). Puedes aplicarlo igualmente: solo se cambiarán
                los campos que no tengas bloqueados, y puedes bloquear antes los que quieras conservar.
              </p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
