import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CircleAlert,
  Globe,
  LibraryBig,
  LoaderCircle,
  Plus,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { PageHeader } from '@/components/layout/PageHeader';
import { useLibrary } from '@/library/LibraryContext';
import { ROUTES } from '@/navigation/routes';
import type { LibrarySource } from '@/models';
import { createOpdsSource, isOpdsProvider, toOpdsError } from '@/services/sources/opdsSources';
import { readOpenCatalogParams } from '@/services/sharedLibrary';
import { opdsClient, opdsErrorTitle, type OpdsFeed } from '@/opds';
import { normalizeCatalogUrl } from '@/opds/opdsParser';

interface BookCount {
  count: number;
  /** true si se dejó de contar antes de terminar (hay más libros). */
  approximate: boolean;
}

type OpenState =
  | { kind: 'loading' }
  | { kind: 'invalid'; message: string }
  | { kind: 'error'; title: string; message: string }
  | { kind: 'ready'; feed: OpdsFeed; count: BookCount | null }
  | { kind: 'already'; source: LibrarySource };

const MAX_COUNT_PAGES = 5;

function publicationCount(feed: OpdsFeed): number {
  return feed.entries.filter((entry) => !entry.isNavigation).length;
}

/**
 * Cuenta los libros del catálogo: si el feed ya trae publicaciones las cuenta
 * (siguiendo `next` unas páginas); si es de navegación, entra en «Todos los
 * libros» o en la primera sección de publicaciones. Devuelve null si no se
 * puede averiguar sin fallar.
 */
async function estimateBookCount(feed: OpdsFeed): Promise<BookCount | null> {
  try {
    let total = publicationCount(feed);
    let next = feed.nextHref;
    let pages = 0;
    if (total > 0 || !feed.entries.some((entry) => entry.isNavigation && entry.navigationUrl)) {
      if (total === 0 && !next) return null;
      while (next && pages < MAX_COUNT_PAGES) {
        const page = await opdsClient.fetchFeed(next);
        total += publicationCount(page);
        next = page.nextHref;
        pages += 1;
        if (page.entries.length === 0) break;
      }
      return { count: total, approximate: Boolean(next) };
    }
    const sections = feed.entries.filter((entry) => entry.isNavigation && entry.navigationUrl);
    const preferred =
      sections.find((entry) => /todos los libros/i.test(entry.title)) ??
      sections.find((entry) =>
        entry.links.some((link) => link.href === entry.navigationUrl && (link.type ?? '').includes('acquisition')),
      );
    if (!preferred?.navigationUrl) return null;
    let page = await opdsClient.fetchFeed(preferred.navigationUrl);
    total = publicationCount(page);
    next = page.nextHref;
    pages = 1;
    while (next && pages < MAX_COUNT_PAGES) {
      page = await opdsClient.fetchFeed(next);
      total += publicationCount(page);
      next = page.nextHref;
      pages += 1;
      if (page.entries.length === 0) break;
    }
    return { count: total, approximate: Boolean(next) };
  } catch {
    return null;
  }
}

function describeCount(count: BookCount | null): string | null {
  if (!count) return null;
  const label = count.count === 1 ? '1 libro' : `${count.count} libros`;
  return count.approximate ? `Más de ${count.count} ${count.count === 1 ? 'libro' : 'libros'}` : label;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function sameCatalog(source: LibrarySource, targetUrl: string): boolean {
  if (!isOpdsProvider(source.provider) || !source.rootUrl) return false;
  try {
    return normalizeCatalogUrl(source.rootUrl) === targetUrl;
  } catch {
    return false;
  }
}

/**
 * Pantalla del enlace profundo `#/abrir-catalogo?url=…&nombre=…`: comprueba
 * que la dirección es un catálogo OPDS real y ofrece añadirlo como fuente.
 */
export function OpenCatalogScreen() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { sources, reload } = useLibrary();
  const params = useMemo(() => readOpenCatalogParams(searchParams), [searchParams]);
  const [state, setState] = useState<OpenState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);

  const existing = useMemo(() => {
    if (!params.url) return undefined;
    return sources.find((source) => sameCatalog(source, params.url as string));
  }, [sources, params.url]);

  useEffect(() => {
    if (!params.url) {
      setState({ kind: 'invalid', message: params.error ?? 'El enlace no trae la dirección de ninguna biblioteca.' });
      return;
    }
    if (existing) {
      setState({ kind: 'already', source: existing });
      return;
    }
    let cancelled = false;
    setState({ kind: 'loading' });
    const targetUrl = params.url;
    void (async () => {
      try {
        const feed = await opdsClient.fetchFeed(targetUrl);
        if (cancelled) return;
        const count = await estimateBookCount(feed);
        if (cancelled) return;
        setState({ kind: 'ready', feed, count });
      } catch (error) {
        if (cancelled) return;
        const opdsError = toOpdsError(error);
        setState({ kind: 'error', title: opdsErrorTitle(opdsError), message: opdsError.message });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [params.url, params.error, existing, attempt]);

  const handleAdd = async () => {
    if (adding || !params.url || state.kind !== 'ready') return;
    setAdding(true);
    try {
      const source = await createOpdsSource({ provider: 'opds', url: params.url, name: params.name });
      await reload();
      toast('Biblioteca añadida a tus fuentes.', { tone: 'success' });
      navigate(ROUTES.sourceBrowser(source.id));
    } catch (error) {
      const opdsError = toOpdsError(error);
      setAdding(false);
      setState({ kind: 'error', title: opdsErrorTitle(opdsError), message: opdsError.message });
    }
  };

  const goBack = () => navigate(ROUTES.library);
  const urlBox = params.url ? <code className="open-catalog__url">{params.url}</code> : null;

  let card: ReactNode;
  if (state.kind === 'invalid') {
    card = (
      <section className="open-catalog__card" role="alert">
        <span className="open-catalog__icon open-catalog__icon--error" aria-hidden="true">
          <ShieldAlert size={26} />
        </span>
        <p className="open-catalog__eyebrow">Biblioteca compartida</p>
        <h1 className="open-catalog__title">El enlace no abre ninguna biblioteca</h1>
        <p className="open-catalog__text">{state.message}</p>
        {urlBox}
        <p className="open-catalog__hint">
          Un enlace válido tiene esta forma: <code>#/abrir-catalogo?url=https%3A%2F%2F…%2Fopds%2Fcatalog.xml</code>. Lo
          genera el botón «Abrir en Pliego» de la página de una biblioteca compartida.
        </p>
        <div className="open-catalog__actions">
          <Button variant="primary" icon={<ArrowLeft size={16} />} onClick={goBack}>
            Volver a la biblioteca
          </Button>
        </div>
      </section>
    );
  } else if (state.kind === 'loading') {
    card = (
      <section className="open-catalog__card" role="status" aria-live="polite">
        <span className="open-catalog__icon" aria-hidden="true">
          <Globe size={26} />
        </span>
        <p className="open-catalog__eyebrow">Biblioteca compartida</p>
        <h1 className="open-catalog__title">{params.name?.trim() || 'Abriendo la biblioteca…'}</h1>
        <p className="open-catalog__loading">
          <LoaderCircle size={16} className="open-catalog__spinner" aria-hidden="true" />
          Comprobando que la dirección es un catálogo OPDS…
        </p>
        {urlBox}
      </section>
    );
  } else if (state.kind === 'error') {
    card = (
      <section className="open-catalog__card" role="alert">
        <span className="open-catalog__icon open-catalog__icon--error" aria-hidden="true">
          <CircleAlert size={26} />
        </span>
        <p className="open-catalog__eyebrow">Biblioteca compartida</p>
        <h1 className="open-catalog__title">{state.title}</h1>
        <p className="open-catalog__text">{state.message}</p>
        {urlBox}
        <div className="open-catalog__actions">
          <Button variant="primary" icon={<RotateCcw size={16} />} onClick={() => setAttempt((value) => value + 1)}>
            Reintentar
          </Button>
          <Button variant="secondary" icon={<ArrowLeft size={16} />} onClick={goBack}>
            Volver a la biblioteca
          </Button>
        </div>
        <p className="open-catalog__hint">
          Comprueba que la biblioteca sigue publicada y que la dirección apunta al catálogo (termina en{' '}
          <code>opds/catalog.xml</code>).
        </p>
      </section>
    );
  } else if (state.kind === 'already') {
    card = (
      <section className="open-catalog__card" role="status">
        <span className="open-catalog__icon" aria-hidden="true">
          <LibraryBig size={26} />
        </span>
        <p className="open-catalog__eyebrow">Biblioteca compartida</p>
        <h1 className="open-catalog__title">{state.source.displayName}</h1>
        <p className="open-catalog__text">
          <strong>Ya tienes esta biblioteca añadida</strong> en Fuentes como catálogo OPDS. No hace falta añadirla otra
          vez: puedes entrar directamente a explorarla y descargar sus libros.
        </p>
        <div className="open-catalog__badges">
          <Badge tone="success">Ya añadida</Badge>
          {state.source.catalogVersion && <Badge tone="outline">Catálogo OPDS {state.source.catalogVersion}</Badge>}
          <Badge tone="neutral">{hostOf(params.url ?? state.source.rootUrl ?? '')}</Badge>
        </div>
        {urlBox}
        <div className="open-catalog__actions">
          <Button variant="primary" icon={<LibraryBig size={16} />} onClick={() => navigate(ROUTES.sourceBrowser(state.source.id))}>
            Ver esta biblioteca
          </Button>
          <Button variant="secondary" icon={<ArrowLeft size={16} />} onClick={goBack}>
            Volver a la biblioteca
          </Button>
        </div>
      </section>
    );
  } else {
    const countLabel = describeCount(state.count);
    card = (
      <section className="open-catalog__card" aria-live="polite">
        <span className="open-catalog__icon" aria-hidden="true">
          <Globe size={26} />
        </span>
        <p className="open-catalog__eyebrow">Biblioteca compartida</p>
        <h1 className="open-catalog__title">{state.feed.title}</h1>
        {state.feed.subtitle && <p className="open-catalog__text">{state.feed.subtitle}</p>}
        <div className="open-catalog__badges">
          <Badge tone="accent">Catálogo OPDS {state.feed.version}</Badge>
          {countLabel && <Badge tone="outline">{countLabel}</Badge>}
          <Badge tone="neutral">{hostOf(params.url ?? '')}</Badge>
        </div>
        {urlBox}
        <p className="open-catalog__text">
          Es un catálogo OPDS válido. Añádelo a Fuentes para explorarlo, descargar sus libros y abrirlos en el lector.
        </p>
        <div className="open-catalog__actions">
          <Button
            variant="primary"
            size="lg"
            icon={<Plus size={18} />}
            loading={adding}
            onClick={() => void handleAdd()}
          >
            Añadir esta biblioteca
          </Button>
          <Button variant="secondary" icon={<ArrowLeft size={16} />} onClick={goBack}>
            Volver a la biblioteca
          </Button>
        </div>
        <p className="open-catalog__hint">
          Se guardará en Fuentes como fuente OPDS con la dirección de este catálogo. Podrás quitarla cuando quieras sin
          afectar a tus libros.
        </p>
      </section>
    );
  }

  return (
    <div className="open-catalog">
      <PageHeader
        eyebrow="Enlace compartido"
        title="Abrir biblioteca compartida"
        subtitle="Comprobamos la dirección y, si es un catálogo OPDS, puedes añadirla a Fuentes para explorarla y descargar sus libros."
      />
      <div className="open-catalog__wrap">{card}</div>
    </div>
  );
}
