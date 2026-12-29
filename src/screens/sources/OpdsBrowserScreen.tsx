import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderOpen,
  Globe,
  ImageOff,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Search,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { PageHeader, SectionHeader } from '@/components/layout/PageHeader';
import { useLibrary } from '@/library/LibraryContext';
import { ROUTES } from '@/navigation/routes';
import { SOURCE_PROVIDERS_INFO } from '@/services/sources/sourceRegistry';
import {
  isOpdsProvider,
  opdsRequestOptions,
  recordOpdsFailure,
  recordOpdsSuccess,
  toOpdsError,
} from '@/services/sources/opdsSources';
import { importLocalFile } from '@/services/import/localImporter';
import {
  OpdsError,
  downloadOpdsResource,
  fetchOpdsBlob,
  opdsClient,
  opdsErrorTitle,
  opdsSearchUrl,
  type OpdsAcquisition,
  type OpdsEntry,
  type OpdsError as OpdsErrorValue,
  type OpdsFeed,
} from '@/opds';
import type { LibrarySource } from '@/models';
import { cn } from '@/utils/cn';
import { formatBytes, formatLanguage } from '@/utils/format';

interface Crumb {
  url: string;
  title: string;
}

type DownloadStatus = 'downloading' | 'importing' | 'done' | 'duplicate' | 'error';

interface DownloadState {
  status: DownloadStatus;
  progress?: number;
  message?: string;
  bookId?: string;
  bookTitle?: string;
}

const SEARCH_PREFIX = 'Búsqueda: ';

/** Portada del catálogo: `data:` directo o descarga autenticada convertida en blob local. */
function OpdsCover({ entry, source }: { entry: OpdsEntry; source: LibrarySource }) {
  const href = entry.coverUrl ?? entry.thumbnailUrl;
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const sourceId = source.id;

  useEffect(() => {
    if (!href || href.startsWith('data:image/')) {
      setBlobUrl(null);
      setFailed(false);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setFailed(false);
    void (async () => {
      try {
        const options = await opdsRequestOptions(sourceRef.current);
        const blob = await fetchOpdsBlob(href, options);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [href, sourceId]);

  if (href && href.startsWith('data:image/')) {
    return <img className="opds-card__cover" src={href} alt="" loading="lazy" />;
  }
  if (blobUrl) {
    return <img className="opds-card__cover" src={blobUrl} alt="" />;
  }
  return (
    <span className="opds-card__placeholder" aria-hidden="true">
      {failed ? (
        <ImageOff size={26} />
      ) : entry.isNavigation ? (
        <FolderOpen size={26} />
      ) : (
        <BookOpen size={26} />
      )}
    </span>
  );
}

function acquisitionLabel(acquisition: OpdsAcquisition): string {
  return acquisition.format === 'pdf' ? 'PDF' : 'EPUB';
}

function acquisitionKey(entry: OpdsEntry, acquisition: OpdsAcquisition): string {
  return `${entry.id}|${acquisition.href}`;
}

/** Navegador de un catálogo OPDS o servidor Calibre: secciones, búsqueda y descargas. */
export function OpdsBrowserScreen() {
  const { sourceId } = useParams<{ sourceId: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { status: libraryStatus, sources, reload } = useLibrary();

  const source = useMemo(
    () => sources.find((item) => item.id === sourceId && isOpdsProvider(item.provider)),
    [sources, sourceId],
  );
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const activeSourceId = source?.id;

  const [trail, setTrail] = useState<Crumb[]>([]);
  const [feedUrl, setFeedUrl] = useState<string | null>(null);
  const [feed, setFeed] = useState<OpdsFeed | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<OpdsErrorValue | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [query, setQuery] = useState('');
  const [searchTemplate, setSearchTemplate] = useState<string | null>(null);
  const [moreLoading, setMoreLoading] = useState(false);
  const [downloads, setDownloads] = useState<Record<string, DownloadState>>({});

  // Al entrar (o cambiar de fuente) se parte de la raíz del catálogo.
  useEffect(() => {
    setTrail([]);
    setFeed(null);
    setError(null);
    setFeedUrl(null);
    setDownloads({});
    setQuery('');
    setSearchTemplate(null);
  }, [activeSourceId]);

  useEffect(() => {
    if (!activeSourceId) return;
    if (!feedUrl && sourceRef.current?.rootUrl) {
      setFeedUrl(sourceRef.current.rootUrl);
    }
  }, [activeSourceId, feedUrl]);

  useEffect(() => {
    const current = sourceRef.current;
    if (!current || !feedUrl) return;
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const options = await opdsRequestOptions(current);
        const next = await opdsClient.fetchFeed(feedUrl, { ...options, signal: controller.signal });
        if (cancelled) return;
        setFeed(next);
        if (next.searchTemplate) setSearchTemplate(next.searchTemplate);
        void recordOpdsSuccess(current, next).catch(() => undefined);
      } catch (caught) {
        if (cancelled) return;
        const opdsError = toOpdsError(caught);
        setFeed(null);
        setError(opdsError);
        void recordOpdsFailure(current, opdsError).catch(() => undefined);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeSourceId, feedUrl, reloadToken]);

  const lastCrumb = trail.length > 0 ? trail[trail.length - 1] : null;
  const isSearchView = Boolean(lastCrumb && lastCrumb.title.startsWith(SEARCH_PREFIX));

  const goToRoot = useCallback(() => {
    const current = sourceRef.current;
    if (!current?.rootUrl) return;
    setTrail([]);
    setFeedUrl(current.rootUrl);
    setQuery('');
  }, []);

  const goToCrumb = useCallback((index: number) => {
    setTrail((current) => {
      const crumb = current[index];
      if (!crumb) return current;
      setFeedUrl(crumb.url);
      return current.slice(0, index + 1);
    });
  }, []);

  const openSection = useCallback((entry: OpdsEntry) => {
    if (!entry.navigationUrl) return;
    const url = entry.navigationUrl;
    setTrail((current) => [...current, { url, title: entry.title }]);
    setFeedUrl(url);
    setQuery('');
  }, []);

  const handleSearch = (event: FormEvent) => {
    event.preventDefault();
    if (!searchTemplate) return;
    const term = query.trim();
    if (!term) {
      toast('Escribe qué quieres buscar en el catálogo.', { tone: 'info' });
      return;
    }
    let url: string;
    try {
      url = opdsSearchUrl(searchTemplate, term);
    } catch (caught) {
      toast(toOpdsError(caught).message, { tone: 'error' });
      return;
    }
    setTrail((current) => [...current, { url, title: `${SEARCH_PREFIX}«${term}»` }]);
    setFeedUrl(url);
    setQuery('');
  };

  const handleMore = async () => {
    const current = sourceRef.current;
    if (!current || !feed?.nextHref) return;
    setMoreLoading(true);
    try {
      const options = await opdsRequestOptions(current);
      const next = await opdsClient.fetchFeed(feed.nextHref, options);
      setFeed((previous) => {
        if (!previous) return next;
        const known = new Set(previous.entries.map((entry) => entry.id));
        const merged = [...previous.entries, ...next.entries.filter((entry) => !known.has(entry.id))];
        return { ...next, title: previous.title, entries: merged };
      });
    } catch (caught) {
      toast(toOpdsError(caught).message, { tone: 'error' });
    } finally {
      setMoreLoading(false);
    }
  };

  const setDownload = (key: string, state: DownloadState) => {
    setDownloads((current) => ({ ...current, [key]: state }));
  };

  const handleDownload = async (entry: OpdsEntry, acquisition: OpdsAcquisition) => {
    const current = sourceRef.current;
    if (!current || !acquisition.format) return;
    const key = acquisitionKey(entry, acquisition);
    setDownload(key, { status: 'downloading', progress: 0 });
    try {
      const options = await opdsRequestOptions(current);
      const result = await downloadOpdsResource(acquisition.href, {
        ...options,
        onProgress: (loaded, total) => {
          const progress = total && total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : undefined;
          setDownload(key, { status: 'downloading', progress });
        },
      });
      if (!result.format) {
        throw new OpdsError(
          'unsupported-format',
          `«${result.fileName}» no es un EPUB ni un PDF: no se puede importar.`,
        );
      }
      setDownload(key, { status: 'importing', progress: 100 });
      const file = new File([result.blob], result.fileName, { type: result.mimeType });
      const imported = await importLocalFile(file, {
        sourceId: current.id,
        originUrl: acquisition.href,
        originLabel: current.displayName,
      });
      if (imported.status === 'imported' && imported.book) {
        const book = imported.book;
        await reload();
        setDownload(key, { status: 'done', bookId: book.id, bookTitle: book.title });
        toast(`«${book.title}» añadido a tu biblioteca.`);
      } else if (imported.status === 'duplicate') {
        setDownload(key, { status: 'duplicate', message: imported.message });
        toast(imported.message, { tone: 'info' });
      } else {
        setDownload(key, { status: 'error', message: imported.message });
        toast(imported.message, { tone: 'error' });
      }
    } catch (caught) {
      const opdsError = toOpdsError(caught);
      setDownload(key, { status: 'error', message: opdsError.message });
      toast(opdsError.message, { tone: 'error' });
    }
  };

  if (!source) {
    if (libraryStatus === 'loading') {
      return (
        <div className="opds-page">
          <div className="opds-loading" role="status">
            <LoaderCircle size={22} className="opds-spin" aria-hidden="true" />
            <span>Abriendo el catálogo…</span>
          </div>
        </div>
      );
    }
    return (
      <div className="opds-page">
        <EmptyState
          icon={<Globe size={26} />}
          title="No encontramos esta fuente"
          text="Puede que la hayas eliminado o que el enlace esté incompleto. Vuelve a Fuentes para elegir un catálogo."
          actions={
            <Button variant="primary" icon={<ChevronLeft size={16} />} onClick={() => navigate(ROUTES.sources)}>
              Volver a Fuentes
            </Button>
          }
        />
      </div>
    );
  }

  const providerInfo = SOURCE_PROVIDERS_INFO[source.provider];
  const eyebrow = source.provider === 'calibre' ? 'Servidor Calibre' : 'Catálogo OPDS';
  const versionLabel = feed ? `OPDS ${feed.version} · ${feed.version === '2.0' ? 'JSON' : 'Atom/XML'}` : null;
  const entries = feed?.entries ?? [];
  const editUrl = `${ROUTES.sources}?edit=${encodeURIComponent(source.id)}`;

  return (
    <div className="opds-page">
      <nav className="opds-crumbs" aria-label="Migas de pan">
        <Link to={ROUTES.sources} className="opds-crumbs__back">
          <ChevronLeft size={16} aria-hidden="true" />
          Fuentes
        </Link>
        <span className="opds-crumbs__sep" aria-hidden="true">
          /
        </span>
        <button
          type="button"
          className={cn('opds-crumbs__item', trail.length === 0 && 'is-current')}
          onClick={goToRoot}
          disabled={trail.length === 0}
          aria-current={trail.length === 0 ? 'page' : undefined}
        >
          {source.displayName}
        </button>
        {trail.map((crumb, index) => {
          const isLast = index === trail.length - 1;
          return (
            <Fragment key={`${crumb.url}-${index}`}>
              <span className="opds-crumbs__sep" aria-hidden="true">
                /
              </span>
              <button
                type="button"
                className={cn('opds-crumbs__item', isLast && 'is-current')}
                onClick={() => goToCrumb(index)}
                disabled={isLast}
                aria-current={isLast ? 'page' : undefined}
              >
                {crumb.title}
              </button>
            </Fragment>
          );
        })}
      </nav>

      <PageHeader
        eyebrow={eyebrow}
        title={source.displayName}
        subtitle={
          <span className="opds-page__subtitle">
            {feed?.title ? <span>{feed.title}</span> : <span>{providerInfo.tagline}</span>}
            {versionLabel && <Badge tone="outline">{versionLabel}</Badge>}
          </span>
        }
        actions={
          <>
            <Button
              variant="ghost"
              icon={<RefreshCw size={16} />}
              loading={loading && Boolean(feedUrl)}
              onClick={() => setReloadToken((value) => value + 1)}
            >
              Recargar
            </Button>
            <Button variant="secondary" icon={<Pencil size={16} />} onClick={() => navigate(editUrl)}>
              Editar fuente
            </Button>
          </>
        }
      />
      <p className="opds-page__url">{source.rootUrl}</p>

      {feed && (
        <div className="opds-search">
          {searchTemplate ? (
            <form className="opds-search__form" role="search" onSubmit={handleSearch}>
              <label className="sr-only" htmlFor="opds-search-input">
                Buscar en el catálogo
              </label>
              <input
                id="opds-search-input"
                className="input opds-search__input"
                type="search"
                name="q"
                placeholder={`Buscar en «${source.displayName}»`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                autoComplete="off"
              />
              <Button type="submit" variant="primary" icon={<Search size={16} />} loading={loading && isSearchView}>
                Buscar
              </Button>
            </form>
          ) : (
            <p className="opds-search__note">
              {feed.searchNote ?? 'Este catálogo no anuncia búsqueda (plantilla OpenSearch).'}
            </p>
          )}
        </div>
      )}

      {loading && !feed ? (
        <div className="opds-loading" role="status">
          <LoaderCircle size={22} className="opds-spin" aria-hidden="true" />
          <span>Abriendo el catálogo…</span>
        </div>
      ) : error ? (
        <div className="opds-error">
          <ErrorState
            title={opdsErrorTitle(error)}
            text={error.message}
            onRetry={() => setReloadToken((value) => value + 1)}
          />
          {(error.code === 'auth-required' || error.code === 'forbidden') && (
            <div className="opds-error__actions">
              <Button variant="primary" icon={<Pencil size={16} />} onClick={() => navigate(editUrl)}>
                Editar usuario y contraseña
              </Button>
            </div>
          )}
        </div>
      ) : feed ? (
        <>
          {loading ? (
            <p className="opds-loading-inline" role="status">
              <LoaderCircle size={16} className="opds-spin" aria-hidden="true" />
              Cargando…
            </p>
          ) : null}
          <SectionHeader
            title={isSearchView ? 'Resultados de la búsqueda' : lastCrumb ? lastCrumb.title : 'Catálogo'}
            count={entries.length}
          />
          {entries.length === 0 ? (
            <EmptyState
              icon={<BookOpen size={26} />}
              title={isSearchView ? 'Sin resultados' : 'Esta sección está vacía'}
              text={
                isSearchView
                  ? 'Prueba con otras palabras o revisa la ortografía.'
                  : 'El catálogo no publica publicaciones ni subcategorías aquí.'
              }
            />
          ) : (
            <div className={cn('opds-grid', loading && 'is-loading')} aria-busy={loading}>
              {entries.map((entry) => {
                const navigation = entry.isNavigation && Boolean(entry.navigationUrl);
                return (
                  <article className="opds-card" key={entry.id} data-entry-id={entry.id}>
                    <div className="opds-card__media">
                      <OpdsCover entry={entry} source={source} />
                    </div>
                    <div className="opds-card__body">
                      <div className="opds-card__meta">
                        {navigation ? (
                          <Badge tone="outline">Sección</Badge>
                        ) : (
                          entry.acquisitions.map((acquisition) => (
                            <Badge key={acquisitionKey(entry, acquisition)} tone="brass">
                              {acquisitionLabel(acquisition)}
                            </Badge>
                          ))
                        )}
                        {entry.size != null && <span className="opds-card__size">{formatBytes(entry.size)}</span>}
                        {entry.language && (
                          <span className="opds-card__lang">{formatLanguage(entry.language)}</span>
                        )}
                      </div>
                      <h3 className="opds-card__title">{entry.title}</h3>
                      {entry.authors.length > 0 && (
                        <p className="opds-card__author">{entry.authors.join(', ')}</p>
                      )}
                      {entry.summary && <p className="opds-card__summary">{entry.summary}</p>}
                      <div className="opds-card__actions">
                        {navigation && (
                          <Button
                            variant="secondary"
                            size="sm"
                            iconRight={<ChevronRight size={15} />}
                            onClick={() => openSection(entry)}
                          >
                            Abrir sección
                          </Button>
                        )}
                        {!navigation &&
                          entry.acquisitions.map((acquisition) => {
                            const key = acquisitionKey(entry, acquisition);
                            const state = downloads[key];
                            const busy = state?.status === 'downloading' || state?.status === 'importing';
                            return (
                              <Button
                                key={key}
                                variant="primary"
                                size="sm"
                                icon={<Download size={15} />}
                                loading={busy}
                                onClick={() => void handleDownload(entry, acquisition)}
                              >
                                Descargar {acquisitionLabel(acquisition)}
                              </Button>
                            );
                          })}
                        {!navigation && entry.acquisitions.length === 0 && entry.unsupportedTypes.length > 0 && (
                          <p className="opds-card__unsupported">
                            Formato no admitido ({entry.unsupportedTypes.join(', ')}). Solo se descargan EPUB y
                            PDF.
                          </p>
                        )}
                        {!navigation && entry.acquisitions.length === 0 && entry.unsupportedTypes.length === 0 && (
                          <p className="opds-card__unsupported">Esta publicación no tiene enlaces de descarga.</p>
                        )}
                      </div>
                      {!navigation &&
                        entry.acquisitions.map((acquisition) => {
                          const key = acquisitionKey(entry, acquisition);
                          const state = downloads[key];
                          if (!state) return null;
                          return (
                            <div
                              key={key}
                              className={cn('opds-download', `opds-download--${state.status}`)}
                              aria-live="polite"
                            >
                              {state.status === 'downloading' && (
                                <>
                                  <div
                                    className="opds-download__bar"
                                    role="progressbar"
                                    aria-label={`Descarga de ${acquisitionLabel(acquisition)}`}
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-valuenow={state.progress ?? 0}
                                  >
                                    <span
                                      className={cn(
                                        'opds-download__fill',
                                        state.progress == null && 'is-indeterminate',
                                      )}
                                      style={{ width: `${state.progress ?? 40}%` }}
                                    />
                                  </div>
                                  <p className="opds-download__text">
                                    {state.progress != null
                                      ? `Descargando… ${state.progress} %`
                                      : 'Descargando…'}
                                  </p>
                                </>
                              )}
                              {state.status === 'importing' && (
                                <p className="opds-download__text">Descargado. Importando a tu biblioteca…</p>
                              )}
                              {state.status === 'done' && (
                                <>
                                  <p className="opds-download__text">
                                    Añadido a tu biblioteca
                                    {state.bookTitle ? `: «${state.bookTitle}»` : ''}.
                                  </p>
                                  <div className="opds-download__actions">
                                    {state.bookId && (
                                      <Button
                                        variant="primary"
                                        size="sm"
                                        icon={<BookOpen size={15} />}
                                        onClick={() => navigate(ROUTES.reader(state.bookId as string))}
                                      >
                                        Leer
                                      </Button>
                                    )}
                                    {state.bookId && (
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => navigate(ROUTES.book(state.bookId as string))}
                                      >
                                        Ver ficha
                                      </Button>
                                    )}
                                  </div>
                                </>
                              )}
                              {state.status === 'duplicate' && (
                                <p className="opds-download__text">
                                  {state.message ?? 'Este libro ya está en tu biblioteca.'}
                                </p>
                              )}
                              {state.status === 'error' && (
                                <p className="opds-download__text opds-download__text--error" role="alert">
                                  {state.message ?? 'No se pudo descargar este libro.'}
                                </p>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {feed.nextHref && entries.length > 0 && (
            <div className="opds-more">
              <Button variant="secondary" loading={moreLoading} onClick={() => void handleMore()}>
                Más resultados
              </Button>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
