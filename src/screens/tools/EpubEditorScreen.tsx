import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type ReactNode,
} from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bold,
  CheckCircle2,
  CircleAlert,
  Eraser,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  LoaderCircle,
  PencilLine,
  Pilcrow,
  Redo2,
  Save,
  Strikethrough,
  Underline,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { EmptyState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { PageHeader } from '@/components/layout/PageHeader';
import { BookCover } from '@/components/book/BookCover';
import { useLibrary } from '@/library/LibraryContext';
import { ROUTES } from '@/navigation/routes';
import { filesRepository } from '@/storage/repositories';
import {
  EpubEditError,
  dirnameOf,
  imageTypeForFile,
  imagesDirectoryFor,
  openEditableEpub,
  planImagePath,
  prepareChapterHtmlForEditing,
  rebuildEditedEpub,
  relativeZipPath,
  saveEditedVersion,
  type EditableChapter,
  type EditableEpub,
  type NewImageInput,
} from '@/services/tools/epubEditor';
import { formatBytes } from '@/utils/format';
import { cn } from '@/utils/cn';

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'FIGURE',
  'PRE',
  'SECTION',
  'ARTICLE',
  'TD',
  'TH',
]);

const IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/bmp';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function closestBlock(node: Node | null, root: HTMLElement): HTMLElement | null {
  let current: Node | null = node;
  while (current && current !== root) {
    if (current.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has((current as HTMLElement).tagName)) {
      return current as HTMLElement;
    }
    current = current.parentNode;
  }
  return null;
}

function rangeInside(root: HTMLElement): Range | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  return range;
}

interface MarksState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  ul: boolean;
  ol: boolean;
  h2: boolean;
  h3: boolean;
}

const EMPTY_MARKS: MarksState = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  ul: false,
  ol: false,
  h2: false,
  h3: false,
};

function ToolButton({
  label,
  icon,
  active,
  onClick,
  testId,
}: {
  label: string;
  icon: ReactNode;
  active?: boolean;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <IconButton
      label={label}
      variant="ghost"
      size="sm"
      active={active}
      aria-pressed={active}
      data-testid={testId}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {icon}
    </IconButton>
  );
}

// ------------------------------------------------------------------ lista ---

function EpubPicker() {
  const navigate = useNavigate();
  const { books, authorsById, status } = useLibrary();

  const eligible = useMemo(
    () => books.filter((book) => book.format === 'epub' && !book.isDemo && Boolean(book.fileRef)),
    [books],
  );
  const excluded = useMemo(
    () => books.filter((book) => !(book.format === 'epub' && !book.isDemo && Boolean(book.fileRef))),
    [books],
  );

  return (
    <div className="editor-picker" data-testid="editor-picker">
      <PageHeader
        eyebrow="Herramientas"
        title="Editar un libro"
        subtitle="Elige un EPUB de tu biblioteca para corregir su texto, añadir párrafos o insertar imágenes."
        actions={
          <Link to={ROUTES.tools} className="btn btn--ghost btn--md">
            <ArrowLeft size={17} aria-hidden="true" />
            <span className="btn__label">Volver a Herramientas</span>
          </Link>
        }
      />

      <div className="editor-picker__note">
        <PencilLine size={18} aria-hidden="true" />
        <p>
          Solo se pueden editar libros <strong>EPUB reales</strong> de tu biblioteca. Al guardar se crea una versión editada
          nueva y el libro original se conserva intacto. Los PDF, los cómics y los libros de demostración no se editan.
        </p>
      </div>

      {status === 'loading' ? (
        <div className="editor-loading" role="status">
          <LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando tu biblioteca…
        </div>
      ) : eligible.length === 0 ? (
        <EmptyState
          icon={<PencilLine size={26} />}
          title="No hay libros EPUB para editar"
          text={
            excluded.length > 0
              ? 'Tu biblioteca tiene libros, pero ninguno es un EPUB real editable (los PDF, cómics y libros de demostración no se pueden editar). Añade un EPUB desde la biblioteca y vuelve aquí.'
              : 'Añade algún EPUB a tu biblioteca y vuelve aquí para editarlo.'
          }
          actions={
            <>
              <Button variant="primary" icon={<Upload size={17} />} onClick={() => navigate(ROUTES.library)}>
                Ir a la biblioteca
              </Button>
              <Button variant="ghost" icon={<ArrowLeft size={17} />} onClick={() => navigate(ROUTES.tools)}>
                Volver a Herramientas
              </Button>
            </>
          }
        />
      ) : (
        <ul className="editor-pick-list" data-testid="editor-pick-list">
          {eligible.map((book) => {
            const author = book.authorIds.map((id) => authorsById[id]?.name).filter(Boolean).join(', ');
            return (
              <li key={book.id}>
                <button
                  type="button"
                  className="editor-pick"
                  data-testid="editor-pick-book"
                  data-book-id={book.id}
                  onClick={() => navigate(ROUTES.toolsEditorBook(book.id))}
                >
                  <BookCover book={book} authorLine={author || undefined} className="editor-pick__cover" />
                  <span className="editor-pick__body">
                    <span className="editor-pick__title">{book.title}</span>
                    {author && <span className="editor-pick__author">{author}</span>}
                    <span className="editor-pick__meta">
                      <Badge tone="accent">EPUB</Badge>
                      {typeof book.fileSize === 'number' && <span>{formatBytes(book.fileSize)}</span>}
                      {book.editedFromId && <Badge tone="brass">Versión editada</Badge>}
                    </span>
                  </span>
                  <span className="editor-pick__cta">
                    <PencilLine size={17} aria-hidden="true" /> Editar
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ----------------------------------------------------------------- editor ---

function EpubEditor({ bookId }: { bookId: string }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { books, authorsById, status, reload } = useLibrary();
  const book = useMemo(() => books.find((item) => item.id === bookId) ?? null, [books, bookId]);

  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editable, setEditable] = useState<EditableEpub | null>(null);
  const [sourceBytes, setSourceBytes] = useState<Uint8Array | null>(null);
  const [initialDrafts, setInitialDrafts] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [initialTitle, setInitialTitle] = useState('');
  const [title, setTitle] = useState('');
  const [chapterIndex, setChapterIndex] = useState(0);
  const [surfaceVersion, setSurfaceVersion] = useState(0);
  const [newImages, setNewImages] = useState<NewImageInput[]>([]);
  const [marks, setMarks] = useState<MarksState>(EMPTY_MARKS);
  const [editorNotice, setEditorNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [discardIntent, setDiscardIntent] = useState<'stay' | 'exit' | null>(null);

  const [imageOpen, setImageOpen] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageAlt, setImageAlt] = useState('');
  const [imageCaption, setImageCaption] = useState('');
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageBusy, setImageBusy] = useState(false);

  const surfaceRef = useRef<HTMLDivElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const urlsRef = useRef<string[]>([]);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const activeChapterRef = useRef<EditableChapter | null>(null);
  const newImagesRef = useRef<NewImageInput[]>([]);

  newImagesRef.current = newImages;

  const activeChapter = editable?.chapters[chapterIndex] ?? null;
  activeChapterRef.current = activeChapter;

  const dirty = useMemo(() => {
    if (phase !== 'ready' || !editable) return false;
    if (newImages.length > 0) return true;
    if (title.trim() !== initialTitle) return true;
    return editable.chapters.some((chapter) => (drafts[chapter.path] ?? '') !== initialDrafts[chapter.path]);
  }, [drafts, editable, initialDrafts, initialTitle, newImages.length, phase, title]);

  // El contenido del capítulo se monta una sola vez por capítulo (y al descartar).
  // No se usa dangerouslySetInnerHTML con estado para no mover el cursor al escribir.
  useLayoutEffect(() => {
    if (phase !== 'ready') return;
    const surface = surfaceRef.current;
    const chapter = editable?.chapters[chapterIndex];
    if (!surface || !chapter) return;
    surface.innerHTML = drafts[chapter.path] ?? '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, chapterIndex, surfaceVersion, editable]);

  // Libera las URLs de objeto de las imágenes al salir.
  useEffect(
    () => () => {
      for (const url of urlsRef.current) URL.revokeObjectURL(url);
      urlsRef.current = [];
    },
    [],
  );

  // Carga del EPUB y creación de los borradores editables.
  useEffect(() => {
    if (!bookId) return;
    if (status === 'loading') return;
    let cancelled = false;
    const load = async () => {
      if (!book) {
        setPhase('error');
        setLoadError('Este libro ya no está en tu biblioteca.');
        return;
      }
      if (book.format !== 'epub' || book.isDemo || !book.fileRef) {
        setPhase('error');
        setLoadError(
          'Solo se pueden editar libros EPUB reales de tu biblioteca. Los PDF, los cómics y los libros de demostración no se pueden editar.',
        );
        return;
      }
      setPhase('loading');
      setLoadError(null);
      try {
        const file = await filesRepository.get(book.fileRef);
        if (!file) throw new EpubEditError('No se encontró el archivo EPUB en tu biblioteca. Vuelve a añadir el libro.');
        const bytes = new Uint8Array(await file.blob.arrayBuffer());
        const opened = await openEditableEpub(bytes, book.title);
        if (cancelled) return;
        if (opened.chapters.length === 0) throw new EpubEditError('Este EPUB no tiene capítulos de texto que se puedan editar.');
        const urls: Record<string, string> = {};
        for (const image of opened.images) {
          const url = URL.createObjectURL(new Blob([image.data as BlobPart], { type: image.mediaType }));
          urls[image.path] = url;
          urlsRef.current.push(url);
        }
        const initial: Record<string, string> = {};
        for (const chapter of opened.chapters) {
          initial[chapter.path] = prepareChapterHtmlForEditing(chapter.bodyHtml, chapter.path, urls);
        }
        const baseTitle = opened.title || book.title;
        setSourceBytes(bytes);
        setEditable(opened);
        setInitialDrafts(initial);
        setDrafts(initial);
        setInitialTitle(baseTitle);
        setTitle(baseTitle);
        setChapterIndex(0);
        setNewImages([]);
        setSurfaceVersion((value) => value + 1);
        setPhase('ready');
      } catch (cause) {
        if (cancelled) return;
        setPhase('error');
        setLoadError(cause instanceof Error ? cause.message : 'No se pudo abrir el EPUB.');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
    // Solo se recarga si cambia el libro o el estado de la biblioteca al abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId, status, book?.id, book?.fileRef, book?.format, book?.isDemo]);

  // Aviso del navegador si se cierra con cambios sin guardar.
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const updateMarks = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface || !rangeInside(surface)) return;
    const state = (command: string) => {
      try {
        return document.queryCommandState(command);
      } catch {
        return false;
      }
    };
    let block = '';
    try {
      block = String(document.queryCommandValue('formatBlock') || '')
        .toLowerCase()
        .replace(/[<>]/g, '');
    } catch {
      block = '';
    }
    setMarks({
      bold: state('bold'),
      italic: state('italic'),
      underline: state('underline'),
      strike: state('strikeThrough'),
      ul: state('insertUnorderedList'),
      ol: state('insertOrderedList'),
      h2: block === 'h2',
      h3: block === 'h3',
    });
  }, []);

  // Recuerda la última selección dentro del editor para insertar imágenes.
  useEffect(() => {
    if (phase !== 'ready') return;
    const onSelectionChange = () => {
      const surface = surfaceRef.current;
      if (!surface) return;
      const range = rangeInside(surface);
      if (range) {
        savedRangeRef.current = range.cloneRange();
        updateMarks();
      }
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [phase, updateMarks]);

  const syncDraft = useCallback(() => {
    const surface = surfaceRef.current;
    const chapter = activeChapterRef.current;
    if (!surface || !chapter) return;
    const html = surface.innerHTML;
    setDrafts((previous) => (previous[chapter.path] === html ? previous : { ...previous, [chapter.path]: html }));
  }, []);

  const rememberSelection = (surface: HTMLElement) => {
    const range = rangeInside(surface);
    if (range) savedRangeRef.current = range.cloneRange();
  };

  const restoreSelection = (surface: HTMLElement) => {
    const selection = window.getSelection();
    if (!selection) return;
    const saved = savedRangeRef.current;
    if (saved && surface.contains(saved.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(saved);
    }
  };

  const runCommand = (command: string, value?: string) => {
    const surface = surfaceRef.current;
    if (!surface) return;
    surface.focus({ preventScroll: true });
    restoreSelection(surface);
    let ok = false;
    try {
      ok = document.execCommand(command, false, value);
    } catch {
      ok = false;
    }
    if (!ok) {
      setEditorNotice('Tu navegador no ha permitido esta acción de formato.');
      return;
    }
    setEditorNotice(null);
    rememberSelection(surface);
    syncDraft();
    updateMarks();
  };

  const toggleBlock = (tag: 'h2' | 'h3') => {
    const surface = surfaceRef.current;
    if (!surface) return;
    surface.focus({ preventScroll: true });
    restoreSelection(surface);
    let current = '';
    try {
      current = String(document.queryCommandValue('formatBlock') || '')
        .toLowerCase()
        .replace(/[<>]/g, '');
    } catch {
      current = '';
    }
    const next = current === tag ? 'p' : tag;
    runCommand('formatBlock', `<${next}>`);
  };

  const handleDelete = () => {
    const surface = surfaceRef.current;
    if (!surface) return;
    surface.focus({ preventScroll: true });
    restoreSelection(surface);
    const selection = window.getSelection();
    const range = rangeInside(surface);
    if (!selection || !range) return;
    if (!range.collapsed) {
      runCommand('delete');
      return;
    }
    const block = closestBlock(range.startContainer, surface);
    if (!block) {
      const whole = document.createRange();
      whole.selectNodeContents(surface);
      selection.removeAllRanges();
      selection.addRange(whole);
      try {
        document.execCommand('delete');
      } catch {
        surface.innerHTML = '';
      }
      if (!surface.firstElementChild) surface.innerHTML = '<p><br></p>';
      syncDraft();
      return;
    }
    const next = block.nextElementSibling as HTMLElement | null;
    const previous = block.previousElementSibling as HTMLElement | null;
    block.remove();
    let target: HTMLElement | null = next ?? previous;
    if (!target) {
      surface.innerHTML = '<p><br></p>';
      target = surface.firstElementChild as HTMLElement | null;
    }
    const caret = document.createRange();
    if (target) {
      caret.selectNodeContents(target);
      caret.collapse(true);
    } else {
      caret.selectNodeContents(surface);
      caret.collapse(true);
    }
    selection.removeAllRanges();
    selection.addRange(caret);
    savedRangeRef.current = caret.cloneRange();
    setEditorNotice(null);
    syncDraft();
    updateMarks();
  };

  const insertParagraph = () => {
    const surface = surfaceRef.current;
    if (!surface) return;
    surface.focus({ preventScroll: true });
    restoreSelection(surface);
    const selection = window.getSelection();
    const range = rangeInside(surface);
    if (!selection || !range) return;
    const block = closestBlock(range.startContainer, surface);
    const tag = block?.tagName === 'LI' ? 'li' : 'p';
    const element = document.createElement(tag);
    element.appendChild(document.createElement('br'));
    if (block && block !== surface && block.parentElement) {
      block.parentElement.insertBefore(element, block.nextSibling);
    } else {
      surface.appendChild(element);
    }
    const caret = document.createRange();
    caret.setStart(element, 0);
    caret.collapse(true);
    selection.removeAllRanges();
    selection.addRange(caret);
    savedRangeRef.current = caret.cloneRange();
    setEditorNotice(null);
    syncDraft();
  };

  const handlePaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain');
    if (!text) return;
    try {
      document.execCommand('insertText', false, text);
    } catch {
      // Si el navegador no permite insertText, se inserta como texto plano manualmente.
      const selection = window.getSelection();
      const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      if (range && surfaceRef.current?.contains(range.commonAncestorContainer)) {
        range.deleteContents();
        const node = document.createTextNode(text);
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }
    window.setTimeout(syncDraft, 0);
  };

  // ------------------------------------------------ imagen en el capítulo ---

  const releasePreview = (url: string | null) => {
    if (!url) return;
    URL.revokeObjectURL(url);
    urlsRef.current = urlsRef.current.filter((item) => item !== url);
  };

  const resetImageDialog = (revoke: boolean) => {
    if (revoke) releasePreview(imagePreview);
    setImageFile(null);
    setImagePreview(null);
    setImageAlt('');
    setImageCaption('');
    setImageError(null);
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const openImageDialog = () => {
    resetImageDialog(true);
    setImageOpen(true);
  };

  const closeImageDialog = () => {
    if (imageBusy) return;
    resetImageDialog(true);
    setImageOpen(false);
  };

  const chooseImageFile = (file: File | null) => {
    if (!file) return;
    const type = imageTypeForFile(file);
    if (!type) {
      setImageError('Formato de imagen no admitido. Usa PNG, JPG, GIF, WebP, SVG o BMP.');
      return;
    }
    releasePreview(imagePreview);
    const url = URL.createObjectURL(file);
    urlsRef.current.push(url);
    setImageFile(file);
    setImagePreview(url);
    setImageError(null);
  };

  const handleInsertImage = async () => {
    const surface = surfaceRef.current;
    const chapter = activeChapterRef.current;
    if (!surface || !chapter || !editable) return;
    if (!imageFile) {
      setImageError('Elige una imagen de tu dispositivo.');
      return;
    }
    const type = imageTypeForFile(imageFile);
    if (!type) {
      setImageError('Formato de imagen no admitido. Usa PNG, JPG, GIF, WebP, SVG o BMP.');
      return;
    }
    const alt = imageAlt.trim();
    if (!alt) {
      setImageError('Escribe un texto alternativo para la imagen.');
      return;
    }
    setImageBusy(true);
    try {
      const data = new Uint8Array(await imageFile.arrayBuffer());
      const imagesDir = imagesDirectoryFor(editable);
      const taken = [...editable.imagePaths, ...newImagesRef.current.map((image) => image.path)];
      const zipPath = planImagePath(imagesDir, imageFile.name, type.extension, taken);
      const relative = relativeZipPath(dirnameOf(chapter.path), zipPath);
      const url = imagePreview ?? URL.createObjectURL(new Blob([data], { type: type.mediaType }));
      const caption = imageCaption.trim();
      const figure =
        `<figure class="pliego-figure"><img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" data-pliego-src="${escapeHtml(relative)}">` +
        (caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : '') +
        '</figure><p><br></p>';

      surface.focus({ preventScroll: true });
      const selection = window.getSelection();
      const saved = savedRangeRef.current;
      let range: Range;
      if (saved && surface.contains(saved.commonAncestorContainer)) {
        range = saved.cloneRange();
      } else {
        range = document.createRange();
        range.selectNodeContents(surface);
        range.collapse(false);
      }
      selection?.removeAllRanges();
      selection?.addRange(range);
      let inserted = false;
      try {
        inserted = document.execCommand('insertHTML', false, figure);
      } catch {
        inserted = false;
      }
      if (!inserted) {
        const fragment = range.createContextualFragment(figure);
        const last = fragment.lastChild;
        range.deleteContents();
        range.insertNode(fragment);
        if (last) {
          const after = document.createRange();
          after.setStartAfter(last);
          after.collapse(true);
          selection?.removeAllRanges();
          selection?.addRange(after);
        }
      }
      setNewImages((previous) => [...previous, { path: zipPath, mediaType: type.mediaType, data }]);
      rememberSelection(surface);
      syncDraft();
      // La URL de vista previa se conserva: ahora es la src de la imagen insertada.
      resetImageDialog(false);
      setImageOpen(false);
      setEditorNotice(null);
      toast(`Imagen insertada en «${chapter.title}».`, { tone: 'success' });
    } catch (cause) {
      setImageError(cause instanceof Error ? cause.message : 'No se pudo insertar la imagen.');
    } finally {
      setImageBusy(false);
    }
  };

  // ------------------------------------------------------- descartar/guardar ---

  const discardChanges = () => {
    setDrafts(initialDrafts);
    setNewImages([]);
    setTitle(initialTitle);
    setSaveError(null);
    setEditorNotice(null);
    setSurfaceVersion((value) => value + 1);
    savedRangeRef.current = null;
  };

  const handleBack = () => {
    if (dirty) {
      setDiscardIntent('exit');
      return;
    }
    navigate(ROUTES.toolsEditor);
  };

  const handleSave = async () => {
    if (!editable || !book || !sourceBytes || saving) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setSaveError('El título de la versión no puede quedar vacío.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const editedChapters = editable.chapters
        .filter((chapter) => (drafts[chapter.path] ?? '') !== initialDrafts[chapter.path])
        .map((chapter) => ({ path: chapter.path, bodyHtml: drafts[chapter.path] ?? '' }));
      const titleChanged = trimmedTitle !== initialTitle;
      const rebuilt = await rebuildEditedEpub({
        original: sourceBytes,
        editedChapters,
        newImages: newImages.map((image) => ({ ...image })),
        title: titleChanged ? trimmedTitle : undefined,
      });
      const saved = await saveEditedVersion({
        originalBook: book,
        data: rebuilt.data,
        title: titleChanged ? trimmedTitle : undefined,
      });
      await reload();
      toast(
        `Versión editada guardada: «${saved.title}». El original «${book.title}» sigue intacto.`,
        { tone: 'success' },
      );
      navigate(ROUTES.book(saved.id));
    } catch (cause) {
      if (cause instanceof EpubEditError) setSaveError(cause.message);
      else setSaveError(cause instanceof Error ? cause.message : 'No se pudo guardar la versión editada.');
    } finally {
      setSaving(false);
    }
  };

  // ---------------------------------------------------------------- render ---

  if (phase === 'error') {
    return (
      <div className="editor-screen" data-testid="editor-screen">
        <PageHeader eyebrow="Herramientas" title="Editar un libro" subtitle="Edición local de libros EPUB." />
        <EmptyState
          icon={<CircleAlert size={26} />}
          title="No se puede editar este libro"
          text={loadError ?? 'Este libro no está disponible para editar.'}
          actions={
            <>
              <Button variant="primary" icon={<ArrowLeft size={17} />} onClick={() => navigate(ROUTES.toolsEditor)}>
                Elegir otro EPUB
              </Button>
              <Button variant="ghost" onClick={() => navigate(ROUTES.tools)}>
                Volver a Herramientas
              </Button>
            </>
          }
        />
      </div>
    );
  }

  if (phase === 'loading' || !editable || !book) {
    return (
      <div className="editor-screen" data-testid="editor-screen">
        <PageHeader eyebrow="Herramientas" title="Editar un libro" subtitle="Abriendo el EPUB…" />
        <div className="editor-loading" role="status" data-testid="editor-loading">
          <LoaderCircle size={20} className="spin" aria-hidden="true" />
          <span>Abriendo «{book?.title ?? 'el libro'}»…</span>
        </div>
      </div>
    );
  }

  const chapter = activeChapter ?? editable.chapters[0];
  const chapterDraft = drafts[chapter.path] ?? initialDrafts[chapter.path] ?? '';
  const chapterDirty = chapterDraft !== initialDrafts[chapter.path];
  const editedCount = editable.chapters.filter((item) => (drafts[item.path] ?? '') !== initialDrafts[item.path]).length;
  const author = book.authorIds.map((id) => authorsById[id]?.name).filter(Boolean).join(', ');

  return (
    <div className="editor-screen" data-testid="editor-screen">
      <div className="editor-head">
        <div className="editor-head__title">
          <button type="button" className="editor-back" onClick={handleBack} data-testid="editor-back">
            <ArrowLeft size={17} aria-hidden="true" />
            <span>Herramientas</span>
          </button>
          <h1 className="editor-head__book">{book.title}</h1>
          <p className="editor-head__meta">
            {author ? `${author} · ` : ''}
            EPUB · {editable.chapters.length} {editable.chapters.length === 1 ? 'capítulo' : 'capítulos'}
            {editedCount > 0 ? ` · ${editedCount} ${editedCount === 1 ? 'capítulo modificado' : 'capítulos modificados'}` : ''}
            {newImages.length > 0 ? ` · ${newImages.length} ${newImages.length === 1 ? 'imagen nueva' : 'imágenes nuevas'}` : ''}
          </p>
        </div>
        <div className="editor-head__actions">
          {dirty && (
            <span className="editor-dirty" data-testid="editor-dirty" role="status">
              <span className="editor-dirty__dot" aria-hidden="true" />
              Cambios sin guardar
            </span>
          )}
          <Button
            variant="ghost"
            icon={<Eraser size={16} />}
            onClick={() => setDiscardIntent('stay')}
            disabled={!dirty || saving}
            data-testid="editor-discard"
          >
            Descartar cambios
          </Button>
          <Button
            variant="primary"
            icon={saving ? undefined : <Save size={17} />}
            loading={saving}
            onClick={() => void handleSave()}
            disabled={!dirty || saving}
            data-testid="editor-save"
          >
            {saving ? 'Guardando versión…' : 'Guardar versión'}
          </Button>
        </div>
      </div>

      <div className="editor-layout">
        <aside className="editor-side" aria-label="Capítulos y título de la versión">
          <div className="editor-side__block">
            <label className="editor-side__label" htmlFor="editor-title">
              Título de la versión
            </label>
            <input
              id="editor-title"
              className="editor-title-input"
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Título del libro editado"
              data-testid="editor-title-input"
              maxLength={200}
            />
            <p className="editor-side__hint">
              El original conserva su título. Si cambias este campo, la versión editada se guarda con el nuevo.
            </p>
          </div>

          <div className="editor-side__block editor-side__block--chapters">
            <h2 className="editor-side__label">
              Capítulos <span className="editor-side__count">{editable.chapters.length}</span>
            </h2>
            <ol className="editor-chapters" data-testid="editor-chapters">
              {editable.chapters.map((item, index) => {
                const isEdited = (drafts[item.path] ?? '') !== initialDrafts[item.path];
                return (
                  <li key={item.path}>
                    <button
                      type="button"
                      className={cn('editor-chapter', index === chapterIndex && 'is-active', isEdited && 'is-edited')}
                      aria-current={index === chapterIndex ? 'true' : undefined}
                      data-testid={`editor-chapter-${index}`}
                      onClick={() => {
                        setChapterIndex(index);
                        setEditorNotice(null);
                        savedRangeRef.current = null;
                      }}
                    >
                      <span className="editor-chapter__index">{index + 1}</span>
                      <span className="editor-chapter__name">{item.title || `Capítulo ${index + 1}`}</span>
                      {isEdited && <span className="editor-chapter__dot" title="Capítulo modificado" aria-label="Capítulo modificado" />}
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        </aside>

        <section className="editor-main" aria-label={`Editor de ${chapter.title}`}>
          <div className="editor-chapter-bar">
            <div>
              <span className="editor-chapter-bar__eyebrow">Capítulo {chapterIndex + 1}</span>
              <h2 className="editor-chapter-bar__title">{chapter.title || `Capítulo ${chapterIndex + 1}`}</h2>
            </div>
            {chapterDirty && <Badge tone="warning">Modificado</Badge>}
          </div>

          <div className="editor-toolbar" role="toolbar" aria-label="Formato del texto">
            <div className="editor-toolbar__group">
              <ToolButton label="Negrita" testId="tool-bold" active={marks.bold} icon={<Bold size={17} />} onClick={() => runCommand('bold')} />
              <ToolButton label="Cursiva" testId="tool-italic" active={marks.italic} icon={<Italic size={17} />} onClick={() => runCommand('italic')} />
              <ToolButton label="Subrayado" testId="tool-underline" active={marks.underline} icon={<Underline size={17} />} onClick={() => runCommand('underline')} />
              <ToolButton label="Tachado" testId="tool-strike" active={marks.strike} icon={<Strikethrough size={17} />} onClick={() => runCommand('strikeThrough')} />
            </div>
            <div className="editor-toolbar__group">
              <ToolButton label="Título de sección" testId="tool-h2" active={marks.h2} icon={<Heading2 size={17} />} onClick={() => toggleBlock('h2')} />
              <ToolButton label="Subtítulo" testId="tool-h3" active={marks.h3} icon={<Heading3 size={17} />} onClick={() => toggleBlock('h3')} />
              <ToolButton label="Párrafo normal" testId="tool-paragraph-format" icon={<Pilcrow size={17} />} onClick={() => runCommand('formatBlock', '<p>')} />
            </div>
            <div className="editor-toolbar__group">
              <ToolButton label="Lista con viñetas" testId="tool-ul" active={marks.ul} icon={<List size={17} />} onClick={() => runCommand('insertUnorderedList')} />
              <ToolButton label="Lista numerada" testId="tool-ol" active={marks.ol} icon={<ListOrdered size={17} />} onClick={() => runCommand('insertOrderedList')} />
              <ToolButton label="Insertar párrafo" testId="tool-insert-paragraph" icon={<Pilcrow size={17} />} onClick={insertParagraph} />
            </div>
            <div className="editor-toolbar__group">
              <ToolButton label="Insertar imagen" testId="tool-image" icon={<ImagePlus size={17} />} onClick={openImageDialog} />
              <ToolButton label="Borrar selección o párrafo" testId="tool-delete" icon={<X size={17} />} onClick={handleDelete} />
            </div>
            <div className="editor-toolbar__group">
              <ToolButton label="Deshacer" testId="tool-undo" icon={<Undo2 size={17} />} onClick={() => runCommand('undo')} />
              <ToolButton label="Rehacer" testId="tool-redo" icon={<Redo2 size={17} />} onClick={() => runCommand('redo')} />
            </div>
          </div>

          {editorNotice && (
            <div className="editor-notice" role="status" data-testid="editor-notice">
              <CircleAlert size={16} aria-hidden="true" /> {editorNotice}
            </div>
          )}

          <div className="editor-surface-wrap">
            <div
              key={`${chapter.path}-${surfaceVersion}`}
              ref={surfaceRef}
              className="editor-surface"
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label={`Texto de ${chapter.title || `capítulo ${chapterIndex + 1}`}`}
              spellCheck={false}
              data-testid="editor-surface"
              data-chapter-path={chapter.path}
              onInput={() => {
                syncDraft();
                setSaveError(null);
              }}
              onPaste={handlePaste}
              onKeyUp={updateMarks}
              onMouseUp={updateMarks}
              onBlur={() => syncDraft()}
            />
          </div>

          {saveError && (
            <div className="editor-error" role="alert" data-testid="editor-error">
              <CircleAlert size={18} aria-hidden="true" />
              <div>
                <strong>No se ha guardado la versión editada.</strong>
                <p>{saveError}</p>
                <p className="editor-error__hint">El libro original sigue intacto y tus cambios siguen abiertos aquí.</p>
              </div>
            </div>
          )}

          <p className="editor-foot">
            <CheckCircle2 size={15} aria-hidden="true" /> Se guardará solo lo que cambies: el resto de capítulos, la portada,
            el índice, los estilos y las fuentes del EPUB se conservan tal cual.
          </p>
        </section>
      </div>

      <Dialog
        open={imageOpen}
        onClose={closeImageDialog}
        title="Insertar una imagen"
        description="La imagen se guarda dentro del EPUB y se verá en el lector."
        icon={<ImagePlus size={20} />}
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={closeImageDialog} disabled={imageBusy}>
              Cancelar
            </Button>
            <Button
              variant="primary"
              icon={<ImagePlus size={17} />}
              onClick={() => void handleInsertImage()}
              loading={imageBusy}
              disabled={!imageFile || !imageAlt.trim()}
              data-testid="editor-image-insert"
            >
              Insertar en el capítulo
            </Button>
          </>
        }
      >
        <div className="editor-image-dialog">
          <input
            ref={imageInputRef}
            type="file"
            accept={IMAGE_ACCEPT}
            className="sr-only"
            data-testid="editor-image-input"
            aria-label="Elegir una imagen del dispositivo"
            tabIndex={-1}
            onChange={(event) => {
              chooseImageFile(event.currentTarget.files?.[0] ?? null);
              event.currentTarget.value = '';
            }}
          />
          <div className="editor-image-dialog__pick">
            <Button variant="secondary" icon={<Upload size={17} />} onClick={() => imageInputRef.current?.click()} disabled={imageBusy}>
              {imageFile ? 'Elegir otra imagen' : 'Elegir imagen'}
            </Button>
            {imageFile && (
              <span className="editor-image-dialog__file">
                {imageFile.name} · {formatBytes(imageFile.size)}
              </span>
            )}
          </div>
          {imagePreview && (
            <div className="editor-image-dialog__preview">
              <img src={imagePreview} alt="Vista previa de la imagen" />
            </div>
          )}
          <label className="field">
            <span className="field__label">Texto alternativo (obligatorio)</span>
            <input
              type="text"
              className="input"
              value={imageAlt}
              onChange={(event) => setImageAlt(event.target.value)}
              placeholder="Describe la imagen para quien no puede verla"
              data-testid="editor-image-alt"
              maxLength={200}
            />
          </label>
          <label className="field">
            <span className="field__label">Pie de imagen (opcional)</span>
            <input
              type="text"
              className="input"
              value={imageCaption}
              onChange={(event) => setImageCaption(event.target.value)}
              placeholder="Un pie breve bajo la imagen"
              data-testid="editor-image-caption"
              maxLength={240}
            />
          </label>
          {imageError && (
            <p className="editor-image-dialog__error" role="alert" data-testid="editor-image-error">
              <CircleAlert size={15} aria-hidden="true" /> {imageError}
            </p>
          )}
          <p className="editor-image-dialog__hint">
            Se inserta en la posición donde estuviera el cursor. Formatos admitidos: PNG, JPG, GIF, WebP, SVG y BMP.
          </p>
        </div>
      </Dialog>

      <ConfirmDialog
        open={discardIntent !== null}
        title={discardIntent === 'exit' ? '¿Salir sin guardar?' : '¿Descartar los cambios?'}
        description={
          <>
            <p>Se perderán los cambios que no hayas guardado en esta edición.</p>
            <p>El libro original de tu biblioteca no se modifica.</p>
          </>
        }
        confirmLabel={discardIntent === 'exit' ? 'Salir sin guardar' : 'Descartar cambios'}
        cancelLabel="Seguir editando"
        tone="danger"
        busy={false}
        onConfirm={() => {
          const intent = discardIntent;
          setDiscardIntent(null);
          if (intent === 'exit') navigate(ROUTES.toolsEditor);
          else discardChanges();
        }}
        onClose={() => setDiscardIntent(null)}
      />
    </div>
  );
}

/** Ruta /herramientas/editor (lista) y /herramientas/editor/:bookId (editor). */
export function EpubEditorScreen() {
  const { bookId } = useParams<{ bookId?: string }>();
  if (!bookId) return <EpubPicker />;
  return <EpubEditor key={bookId} bookId={bookId} />;
}
