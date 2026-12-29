import { describe, expect, it } from 'vitest';
import {
  cleanModelTranslation,
  cleanParagraphTranslations,
  countMarkupTags,
  decodeHtmlEntities,
  escapeHtmlText,
  hashTranslationSource,
  markupToFragment,
  normalizeMarkup,
  normalizeParagraphs,
  normalizeWhitespace,
  sanitizeMarkup,
  serializeMarkupNode,
  sha256Hex,
  stripMarkup,
  TranslationOutputError,
} from './translationFormat';

describe('hash SHA-256 del original', () => {
  it('coincide con el vector conocido de «abc»', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('coincide con el vector vacío y con UTF-8 multibyte', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    // Vector de «ñandú» en UTF-8 (sha256sum).
    expect(sha256Hex('ñandú')).toBe('43dbd6bf7148e6e6584eee6d8b61ab8e5dd76374c4587cdabd50a3274e11f9d3');
    expect(sha256Hex('ñandú')).not.toBe(sha256Hex('nandu'));
  });

  it('hashTranslationSource ignora espacios repetidos pero no el marcado', () => {
    expect(hashTranslationSource('  La   costa  amaneció ')).toBe(hashTranslationSource('La costa amaneció'));
    expect(hashTranslationSource('La <em>costa</em>')).not.toBe(hashTranslationSource('La costa'));
  });
});

describe('normalización y marcado permitido', () => {
  it('normaliza espacios y deja intactas las etiquetas', () => {
    expect(normalizeWhitespace('  Hola \n  mundo ')).toBe('Hola mundo');
    expect(normalizeMarkup('Hola   <em>costa</em>  ,  mar ')).toBe('Hola <em>costa</em>, mar');
  });

  it('escapa y decodifica entidades básicas', () => {
    expect(escapeHtmlText('a < b & c > d')).toBe('a &lt; b &amp; c &gt; d');
    expect(decodeHtmlEntities('&lt;em&gt;&amp;&nbsp;x')).toBe('<em>& x');
  });

  it('quita el marcado permitido y devuelve texto plano', () => {
    expect(stripMarkup('La <em>costa</em> y <strong>el</strong> <a href="/x">faro</a>')).toBe('La costa y el faro');
  });

  it('sanea un marcado dejando solo em, strong y a', () => {
    const clean = sanitizeMarkup('Hola <script>alert(1)</script><b>mundo</b> <em>mar</em> <a href="javascript:alert(1)">x</a>');
    // <b> se convierte en <strong> permitido y el enlace javascript: se desenvuelve.
    expect(clean).toBe('Hola <strong>mundo</strong> <em>mar</em> x');
    expect(countMarkupTags(clean)).toMatchObject({ em: 1, strong: 1, a: 0, total: 2 });
  });

  it('markupToFragment crea nodos seguros y añade rel a los enlaces', () => {
    const fragment = markupToFragment('<em>costa</em> <a href="https://ejemplo.org">faro</a>', document);
    const container = document.createElement('div');
    container.appendChild(fragment);
    expect(container.querySelector('em')?.textContent).toBe('costa');
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://ejemplo.org');
    expect(link?.getAttribute('rel')).toContain('noopener');
    expect(link?.getAttribute('target')).toBe('_blank');
  });

  it('serializeMarkupNode desenvuelve etiquetas no permitidas y conserva su texto', () => {
    const container = document.createElement('div');
    container.innerHTML = '<p>Un <span>trozo</span> <i>en cursiva</i></p>';
    expect(serializeMarkupNode(container.querySelector('p')!)).toBe('Un trozo <em>en cursiva</em>');
  });
});

describe('cleanModelTranslation', () => {
  it('acepta una traducción limpia sin avisos', () => {
    const result = cleanModelTranslation('La <em>costa</em> amaneció', 'La <em>costa</em> amaneció');
    expect(result.text).toBe('La <em>costa</em> amaneció');
    expect(result.warnings).toEqual([]);
  });

  it('quita bloques de código y lo avisa', () => {
    const result = cleanModelTranslation('```\nLa costa amaneció\n```', 'La costa amaneció');
    expect(result.text).toBe('La costa amaneció');
    expect(result.warnings).toContain('code-fence-removed');
  });

  it('quita preámbulos como «Aquí tienes la traducción:»', () => {
    const result = cleanModelTranslation('Aquí tienes la traducción:\nLa costa amaneció', 'La costa amaneció');
    expect(result.text).toBe('La costa amaneció');
    expect(result.warnings).toContain('preamble-removed');
  });

  it('quita comentarios finales entre paréntesis', () => {
    const result = cleanModelTranslation('La costa amaneció\n(Nota: he mantenido el tono)', 'La costa amaneció');
    expect(result.text).toBe('La costa amaneció');
    expect(result.warnings).toContain('commentary-removed');
  });

  it('quita comillas envolventes solo si el original no iba entrecomillado', () => {
    const result = cleanModelTranslation('"The coast dawned"', 'La costa amaneció');
    expect(result.text).toBe('The coast dawned');
    expect(result.warnings).toContain('quotes-removed');
    const keep = cleanModelTranslation('«La costa»', '«La costa»');
    expect(keep.text).toBe('«La costa»');
  });

  it('lanza error de contenido si la respuesta está vacía', () => {
    expect(() => cleanModelTranslation('   ', 'La costa')).toThrowError(TranslationOutputError);
    try {
      cleanModelTranslation('   ', 'La costa');
    } catch (error) {
      expect((error as TranslationOutputError).code).toBe('empty');
    }
  });

  it('lanza error de comentario si el modelo se niega o solo comenta', () => {
    for (const raw of ['Lo siento, pero no puedo traducir este texto.', 'Nota: el fragmento es ambiguo.']) {
      try {
        cleanModelTranslation(raw, 'La costa');
        throw new Error('debería haber lanzado');
      } catch (error) {
        expect(error).toBeInstanceOf(TranslationOutputError);
        expect((error as TranslationOutputError).code).toBe('commentary');
      }
    }
  });

  it('avisa cuando se pierden etiquetas del original', () => {
    const result = cleanModelTranslation('The coast dawned', 'La <em>costa</em> amaneció');
    expect(result.text).toBe('The coast dawned');
    expect(result.warnings).toContain('tags-lost');
  });

  it('con preserveTags false devuelve texto plano y avisa si había etiquetas', () => {
    const result = cleanModelTranslation('La <em>costa</em>', 'La <em>costa</em>', { preserveTags: false });
    expect(result.text).toBe('La costa');
    expect(result.warnings).toContain('tags-lost');
  });
});

describe('normalizeParagraphs y tandas de varios párrafos', () => {
  it('conserva las líneas en blanco entre párrafos y normaliza dentro de cada uno', () => {
    expect(normalizeParagraphs('Hola   <em>costa</em> ,\n\n  segunda   frase  \n\n\n tercera ')).toBe(
      'Hola <em>costa</em>,\n\nsegunda frase\n\ntercera',
    );
  });
  it('con preserveTags false deja texto plano por párrafo', () => {
    expect(normalizeParagraphs('La <em>costa</em>\n\nEl <strong>faro</strong>', false)).toBe('La costa\n\nEl faro');
  });
  it('cleanParagraphTranslations limpia cada párrafo por separado y los une con una línea en blanco', () => {
    const result = cleanParagraphTranslations(
      'The coast dawned\n\nThe <em>lighthouse</em> shone',
      'La costa amaneció\n\nEl <em>faro</em> brilló',
    );
    expect(result.text).toBe('The coast dawned\n\nThe <em>lighthouse</em> shone');
    expect(result.warnings).toEqual([]);
    expect(result.sourceTags.em).toBe(1);
    expect(result.outputTags.em).toBe(1);
  });
  it('quita preámbulo y comillas en cada párrafo y acumula los avisos sin repetirlos', () => {
    const result = cleanParagraphTranslations(
      'Aquí tienes la traducción:\n\n"The coast"\n\n"El faro"',
      'La costa\n\nEl faro',
    );
    expect(result.text).toBe('The coast\n\nEl faro');
    expect(result.warnings.filter((w) => w === 'quotes-removed')).toHaveLength(1);
  });
  it('con un solo párrafo delega en cleanModelTranslation', () => {
    const result = cleanParagraphTranslations('"The coast"', 'La costa');
    expect(result.text).toBe('The coast');
    expect(result.warnings).toContain('quotes-removed');
  });
  it('lanza error si la respuesta es solo espacios', () => {
    expect(() => cleanParagraphTranslations('  \n\n  ', 'La costa\n\nEl faro')).toThrowError(TranslationOutputError);
  });
});
