/**
 * Saneado del HTML del diario con lista blanca propia (sin librerías).
 *
 * Se reconstruye el HTML nodo a nodo: solo pasan las etiquetas de la lista
 * blanca y, de cada una, solo los atributos permitidos. Todo lo demás se
 * elimina o se desenvuelve (se conserva su texto):
 * - `p, br, div, span, strong, b, em, i, u, s, strike, del, ul, ol, li,
 *   blockquote, h2, h3, label, a[href http/https]` e `input[type=checkbox]`.
 * - `script, style, iframe, object, embed` (y similares) se eliminan con su
 *   contenido; los atributos `on*` y los enlaces `javascript:` no pasan.
 * - La sangría se conserva con `data-indent` (0–12); un `style` con solo
 *   `margin-left`/`padding-left` en píxeles se convierte a `data-indent`.
 * - Las casillas (`input[type=checkbox]`) conservan `checked`; las opciones
 *   tipo radio son casillas con `data-radio="g…"` (mismo grupo = misma opción).
 */
const ALLOWED_TAGS = new Set([
  'P',
  'BR',
  'DIV',
  'SPAN',
  'STRONG',
  'B',
  'EM',
  'I',
  'U',
  'S',
  'STRIKE',
  'DEL',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'H2',
  'H3',
  'INPUT',
  'LABEL',
  'A',
]);
/** Etiquetas que se eliminan junto con todo su contenido. */
const DROP_WITH_CONTENT = new Set([
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'FRAME',
  'FRAMESET',
  'OBJECT',
  'EMBED',
  'APPLET',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'MATH',
  'HEAD',
  'TITLE',
  'META',
  'LINK',
  'BASE',
  'FORM',
  'BUTTON',
  'TEXTAREA',
  'SELECT',
  'OPTION',
  'AUDIO',
  'VIDEO',
  'SOURCE',
  'TRACK',
  'CANVAS',
  'IMG',
  'PICTURE',
  'MAP',
  'AREA',
  'DIALOG',
]);
const BLOCK_TAGS = new Set(['P', 'DIV', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'H2', 'H3']);
const INDENT_TAGS = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'H2', 'H3']);
const ALLOWED_CLASSES = new Set(['diary-check', 'diary-option']);
const MAX_INDENT = 12;
export const DIARY_INDENT_STEP_PX = 24;
const MAX_DEPTH = 60;
const RADIO_GROUP = /^g[a-z0-9]{1,16}$/;

function parseHtml(html: string): Document | null {
  if (typeof DOMParser === 'undefined') return null;
  try {
    return new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  } catch {
    return null;
  }
}
function escapeText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, '&quot;');
}
function indentOf(el: Element): number | null {
  const raw = el.getAttribute('data-indent');
  if (raw != null && /^\d{1,2}$/.test(raw.trim())) {
    const value = Number(raw.trim());
    if (value >= 0 && value <= MAX_INDENT) return value;
  }
  const style = el.getAttribute('style');
  if (!style) return null;
  const match = style.match(/(?:margin-left|padding-left)\s*:\s*(\d+(?:\.\d+)?)\s*px/i);
  if (match) {
    const steps = Math.round(Number(match[1]) / DIARY_INDENT_STEP_PX);
    return Math.max(0, Math.min(MAX_INDENT, Number.isFinite(steps) ? steps : 0));
  }
  if (/^\s*(?:margin-left|padding-left)\s*:\s*0(?:px)?\s*;?\s*$/i.test(style)) return 0;
  return null;
}
function allowedClasses(el: Element): string[] {
  const raw = el.getAttribute('class');
  if (!raw) return [];
  return raw
    .split(/\s+/)
    .map((token) => token.trim().toLowerCase())
    .filter((token) => ALLOWED_CLASSES.has(token));
}
function safeHref(el: Element): string | null {
  const raw = (el.getAttribute('href') ?? '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(raw)) return null;
  return raw;
}
function sanitizeInput(el: Element): string {
  const type = (el.getAttribute('type') ?? '').toLowerCase();
  if (type !== 'checkbox') return '';
  let attrs = ' type="checkbox"';
  if (el.hasAttribute('checked')) attrs += ' checked';
  const radio = (el.getAttribute('data-radio') ?? '').trim();
  if (radio && RADIO_GROUP.test(radio)) attrs += ` data-radio="${radio}"`;
  return `<input${attrs}>`;
}
function sanitizeElement(el: Element, depth: number): string {
  const tag = el.tagName.toUpperCase();
  if (DROP_WITH_CONTENT.has(tag)) return '';
  if (tag === 'INPUT') return sanitizeInput(el);
  const inner = Array.from(el.childNodes)
    .map((child) => sanitizeNode(child, depth + 1))
    .join('');
  if (!ALLOWED_TAGS.has(tag)) return inner;
  const lower = tag.toLowerCase();
  if (tag === 'BR') return '<br>';
  let attrs = '';
  if (INDENT_TAGS.has(tag)) {
    const indent = indentOf(el);
    if (indent != null && indent > 0) attrs += ` data-indent="${indent}"`;
  }
  if (tag === 'DIV' || tag === 'LABEL') {
    const classes = allowedClasses(el);
    if (classes.length > 0) attrs += ` class="${classes.join(' ')}"`;
  }
  if (tag === 'A') {
    const href = safeHref(el);
    if (!href) return inner;
    attrs += ` href="${escapeAttr(href)}" rel="noopener noreferrer" target="_blank"`;
  }
  return `<${lower}${attrs}>${inner}</${lower}>`;
}
function sanitizeNode(node: Node, depth: number): string {
  if (depth > MAX_DEPTH) return '';
  if (node.nodeType === 3) return escapeText(node.nodeValue ?? '');
  if (node.nodeType !== 1) return '';
  return sanitizeElement(node as Element, depth);
}
/** Devuelve el HTML saneado (lista blanca) listo para guardar o pintar. */
export function sanitizeDiaryHtml(html: string): string {
  const doc = parseHtml(html);
  if (!doc || !doc.body) return escapeText(String(html ?? ''));
  return Array.from(doc.body.childNodes)
    .map((child) => sanitizeNode(child, 0))
    .join('');
}
function textOfNode(node: Node, out: string[], depth: number): void {
  if (depth > MAX_DEPTH) return;
  if (node.nodeType === 3) {
    out.push(node.nodeValue ?? '');
    return;
  }
  if (node.nodeType !== 1) return;
  const el = node as Element;
  const tag = el.tagName.toUpperCase();
  if (DROP_WITH_CONTENT.has(tag)) return;
  if (tag === 'BR') {
    out.push('\n');
    return;
  }
  if (tag === 'INPUT') {
    if ((el.getAttribute('type') ?? '').toLowerCase() === 'checkbox') out.push(el.hasAttribute('checked') ? '[x] ' : '[ ] ');
    return;
  }
  const block = BLOCK_TAGS.has(tag);
  if (block) out.push('\n');
  for (const child of Array.from(el.childNodes)) textOfNode(child, out, depth + 1);
  if (block) out.push('\n');
}
/** Texto plano del diario: para buscar, extraer un adelanto y pintar el listado. */
export function diaryPlainText(html: string): string {
  const doc = parseHtml(html);
  if (!doc || !doc.body) return String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const out: string[] = [];
  for (const child of Array.from(doc.body.childNodes)) textOfNode(child, out, 0);
  return out
    .join('')
    .replace(/\u00a0/g, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
/** Una entrada está vacía si no tiene título ni texto ni casillas. */
export function isDiaryContentEmpty(title: string, html: string): boolean {
  return title.trim() === '' && diaryPlainText(html).trim() === '';
}
