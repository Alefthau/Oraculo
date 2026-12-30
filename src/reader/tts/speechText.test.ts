import { describe, expect, it } from 'vitest';
import {
  extractSpeechChunks,
  normalizeSpeechText,
  SPEECH_PART_MAX_LENGTH,
  splitSpeechText,
} from './speechText';

function docFrom(html: string): Document {
  const doc = document.implementation.createHTMLDocument('capítulo');
  doc.body.innerHTML = html;
  return doc;
}

describe('normalizeSpeechText', () => {
  it('junta espacios, saltos de línea y tabulaciones', () => {
    expect(normalizeSpeechText('  Hola\n\t  mundo \r\n de   nuevo ')).toBe('Hola mundo de nuevo');
  });

  it('devuelve cadena vacía si solo hay espacios', () => {
    expect(normalizeSpeechText(' \n\t ')).toBe('');
  });
});

describe('splitSpeechText', () => {
  it('devuelve una lista vacía para texto vacío', () => {
    expect(splitSpeechText('')).toEqual([]);
    expect(splitSpeechText('   \n ')).toEqual([]);
  });

  it('deja intacta una frase corta', () => {
    expect(splitSpeechText('Érase una vez un faro.', 220)).toEqual(['Érase una vez un faro.']);
  });

  it('agrupa frases cortas hasta el límite y no pierde palabras', () => {
    const text = 'Uno. Dos. Tres. Cuatro. Cinco. Seis. Siete. Ocho. Nueve. Diez.';
    const parts = splitSpeechText(text, 40);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(40);
    expect(parts.join(' ')).toBe(text);
  });

  it('parte por palabras una frase más larga que el límite', () => {
    const words = Array.from({ length: 80 }, (_, index) => `palabra${index}`);
    const parts = splitSpeechText(`${words.join(' ')}.`, 60);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(60);
    expect(parts.join(' ')).toBe(`${words.join(' ')}.`);
  });

  it('respeta el límite por defecto de 220 caracteres', () => {
    const text = 'Una frase bastante larga que se repite para superar el límite. '.repeat(12).trim();
    const parts = splitSpeechText(text);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(SPEECH_PART_MAX_LENGTH);
    expect(normalizeSpeechText(parts.join(' '))).toBe(normalizeSpeechText(text));
  });

  it('nunca baja de 40 caracteres aunque se pida un límite menor', () => {
    const words = Array.from({ length: 30 }, (_, index) => `v${index}`);
    const parts = splitSpeechText(words.join(' '), 10);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(40);
    expect(parts.join(' ')).toBe(words.join(' '));
  });
});

describe('extractSpeechChunks', () => {
  it('extrae párrafos, títulos, elementos de lista y citas en orden de lectura', () => {
    const doc = docFrom(`
      <h1>Capítulo <em>uno</em></h1>
      <p>Primer   párrafo.</p>
      <ul><li>Elemento A</li><li>Elemento B</li></ul>
      <blockquote><p>Cita recordada.</p></blockquote>
      <figure><img src="x.png" alt=""><figcaption>Pie de foto</figcaption></figure>
    `);
    const chunks = extractSpeechChunks(doc);
    expect(chunks.map((chunk) => chunk.text)).toEqual([
      'Capítulo uno',
      'Primer párrafo.',
      'Elemento A',
      'Elemento B',
      'Cita recordada.',
      'Pie de foto',
    ]);
    expect(chunks[0].element.tagName).toBe('H1');
    expect(chunks[4].element.tagName).toBe('P');
  });

  it('salta los bloques que solo contienen otros bloques', () => {
    const doc = docFrom('<div><p>Dentro del div.</p><div><p>Más adentro.</p></div></div>');
    const chunks = extractSpeechChunks(doc);
    expect(chunks.map((chunk) => chunk.text)).toEqual(['Dentro del div.', 'Más adentro.']);
  });

  it('ignora código, navegación, elementos ocultos y SVG', () => {
    const doc = docFrom(`
      <nav><p>Menú de navegación</p></nav>
      <script>alert('no')</script>
      <style>.x { color: red; }</style>
      <p hidden>Oculto</p>
      <p aria-hidden="true">Solo decorativo</p>
      <svg><text>Texto vectorial</text></svg>
      <p>Visible.</p>
      <template><p>Plantilla</p></template>
    `);
    const chunks = extractSpeechChunks(doc);
    expect(chunks.map((chunk) => chunk.text)).toEqual(['Visible.']);
  });

  it('omite las traducciones bilingües insertadas dentro de un párrafo', () => {
    const doc = docFrom(`
      <p>Hola mundo.<span class="pliego-bilingual-translation">Hello world.</span></p>
      <p class="pliego-bilingual-translation">Párrafo traducido entero.</p>
    `);
    const chunks = extractSpeechChunks(doc);
    expect(chunks.map((chunk) => chunk.text)).toEqual(['Hola mundo.']);
  });

  it('usa el texto completo del cuerpo si no hay bloques reconocidos', () => {
    const doc = docFrom('<section>Texto suelto sin párrafos.</section>');
    const chunks = extractSpeechChunks(doc);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toBe('Texto suelto sin párrafos.');
    expect(chunks[0].element).toBe(doc.body);
  });

  it('devuelve una lista vacía si el capítulo no tiene texto', () => {
    const doc = docFrom('<p>   </p><img src="portada.png" alt="">');
    expect(extractSpeechChunks(doc)).toEqual([]);
  });

  it('lee celdas de tabla y bloques de código con texto', () => {
    const doc = docFrom('<table><tr><td>Celda 1</td><th>Celda 2</th></tr></table><pre>const x = 1;</pre>');
    const chunks = extractSpeechChunks(doc);
    expect(chunks.map((chunk) => chunk.text)).toEqual(['Celda 1', 'Celda 2', 'const x = 1;']);
  });
});
