/**
 * Tema visual del área de lectura.
 *
 * EPUB.js renderiza cada capítulo en un iframe con su propio documento, así
 * que los estilos del libro no se heredan de la app: hay que inyectar un CSS
 * propio dentro de cada documento. Aquí se genera ese CSS a partir de las
 * preferencias de lectura y del tema global (claro, sepia u oscuro).
 *
 * Se usa `!important` de forma deliberada: muchos EPUB traen colores y
 * tamaños fijos pensados para papel blanco que, sin esto, romperían el tema
 * oscuro y el control de tamaño de letra del lector.
 */
import type { ReadingPreferences, ThemeName } from '@/models';

export interface ReaderThemeColors {
  /** Fondo del papel. */
  paper: string;
  /** Color del texto. */
  ink: string;
  /** Texto secundario (pies, leyendas). */
  inkSoft: string;
  /** Color de los enlaces. */
  link: string;
  /** Fondo del resaltado temporal de búsqueda. */
  highlight: string;
  /** Fondo de la selección de texto. */
  selection: string;
  /** Líneas y separadores dentro del texto. */
  rule: string;
}

export const READER_THEME_COLORS: Record<ThemeName, ReaderThemeColors> = {
  light: {
    paper: '#fbf8f2',
    ink: '#1e2320',
    inkSoft: '#5b655f',
    link: '#1b5a52',
    highlight: 'rgba(240, 176, 64, 0.55)',
    selection: 'rgba(30, 91, 84, 0.22)',
    rule: 'rgba(30, 35, 32, 0.16)',
  },
  sepia: {
    paper: '#f8efdd',
    ink: '#3a2c1d',
    inkSoft: '#6f5c45',
    link: '#8a4f1a',
    highlight: 'rgba(224, 150, 60, 0.5)',
    selection: 'rgba(138, 79, 26, 0.22)',
    rule: 'rgba(58, 44, 29, 0.18)',
  },
  dark: {
    paper: '#181d1b',
    ink: '#e7e3d9',
    inkSoft: '#a3aaa2',
    link: '#7cc6b9',
    highlight: 'rgba(210, 165, 108, 0.5)',
    selection: 'rgba(124, 198, 185, 0.28)',
    rule: 'rgba(231, 227, 217, 0.16)',
  },
};

const LATIN_EXT =
  'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';
const LATIN =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';

interface FontFaceSpec {
  family: string;
  file: string;
  weight: string;
  style: 'normal' | 'italic';
}

const READER_FONT_FACES: FontFaceSpec[] = [
  { family: 'Literata', file: 'literata-normal-latin-ext.woff2', weight: '300 800', style: 'normal' },
  { family: 'Literata', file: 'literata-normal-latin.woff2', weight: '300 800', style: 'normal' },
  { family: 'Literata', file: 'literata-italic-latin-ext.woff2', weight: '300 700', style: 'italic' },
  { family: 'Literata', file: 'literata-italic-latin.woff2', weight: '300 700', style: 'italic' },
  { family: 'Inter', file: 'inter-normal-latin-ext.woff2', weight: '300 800', style: 'normal' },
  { family: 'Inter', file: 'inter-normal-latin.woff2', weight: '300 800', style: 'normal' },
  { family: 'Atkinson Hyperlegible', file: 'atkinson-normal-latin-ext.woff2', weight: '400', style: 'normal' },
  { family: 'Atkinson Hyperlegible', file: 'atkinson-normal-latin.woff2', weight: '400', style: 'normal' },
  { family: 'Atkinson Hyperlegible', file: 'atkinson-bold-latin-ext.woff2', weight: '700', style: 'normal' },
  { family: 'Atkinson Hyperlegible', file: 'atkinson-bold-latin.woff2', weight: '700', style: 'normal' },
  { family: 'Atkinson Hyperlegible', file: 'atkinson-italic-latin-ext.woff2', weight: '400', style: 'italic' },
  { family: 'Atkinson Hyperlegible', file: 'atkinson-italic-latin.woff2', weight: '400', style: 'italic' },
  { family: 'Atkinson Hyperlegible', file: 'atkinson-bolditalic-latin-ext.woff2', weight: '700', style: 'italic' },
  { family: 'Atkinson Hyperlegible', file: 'atkinson-bolditalic-latin.woff2', weight: '700', style: 'italic' },
];

/**
 * Familias que se pueden usar dentro del iframe. Las del sistema (para la
 * monoespaciada) no necesitan @font-face.
 */
export const READER_FONT_STACKS: Record<ReadingPreferences['font'], string> = {
  serif: "'Literata', Georgia, 'Times New Roman', serif",
  sans: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
  mono: "ui-monospace, 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', 'Courier New', monospace",
  hyperlegible: "'Atkinson Hyperlegible', 'Inter', system-ui, sans-serif",
};

export interface ReaderCssInput {
  reading: ReadingPreferences;
  theme: ThemeName;
  /** URL absoluta de la carpeta de fuentes (terminada en «/»). */
  fontBaseUrl: string;
}

function fontFaceCss(fontBaseUrl: string): string {
  return READER_FONT_FACES.map((face) => {
    const isExt = face.file.includes('latin-ext');
    return `@font-face{font-family:'${face.family}';font-style:${face.style};font-weight:${face.weight};font-display:swap;src:url('${fontBaseUrl}${face.file}') format('woff2');unicode-range:${isExt ? LATIN_EXT : LATIN};}`;
  }).join('\n');
}

/** Genera el CSS que se inyecta en cada capítulo del EPUB. */
export function buildReaderCss({ reading, theme, fontBaseUrl }: ReaderCssInput): string {
  const colors = READER_THEME_COLORS[theme];
  const base = fontBaseUrl.endsWith('/') ? fontBaseUrl : `${fontBaseUrl}/`;
  const family = READER_FONT_STACKS[reading.font];
  const spacing = Math.max(0, reading.paragraphSpacing);
  const align = reading.justify ? 'justify' : 'left';

  return `${fontFaceCss(base)}
html {
  font-size: ${reading.fontSize}px !important;
  background: ${colors.paper} !important;
  -webkit-text-size-adjust: 100%;
}
body {
  background: ${colors.paper} !important;
  color: ${colors.ink} !important;
  font-family: ${family} !important;
  font-size: ${reading.fontSize}px !important;
  line-height: ${reading.lineHeight} !important;
  margin: 0 !important;
  padding: 0 !important;
  text-align: ${align} !important;
  font-weight: 400;
  overflow-wrap: break-word;
  word-break: normal;
  hyphens: ${reading.justify ? 'auto' : 'manual'};
  -webkit-hyphens: ${reading.justify ? 'auto' : 'manual'};
  -webkit-font-smoothing: antialiased;
}
body p, body li, body dd, body dt, body blockquote, body td, body th, body figcaption, body div, body span, body section, body article, body aside, body header, body footer, body main, body nav, body ul, body ol, body dl, body figure, body a, body em, body i, body b, body strong, body u, body s, body mark, body q, body cite, body abbr, body time {
  font-family: inherit !important;
  font-size: inherit !important;
  line-height: inherit !important;
}
body p, body li, body dd, body blockquote {
  text-align: ${reading.justify ? 'justify' : 'inherit'} !important;
  text-indent: 0 !important;
}
body p {
  margin: 0 0 ${spacing}em !important;
  padding: 0 !important;
}
body p:last-child {
  margin-bottom: 0 !important;
}
body blockquote {
  margin: ${Math.max(0.8, spacing + 0.4)}em 1.25em !important;
  padding: 0 0 0 1em !important;
  border-left: 2px solid ${colors.rule} !important;
  font-style: italic;
}
body li {
  margin-bottom: ${Math.min(0.6, spacing / 2)}em !important;
}
body h1, body h2, body h3, body h4, body h5, body h6 {
  color: ${colors.ink} !important;
  font-family: inherit !important;
  line-height: 1.25 !important;
  text-align: left !important;
  text-indent: 0 !important;
  margin: 1.4em 0 0.7em !important;
  font-weight: 700 !important;
  page-break-after: avoid;
  break-after: avoid;
}
body h1 { font-size: 1.7em !important; }
body h2 { font-size: 1.4em !important; }
body h3 { font-size: 1.2em !important; }
body h4, body h5, body h6 { font-size: 1.05em !important; }
body h1:first-child, body h2:first-child, body h3:first-child, body h4:first-child {
  margin-top: 0.2em !important;
}
body small { font-size: 0.85em !important; }
body sub, body sup { font-size: 0.72em !important; line-height: 0 !important; }
body a {
  color: ${colors.link} !important;
  text-decoration: underline;
  text-underline-offset: 0.12em;
}
body img {
  max-width: 100% !important;
  height: auto !important;
  object-fit: contain;
}
body svg, body image {
  max-width: 100% !important;
}
body figure {
  margin: 1em 0 !important;
  text-align: center !important;
}
body figcaption {
  color: ${colors.inkSoft} !important;
  font-size: 0.85em !important;
  text-align: center !important;
}
body hr {
  border: 0 !important;
  border-top: 1px solid ${colors.rule} !important;
  margin: 1.6em auto !important;
  width: 40%;
}
body table {
  max-width: 100% !important;
  border-collapse: collapse;
}
body td, body th {
  padding: 0.25em 0.5em !important;
  border-color: ${colors.rule} !important;
}
body pre, body code, body kbd, body samp {
  font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', 'Courier New', monospace !important;
  font-size: 0.88em !important;
  line-height: 1.5 !important;
}
body pre {
  white-space: pre-wrap !important;
  word-break: break-word;
  background: ${colors.rule} !important;
  padding: 0.75em !important;
  border-radius: 6px;
  overflow-x: auto;
}
body code {
  background: ${colors.rule} !important;
  padding: 0.05em 0.3em;
  border-radius: 4px;
}
::selection {
  background: ${colors.selection};
  color: inherit;
}
/* Traducción bilingüe: discreta, bajo el párrafo original y sin tocar el EPUB. */
body .pliego-bilingual-translation {
  display: block !important;
  margin: 0.3em 0 ${spacing}em 0 !important;
  padding: 0.1em 0 0.1em 0.85em !important;
  border-left: 2px solid ${colors.rule} !important;
  color: ${colors.inkSoft} !important;
  font-size: 0.9em !important;
  font-style: normal !important;
  font-weight: 400 !important;
  line-height: 1.55 !important;
  text-align: left !important;
  text-indent: 0 !important;
  break-inside: avoid;
}
body .pliego-bilingual-translation::before {
  content: attr(data-lang-label);
  display: block;
  font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;
  font-size: 0.68em;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: ${colors.inkSoft};
  opacity: 0.8;
  margin-bottom: 0.15em;
}
body .pliego-bilingual-translation em { font-style: italic !important; }
body .pliego-bilingual-translation strong { font-weight: 700 !important; }
/* Lectura en voz alta: marca el bloque que se está escuchando. */
body .pliego-tts-current {
  background: ${colors.highlight} !important;
  box-shadow: 0 0 0 0.16em ${colors.highlight};
  border-radius: 3px;
}
`;
}

/** URL absoluta de la carpeta de fuentes pública (respeta la base de la app). */
export function readerFontBaseUrl(): string {
  try {
    return new URL(`${import.meta.env.BASE_URL}fonts/`, document.baseURI).href;
  } catch {
    return '/fonts/';
  }
}
