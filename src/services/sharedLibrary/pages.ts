/**
 * Página `index.html` y `LEEME.txt` de la biblioteca compartida.
 *
 * La página es autónoma (CSS y JS en línea, sin fuentes, imágenes ni scripts
 * de terceros) porque la sirve el alojamiento estático que elija el usuario,
 * no Pliego: no puede depender de la CSP ni de los archivos de la app.
 */
import { formatBytes, formatDate } from '@/utils/format';
import { hashPick } from '@/utils/hash';
import { OPEN_CATALOG_ROUTE, PLIEGO_APP_URL } from './deepLink';
import { extensionForFormat, type ShareableFormat } from './opdsCatalog';

export const SHARED_INDEX_PATH = 'index.html';
export const SHARED_README_PATH = 'LEEME.txt';
export const SHARED_CATALOG_RELATIVE_PATH = 'opds/catalog.xml';

export interface SharedPageBook {
  title: string;
  authors: string[];
  format: ShareableFormat;
  /** Ruta relativa a la raíz del ZIP (`files/…`). */
  filePath: string;
  size?: number;
  /** Ruta relativa a la raíz del ZIP (`covers/…`), si tiene portada. */
  coverPath?: string;
}

export interface SharedPageInput {
  name: string;
  generatedAt: string;
  books: SharedPageBook[];
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Texto seguro para incrustar en un `<script>` en línea. */
function escapeScriptValue(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function initials(title: string): string {
  const words = title
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '·';
  const first = words[0]?.[0] ?? '';
  const second = words.length > 1 ? (words[1]?.[0] ?? '') : '';
  return `${first}${second}`.toUpperCase() || '·';
}

const INDEX_STYLES = `
:root {
  color-scheme: light;
  --bg: #f3eee4;
  --surface: #fbf8f2;
  --surface-2: #efe7d8;
  --ink: #221f1a;
  --ink-2: #55504a;
  --ink-3: #7b756c;
  --line: #ddd5c6;
  --accent: #1e5b54;
  --accent-hover: #174a44;
  --brass: #a8773b;
  --serif: "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font-family: var(--sans);
  font-size: 16px;
  line-height: 1.55;
}
a { color: var(--accent); }
.page { max-width: 980px; margin: 0 auto; padding: 40px 22px 56px; }
.hero { padding: 8px 0 26px; border-bottom: 1px solid var(--line); }
.eyebrow {
  margin: 0 0 10px;
  font-size: 0.78rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--brass);
  font-weight: 600;
}
.hero__title {
  margin: 0;
  font-family: var(--serif);
  font-weight: 600;
  font-size: clamp(2rem, 6vw, 3.1rem);
  line-height: 1.08;
  letter-spacing: -0.01em;
  overflow-wrap: anywhere;
}
.hero__meta { margin: 12px 0 0; color: var(--ink-2); font-size: 0.98rem; }
.hero__lead { margin: 14px 0 0; max-width: 62ch; color: var(--ink-2); }
.hero__actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 22px; }
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 20px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}
.btn:hover { border-color: var(--ink-3); }
.btn--primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn--primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
.btn:focus-visible, a:focus-visible { outline: 3px solid rgba(30, 91, 84, 0.35); outline-offset: 2px; }
.hero__note { min-height: 1.5em; margin: 10px 0 0; font-size: 0.9rem; color: var(--accent); }
.panel {
  margin-top: 26px;
  padding: 20px 22px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 18px;
}
.panel__title { margin: 0 0 6px; font-family: var(--serif); font-size: 1.2rem; font-weight: 600; }
.panel__text { margin: 0; color: var(--ink-2); max-width: 68ch; }
.catalog {
  margin: 12px 0 0;
  padding: 10px 14px;
  background: var(--surface-2);
  border-radius: 12px;
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 0.9rem;
  overflow-wrap: anywhere;
}
.panel__hint { margin: 10px 0 0; font-size: 0.86rem; color: var(--ink-3); }
.section-title {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 38px 0 16px;
  font-family: var(--serif);
  font-size: 1.5rem;
  font-weight: 600;
}
.section-count { font-family: var(--sans); font-size: 0.9rem; font-weight: 500; color: var(--ink-3); }
.books {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 18px;
}
.book {
  display: flex;
  gap: 14px;
  padding: 14px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 16px;
}
.book__cover {
  flex: 0 0 auto;
  width: 76px;
  aspect-ratio: 2 / 3;
  border-radius: 8px;
  overflow: hidden;
  background: var(--surface-2);
  box-shadow: 0 2px 8px rgba(34, 31, 26, 0.14);
  display: block;
}
.book__cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.book__fallback {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 6px;
  text-align: center;
  font-family: var(--serif);
  font-weight: 600;
  font-size: 1.15rem;
  color: #fbf8f2;
  letter-spacing: 0.02em;
}
.tone-0 { background: #2f4f43; }
.tone-1 { background: #6d3b3b; }
.tone-2 { background: #33415c; }
.tone-3 { background: #8a6428; }
.tone-4 { background: #8c4a2f; }
.tone-5 { background: #5b6b4a; }
.tone-6 { background: #5a3a63; }
.tone-7 { background: #2f5d73; }
.book__body { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.book__title { margin: 0; font-family: var(--serif); font-size: 1.02rem; line-height: 1.25; font-weight: 600; overflow-wrap: anywhere; }
.book__author { margin: 0; color: var(--ink-2); font-size: 0.88rem; }
.book__meta { margin: 2px 0 0; color: var(--ink-3); font-size: 0.8rem; }
.book__link { margin-top: auto; padding-top: 6px; font-size: 0.88rem; font-weight: 600; text-decoration: none; }
.book__link:hover { text-decoration: underline; }
.foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  margin-top: 44px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
  color: var(--ink-3);
  font-size: 0.86rem;
}
.foot strong { color: var(--ink-2); font-weight: 600; }
@media (max-width: 520px) {
  .page { padding: 26px 16px 40px; }
  .books { grid-template-columns: 1fr; }
  .hero__actions .btn { flex: 1 1 100%; }
}
`;

const INDEX_SCRIPT = `
(function () {
  var APP_URL = ${escapeScriptValue(PLIEGO_APP_URL)};
  var LIBRARY_NAME = %LIBRARY_NAME%;

  function catalogUrl() {
    try {
      return new URL(${escapeScriptValue(SHARED_CATALOG_RELATIVE_PATH)}, window.location.href).href;
    } catch (error) {
      return ${escapeScriptValue(SHARED_CATALOG_RELATIVE_PATH)};
    }
  }

  function pliegoUrl() {
    var url = APP_URL + '#/abrir-catalogo?url=' + encodeURIComponent(catalogUrl());
    if (LIBRARY_NAME) url += '&nombre=' + encodeURIComponent(LIBRARY_NAME);
    return url;
  }

  function setStatus(text) {
    var node = document.getElementById('copy-status');
    if (node) node.textContent = text || '';
  }

  function copyFallback(text) {
    try {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch (error) {
      return false;
    }
  }

  function copy(text, okMessage) {
    var done = function (ok) {
      setStatus(ok ? okMessage : 'No se pudo copiar. Copia el enlace a mano: ' + text);
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(copyFallback(text)); });
    } else {
      done(copyFallback(text));
    }
  }

  function init() {
    var open = document.getElementById('open-pliego');
    var catalogLink = document.getElementById('catalog-link');
    var copyButton = document.getElementById('copy-catalog');
    var copyPliego = document.getElementById('copy-pliego');
    if (open) open.setAttribute('href', pliegoUrl());
    if (catalogLink) {
      catalogLink.setAttribute('href', catalogUrl());
      catalogLink.textContent = catalogUrl();
    }
    if (copyButton) {
      copyButton.addEventListener('click', function () { copy(catalogUrl(), 'Enlace del catálogo copiado.'); });
    }
    if (copyPliego) {
      copyPliego.addEventListener('click', function () { copy(pliegoUrl(), 'Enlace para abrir en Pliego copiado.'); });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
`;

function renderBookCard(book: SharedPageBook): string {
  const title = book.title || 'Sin título';
  const authorText = book.authors.filter(Boolean).join(', ') || 'Sin autor';
  const label = book.format === 'pdf' ? 'PDF' : 'EPUB';
  const size = book.size && book.size > 0 ? ` · ${escapeHtml(formatBytes(book.size))}` : '';
  const cover = book.coverPath
    ? `<img src="${escapeHtml(book.coverPath)}" alt="" loading="lazy" width="300" height="450">`
    : `<span class="book__fallback tone-${hashPick(title, 8, 'cover')}">${escapeHtml(initials(title))}</span>`;
  return [
    '      <li class="book">',
    `        <a class="book__cover" href="${escapeHtml(book.filePath)}" download tabindex="-1" aria-hidden="true">${cover}</a>`,
    '        <div class="book__body">',
    `          <h3 class="book__title">${escapeHtml(title)}</h3>`,
    `          <p class="book__author">${escapeHtml(authorText)}</p>`,
    `          <p class="book__meta">${label}${size}</p>`,
    `          <a class="book__link" href="${escapeHtml(book.filePath)}" download>Descargar ${label}</a>`,
    '        </div>',
    '      </li>',
  ].join('\n');
}

/** Página principal de la biblioteca compartida. */
export function buildIndexHtml(input: SharedPageInput): string {
  const name = input.name.trim() || 'Biblioteca compartida';
  const count = input.books.length;
  const countLabel = count === 1 ? '1 libro' : `${count} libros`;
  const generated = formatDate(input.generatedAt);
  // Sin JavaScript, el botón lleva a la pantalla de Pliego que explica el enlace;
  // el script de la página completa el href con la dirección real del catálogo.
  const fallbackHref = `${PLIEGO_APP_URL}#${OPEN_CATALOG_ROUTE}`;
  const cards = input.books.map(renderBookCard).join('\n');
  const script = INDEX_SCRIPT.replace('%LIBRARY_NAME%', escapeScriptValue(name));
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(name)} · Biblioteca compartida</title>
<meta name="description" content="${escapeHtml(`${name}: ${countLabel} para leer y descargar. Biblioteca compartida hecha con Pliego.`)}">
<style>${INDEX_STYLES}</style>
</head>
<body>
<div class="page">
  <header class="hero">
    <p class="eyebrow">Biblioteca compartida</p>
    <h1 class="hero__title">${escapeHtml(name)}</h1>
    <p class="hero__meta">${countLabel} · EPUB y PDF</p>
    <p class="hero__lead">Abre la biblioteca en Pliego para explorarla, leer los libros y descargarlos con portadas y datos. También puedes bajar cada libro directamente desde aquí.</p>
    <div class="hero__actions">
      <a class="btn btn--primary" id="open-pliego" href="${escapeHtml(fallbackHref)}">Abrir en Pliego</a>
      <button class="btn" id="copy-catalog" type="button">Copiar enlace del catálogo</button>
      <button class="btn" id="copy-pliego" type="button">Copiar enlace para Pliego</button>
    </div>
    <p class="hero__note" id="copy-status" role="status" aria-live="polite"></p>
  </header>

  <section class="panel" aria-labelledby="catalogo-title">
    <h2 class="panel__title" id="catalogo-title">Catálogo OPDS</h2>
    <p class="panel__text">Esta biblioteca es también un catálogo OPDS 1.2 estándar. Puedes añadir su dirección en Pliego (Fuentes › Añadir nueva fuente) o en cualquier lector OPDS:</p>
    <p class="catalog"><a id="catalog-link" href="${escapeHtml(SHARED_CATALOG_RELATIVE_PATH)}">${escapeHtml(SHARED_CATALOG_RELATIVE_PATH)}</a></p>
    <p class="panel__hint">El enlace se calcula con la dirección desde la que abres esta página, así que funciona en cualquier alojamiento.</p>
  </section>

  <main>
    <h2 class="section-title">Libros <span class="section-count">${countLabel}</span></h2>
    <ul class="books">
${cards}
    </ul>
  </main>

  <footer class="foot">
    <span><strong>Hecho con Pliego</strong></span>
    <span>Generada el ${escapeHtml(generated)}</span>
  </footer>
</div>
<script>${script}</script>
</body>
</html>
`;
}

/** Instrucciones breves para publicar la biblioteca (se incluye como `LEEME.txt`). */
export function buildReadmeTxt(input: SharedPageInput): string {
  const name = input.name.trim() || 'Biblioteca compartida';
  const count = input.books.length;
  const countLabel = count === 1 ? '1 libro' : `${count} libros`;
  const generated = formatDate(input.generatedAt);
  const extensions = [...new Set(input.books.map((book) => `.${extensionForFormat(book.format)}`))];
  const lines = [
    `${name} — ${countLabel}`,
    `Biblioteca compartida generada con Pliego el ${generated}.`,
    '',
    'QUÉ CONTIENE ESTA CARPETA',
    '  index.html        Página de la biblioteca: lista los libros y abre Pliego.',
    '  opds/catalog.xml  Catálogo OPDS 1.2 (Atom/XML) con enlaces relativos.',
    '  opds/             Feeds de todos los libros y de autores.',
    `  files/            Los archivos originales (${extensions.join(', ') || '.epub, .pdf'}), sin recomprimir.`,
    '  covers/           Portadas reales en JPEG (solo los libros que tienen).',
    '  LEEME.txt         Este archivo.',
    '',
    'CÓMO PUBLICARLA (GRATIS, SIN TARJETA)',
    '',
    '  Opción A · Cloudflare Pages (arrastrar y soltar)',
    '    1. Entra en https://dash.cloudflare.com/ y abre «Workers & Pages».',
    '    2. Pulsa «Create» (Crear) › «Pages» › «Upload assets» (subir archivos).',
    '    3. Escribe un nombre para el proyecto (será parte de la dirección).',
    '    4. Arrastra ESTA carpeta completa (la que contiene index.html) y pulsa «Deploy site».',
    '    5. Cloudflare te da una dirección como https://tu-proyecto.pages.dev/',
    '    Guía oficial: https://developers.cloudflare.com/pages/get-started/direct-upload/',
    '    Límite: cada archivo debe pesar 25 MB o menos. Si alguno pesa más, usa la opción B',
    '    (GitHub admite archivos de hasta 100 MB) o quita ese libro de la biblioteca.',
    '',
    '  Opción B · GitHub Pages (repositorio público)',
    '    1. Crea un repositorio público nuevo en GitHub.',
    '    2. Sube el CONTENIDO de esta carpeta a la raíz del repositorio (rama main).',
    '    3. En Settings › Pages elige «Deploy from a branch»: rama main, carpeta / (root).',
    '    4. La dirección será https://<usuario>.github.io/<repositorio>/',
    '',
    'CÓMO COMPARTIRLA',
    '  Pasa la dirección de la página (https://…/). Quien la abra puede pulsar «Abrir en Pliego»',
    '  para abrir la biblioteca en Pliego, o copiar el enlace del catálogo (…/opds/catalog.xml)',
    '  y añadirlo a mano en Pliego › Fuentes › Añadir nueva fuente.',
    '  La dirección del catálogo también sirve en cualquier lector OPDS 1.2 compatible.',
    '',
    'AVISO IMPORTANTE',
    '  Todo lo que hay en esta carpeta queda público: cualquiera con el enlace puede verlo y',
    '  descargarlo. No hay contraseñas ni forma de limitar el acceso. Comparte solo libros que',
    '  puedas dar a conocer.',
    '',
    'Hecho con Pliego.',
    '',
  ];
  return lines.join('\n');
}
