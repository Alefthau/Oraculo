import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseMarkdown,
  renderMarkdownBlocks,
  renderMarkdownInline,
  sanitizeMarkdownUrl,
} from './markdown';

function fixture(name: string): string {
  return readFileSync(resolve(process.cwd(), 'tests/fixtures', name), 'utf8');
}

describe('Markdown seguro', () => {
  it('solo admite enlaces http(s), mailto y anclas internas', () => {
    expect(sanitizeMarkdownUrl('https://example.org/lecturas')).toBe('https://example.org/lecturas');
    expect(sanitizeMarkdownUrl('http://example.org')).toBe('http://example.org');
    expect(sanitizeMarkdownUrl('mailto:hola@example.org')).toBe('mailto:hola@example.org');
    expect(sanitizeMarkdownUrl('#nota-1')).toBe('#nota-1');
    expect(sanitizeMarkdownUrl('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeMarkdownUrl('JaVaScRiPt:alert(1)')).toBeUndefined();
    expect(sanitizeMarkdownUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(sanitizeMarkdownUrl('/etc/passwd')).toBeUndefined();
  });

  it('escapa HTML y bloquea enlaces peligrosos en línea', () => {
    const html = renderMarkdownInline('Hola <script>alert(1)</script> y [malo](javascript:alert(1)) y [bueno](https://example.org)');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('href="https://example.org"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('genera negritas, cursivas, listas, citas y código', () => {
    const html = renderMarkdownBlocks([
      'Texto con **negrita**, *cursiva* y `código`.',
      '',
      '- uno',
      '- dos',
      '',
      '1. primero',
      '2. segundo',
      '',
      '> Una cita',
      '',
      '```',
      '<b>no es html</b>',
      '```',
    ]);
    expect(html).toContain('<strong>negrita</strong>');
    expect(html).toContain('<em>cursiva</em>');
    expect(html).toContain('<code>código</code>');
    expect(html).toContain('<ul>\n<li>uno</li>\n<li>dos</li>\n</ul>');
    expect(html).toContain('<ol>\n<li>primero</li>\n<li>segundo</li>\n</ol>');
    expect(html).toContain('<blockquote>');
    expect(html).toContain('<pre><code>&lt;b&gt;no es html&lt;/b&gt;</code></pre>');
    expect(html).not.toContain('<b>');
  });

  it('lee el fixture: título del H1 y capítulos por ##', () => {
    const document = parseMarkdown(fixture('guia-de-lectura.md'), 'guia-de-lectura.md');
    expect(document.title).toBe('Guía de lectura del muelle');
    expect(document.chapters.map((chapter) => chapter.title)).toEqual([
      'Guía de lectura del muelle',
      'Antes de empezar',
      'Qué leer primero',
      'Una nota sobre el código',
    ]);
    const all = document.chapters.map((chapter) => chapter.html).join('\n');
    expect(all).toContain('<strong>olvídate del reloj</strong>');
    expect(all).toContain('<em>un lápiz</em>');
    expect(all).toContain('href="https://example.org/lecturas"');
    expect(all).toContain('<h3>Apéndice peligroso</h3>');
    expect(all).not.toContain('<script');
    expect(all).toContain('&lt;script&gt;alert(\'no\')&lt;/script&gt;');
    expect(all).not.toContain('javascript:');
    expect(all).not.toContain('href="javascript');
    expect(document.wordCount).toBeGreaterThan(80);
  });

  it('lee el front matter YAML como metadatos', () => {
    const raw = ['---', 'title: Cuaderno de mareas', 'author: Luis Vega', 'lang: es', '---', '', '# Hola', '', 'Texto.'].join('\n');
    const document = parseMarkdown(raw, 'cuaderno.md');
    expect(document.title).toBe('Cuaderno de mareas');
    expect(document.authors).toEqual(['Luis Vega']);
    expect(document.language).toBe('es');
    expect(document.chapters).toHaveLength(1);
    expect(document.chapters[0].html).toContain('<p>Texto.</p>');
  });

  it('sin encabezados usa el nombre del archivo como título', () => {
    const document = parseMarkdown('Solo un párrafo con **énfasis**.', 'notas sueltas.md');
    expect(document.title).toBe('Notas sueltas');
    expect(document.chapters).toHaveLength(1);
    expect(document.chapters[0].html).toContain('<strong>énfasis</strong>');
  });
});
