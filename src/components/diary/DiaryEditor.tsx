import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Bold,
  CircleDot,
  Eraser,
  IndentDecrease,
  IndentIncrease,
  Italic,
  List,
  ListOrdered,
  SquareCheck,
  Strikethrough,
  Underline,
} from 'lucide-react';
import { IconButton } from '@/components/ui/Button';

const MAX_INDENT = 12;
const TAB_SPACES = '\u00a0\u00a0\u00a0\u00a0';
const BLOCK_SELECTOR = 'p,div,li,blockquote,h2,h3';

interface DiaryEditorProps {
  /** HTML inicial ya saneado; el editor es no controlado para no perder el cursor. */
  initialHtml: string;
  onChange: (html: string) => void;
  onBlur?: () => void;
  ariaLabel?: string;
}

/** Ejecuta un comando del navegador sin romper la edición si no existe. */
function exec(command: string, value?: string): boolean {
  try {
    return document.execCommand(command, false, value);
  } catch {
    return false;
  }
}

/** Bloque (párrafo, elemento de lista, cita…) donde está el cursor. */
function currentBlock(root: HTMLElement): HTMLElement | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const node = selection.getRangeAt(0).startContainer;
  if (!root.contains(node)) return null;
  const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  if (!element) return null;
  const block = element.closest<HTMLElement>(BLOCK_SELECTOR);
  if (!block || block === root || !root.contains(block)) return null;
  return block;
}

function placeCaretAtEnd(root: HTMLElement, node: Node) {
  root.focus();
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(false);
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
}

function randomGroup(): string {
  const suffix = Math.random().toString(36).replace(/[^a-z0-9]/g, '').slice(0, 6) || 'x';
  return `g${suffix}`;
}

function markInputs(root: HTMLElement) {
  root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((input) => {
    input.setAttribute('contenteditable', 'false');
  });
}

/**
 * Editor de texto enriquecido propio del Diario: contentEditable con barra de
 * formato (negrita, cursiva, subrayado, tachado, sangría, tabulación, listas,
 * casillas marcables y opciones tipo radio). El HTML se sanea al guardar.
 */
export function DiaryEditor({ initialHtml, onChange, onBlur, ariaLabel = 'Texto de la entrada' }: DiaryEditorProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const initialRef = useRef(initialHtml);
  const [active, setActive] = useState({ bold: false, italic: false, underline: false, strike: false });

  // Monta el HTML inicial una sola vez: a partir de ahí manda el navegador.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.innerHTML = initialRef.current || '';
    markInputs(root);
  }, []);

  const emit = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    // Las casillas marcadas viven como propiedad del DOM: se pasan al atributo
    // para que el HTML guardado conserve lo que está marcado.
    root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((input) => {
      if (input.checked) input.setAttribute('checked', '');
      else input.removeAttribute('checked');
    });
    onChange(root.innerHTML);
  }, [onChange]);

  const refreshActive = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const selection = window.getSelection();
    const inside = Boolean(selection && selection.rangeCount > 0 && root.contains(selection.getRangeAt(0).startContainer));
    if (!inside) return;
    let bold = false;
    let italic = false;
    let underline = false;
    let strike = false;
    try {
      bold = document.queryCommandState('bold');
      italic = document.queryCommandState('italic');
      underline = document.queryCommandState('underline');
      strike = document.queryCommandState('strikeThrough');
    } catch {
      // queryCommandState no existe en algunos entornos: se ignora.
    }
    setActive((prev) => (prev.bold === bold && prev.italic === italic && prev.underline === underline && prev.strike === strike ? prev : { bold, italic, underline, strike }));
  }, []);

  useEffect(() => {
    const handler = () => refreshActive();
    document.addEventListener('selectionchange', handler);
    return () => document.removeEventListener('selectionchange', handler);
  }, [refreshActive]);

  const run = useCallback(
    (command: string, value?: string) => {
      rootRef.current?.focus();
      exec(command, value);
      emit();
      refreshActive();
    },
    [emit, refreshActive],
  );

  const changeIndent = useCallback(
    (delta: number) => {
      const root = rootRef.current;
      if (!root) return;
      root.focus();
      const block = currentBlock(root);
      if (!block) return;
      if (block.classList.contains('diary-check') || block.classList.contains('diary-option')) return;
      const current = Number(block.getAttribute('data-indent') ?? '0') || 0;
      const next = Math.max(0, Math.min(MAX_INDENT, current + delta));
      if (next === current) return;
      if (next === 0) block.removeAttribute('data-indent');
      else block.setAttribute('data-indent', String(next));
      emit();
    },
    [emit],
  );

  const insertCheckBlock = useCallback(
    (kind: 'check' | 'option') => {
      const root = rootRef.current;
      if (!root) return;
      root.focus();
      const block = currentBlock(root);
      const wrapper = document.createElement('div');
      wrapper.className = kind === 'check' ? 'diary-check' : 'diary-option';
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('contenteditable', 'false');
      if (kind === 'option') {
        // Reutiliza el grupo de la opción anterior más cercana; si no hay, crea uno.
        let group: string | null = null;
        let cursor: Element | null = block ?? root.lastElementChild;
        if (block) {
          let prev = block.previousElementSibling;
          while (prev) {
            const candidate = prev.matches('.diary-option') ? prev : prev.querySelector('.diary-option');
            const radio = candidate?.querySelector<HTMLInputElement>('input[data-radio]')?.getAttribute('data-radio');
            if (radio) {
              group = radio;
              break;
            }
            prev = prev.previousElementSibling;
          }
        }
        if (!group && cursor) {
          const after = cursor.nextElementSibling;
          const following = after?.matches('.diary-option') ? after : after?.querySelector('.diary-option');
          group = following?.querySelector<HTMLInputElement>('input[data-radio]')?.getAttribute('data-radio') ?? null;
        }
        if (!group) {
          const any = root.querySelector<HTMLInputElement>('.diary-option input[data-radio]');
          group = any?.getAttribute('data-radio') ?? null;
        }
        input.setAttribute('data-radio', group ?? randomGroup());
      }
      const text = document.createElement('span');
      text.textContent = '\u00a0';
      label.appendChild(input);
      label.appendChild(text);
      wrapper.appendChild(label);

      const emptyParagraph =
        block != null &&
        (block.tagName === 'P' || block.tagName === 'DIV') &&
        !block.classList.contains('diary-check') &&
        !block.classList.contains('diary-option') &&
        !block.textContent?.replace(/\u00a0/g, '').trim() &&
        !block.querySelector('input,ul,ol');
      if (block && emptyParagraph) block.replaceWith(wrapper);
      else if (block && block.parentElement) block.after(wrapper);
      else root.appendChild(wrapper);
      placeCaretAtEnd(root, text);
      emit();
    },
    [emit],
  );

  const handleInput = useCallback(() => {
    emit();
    refreshActive();
  }, [emit, refreshActive]);

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      if (target instanceof HTMLInputElement && target.type === 'checkbox' && target.dataset.radio && target.checked) {
        const group = target.dataset.radio;
        rootRef.current
          ?.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][data-radio="${group}"]`)
          .forEach((other) => {
            if (other !== target) other.checked = false;
          });
        emit();
      }
    },
    [emit],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Enter' || event.shiftKey) return;
      const root = rootRef.current;
      if (!root) return;
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;
      const node = selection.getRangeAt(0).startContainer;
      if (!root.contains(node)) return;
      const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
      const block = element?.closest<HTMLElement>('.diary-check, .diary-option');
      if (!block || !root.contains(block)) return;
      // Enter dentro de una casilla u opción abre un párrafo normal debajo.
      event.preventDefault();
      const next = document.createElement('div');
      block.after(next);
      placeCaretAtEnd(root, next);
      emit();
    },
    [emit],
  );

  const handlePaste = useCallback(
    (event: React.ClipboardEvent<HTMLDivElement>) => {
      const text = event.clipboardData?.getData('text/plain') ?? '';
      event.preventDefault();
      if (!text) return;
      rootRef.current?.focus();
      const inserted = exec('insertText', text);
      if (!inserted) {
        const selection = window.getSelection();
        if (selection && selection.rangeCount > 0) {
          const range = selection.getRangeAt(0);
          range.deleteContents();
          const node = document.createTextNode(text);
          range.insertNode(node);
          range.setStartAfter(node);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
      emit();
    },
    [emit],
  );

  const tool = (label: string, icon: ReactNode, action: () => void, testId: string, pressed?: boolean) => (
    <IconButton
      label={label}
      size="sm"
      variant="ghost"
      data-testid={testId}
      active={pressed}
      aria-pressed={pressed}
      onMouseDown={(event) => event.preventDefault()}
      onClick={action}
    >
      {icon}
    </IconButton>
  );

  return (
    <div className="diary-editor">
      <div className="diary-toolbar" role="toolbar" aria-label="Formato del texto">
        <div className="diary-toolbar__group">
          {tool('Negrita', <Bold size={17} />, () => run('bold'), 'diary-tool-bold', active.bold)}
          {tool('Cursiva', <Italic size={17} />, () => run('italic'), 'diary-tool-italic', active.italic)}
          {tool('Subrayado', <Underline size={17} />, () => run('underline'), 'diary-tool-underline', active.underline)}
          {tool('Tachado', <Strikethrough size={17} />, () => run('strikeThrough'), 'diary-tool-strike', active.strike)}
        </div>
        <div className="diary-toolbar__group">
          {tool('Disminuir sangría', <IndentDecrease size={17} />, () => changeIndent(-1), 'diary-tool-outdent')}
          {tool('Aumentar sangría', <IndentIncrease size={17} />, () => changeIndent(1), 'diary-tool-indent')}
          {tool('Tabulación', <span className="diary-toolbar__tab" aria-hidden="true">⇥</span>, () => run('insertText', TAB_SPACES), 'diary-tool-tab')}
        </div>
        <div className="diary-toolbar__group">
          {tool('Lista con viñetas', <List size={17} />, () => run('insertUnorderedList'), 'diary-tool-ul')}
          {tool('Lista numerada', <ListOrdered size={17} />, () => run('insertOrderedList'), 'diary-tool-ol')}
        </div>
        <div className="diary-toolbar__group">
          {tool('Casilla marcable', <SquareCheck size={17} />, () => insertCheckBlock('check'), 'diary-tool-check')}
          {tool('Opción tipo radio', <CircleDot size={17} />, () => insertCheckBlock('option'), 'diary-tool-option')}
        </div>
        <div className="diary-toolbar__group">
          {tool('Limpiar formato', <Eraser size={17} />, () => run('removeFormat'), 'diary-tool-clear')}
        </div>
      </div>
      <div
        ref={rootRef}
        className="diary-content"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={ariaLabel}
        data-testid="diary-content"
        data-placeholder="Escribe aquí lo que quieras contar…"
        onInput={handleInput}
        onBlur={onBlur}
        onKeyDown={handleKeyDown}
        onClick={handleClick}
        onKeyUp={refreshActive}
        onMouseUp={refreshActive}
        onPaste={handlePaste}
      />
    </div>
  );
}
