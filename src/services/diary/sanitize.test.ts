import { describe, expect, it } from 'vitest';
import { diaryPlainText, isDiaryContentEmpty, sanitizeDiaryHtml } from './sanitize';

describe('saneado del HTML del diario', () => {
  it('conserva todas las etiquetas de la lista blanca', () => {
    const html =
      '<h2>Día 1</h2><p><strong>Negrita</strong> <b>b</b> <em>cursiva</em> <i>i</i> <u>sub</u> <s>tach</s> <strike>strike</strike> <del>del</del></p><div><span>span</span></div><ul><li>uno</li></ul><ol><li>dos</li></ol><blockquote>cita</blockquote><h3>tres</h3><p>a<br>b</p>';
    const clean = sanitizeDiaryHtml(html);
    for (const tag of ['<h2>', '<strong>', '<b>', '<em>', '<i>', '<u>', '<s>', '<strike>', '<del>', '<span>', '<ul>', '<ol>', '<li>', '<blockquote>', '<h3>', '<br>']) {
      expect(clean).toContain(tag);
    }
    expect(clean).toContain('<h2>Día 1</h2>');
    expect(clean).toContain('<blockquote>cita</blockquote>');
  });

  it('elimina script, style, iframe, object y embed con su contenido', () => {
    const clean = sanitizeDiaryHtml(
      '<p>Antes</p><script>alert("x")</script><style>p{color:red}</style><iframe src="https://mal.example"></iframe><object data="x"></object><embed src="y"><p>Después</p>',
    );
    expect(clean).toBe('<p>Antes</p><p>Después</p>');
    expect(clean).not.toMatch(/alert|iframe|object|embed|style/);
  });

  it('elimina atributos on* y enlaces javascript:', () => {
    const clean = sanitizeDiaryHtml('<p onclick="alert(1)" onmouseover="x()">Hola</p><a href="javascript:alert(1)">malo</a>');
    expect(clean).toBe('<p>Hola</p>malo');
    expect(clean).not.toMatch(/onclick|onmouseover|javascript/i);
  });

  it('conserva enlaces http y https con rel y target seguros', () => {
    const clean = sanitizeDiaryHtml('<p><a href="https://pliego.example/libro">Web</a> y <a href="http://example.org">otra</a></p>');
    expect(clean).toContain('<a href="https://pliego.example/libro" rel="noopener noreferrer" target="_blank">Web</a>');
    expect(clean).toContain('<a href="http://example.org" rel="noopener noreferrer" target="_blank">otra</a>');
  });

  it('conserva la sangría con data-indent y convierte un style controlado en data-indent', () => {
    expect(sanitizeDiaryHtml('<p data-indent="2">Sangrado</p>')).toBe('<p data-indent="2">Sangrado</p>');
    expect(sanitizeDiaryHtml('<p style="margin-left: 72px; color: red">Sangrado</p>')).toBe('<p data-indent="3">Sangrado</p>');
    expect(sanitizeDiaryHtml('<div style="padding-left: 24px">Uno</div>')).toBe('<div data-indent="1">Uno</div>');
    // Un data-indent desmesurado o no numérico se descarta.
    expect(sanitizeDiaryHtml('<p data-indent="99">X</p>')).toBe('<p>X</p>');
    expect(sanitizeDiaryHtml('<p data-indent="dos">X</p>')).toBe('<p>X</p>');
  });

  it('conserva casillas y opciones tipo radio (casillas con data-radio) y descarta otros inputs', () => {
    const clean = sanitizeDiaryHtml(
      '<div class="diary-check"><label><input type="checkbox" checked onclick="x()"><span>Hecho</span></label></div><div class="diary-option"><label><input type="checkbox" data-radio="g1ab"><span>Opción A</span></label></div><input type="text" value="no"><input type="checkbox" data-radio="javascript:alert(1)">',
    );
    expect(clean).toContain('<div class="diary-check"><label><input type="checkbox" checked><span>Hecho</span></label></div>');
    expect(clean).toContain('<div class="diary-option"><label><input type="checkbox" data-radio="g1ab"><span>Opción A</span></label></div>');
    expect(clean).not.toContain('type="text"');
    expect(clean).not.toContain('javascript');
    expect(clean).not.toContain('onclick');
  });

  it('desenvuelve etiquetas desconocidas conservando su texto y elimina imágenes', () => {
    const clean = sanitizeDiaryHtml('<article><p>Texto <mark>marcado</mark></p><img src="x" onerror="alert(1)"><table><tr><td>celda</td></tr></table></article>');
    expect(clean).toBe('<p>Texto marcado</p>celda');
  });

  it('escapa el texto con signos de menor y mayor', () => {
    expect(sanitizeDiaryHtml('<p>2 &lt; 3 &amp; 4 &gt; 1</p>')).toBe('<p>2 &lt; 3 &amp; 4 &gt; 1</p>');
    expect(sanitizeDiaryHtml('<p>a < b</p>')).toBe('<p>a &lt; b</p>');
  });

  it('produce texto plano legible con saltos de bloque y casillas marcadas', () => {
    const html =
      '<h2>Título</h2><p>Uno<br>Dos</p><ul><li>A</li><li>B</li></ul><div class="diary-check"><label><input type="checkbox" checked><span>Hecho</span></label></div><script>malo()</script>';
    const text = diaryPlainText(html);
    expect(text).toContain('Título');
    expect(text).toContain('Uno\nDos');
    expect(text).toContain('[x] Hecho');
    expect(text).not.toContain('malo');
  });

  it('detecta entradas vacías', () => {
    expect(isDiaryContentEmpty('', '<p><br></p>')).toBe(true);
    expect(isDiaryContentEmpty('', '<p>&nbsp;</p>')).toBe(true);
    expect(isDiaryContentEmpty('Hola', '')).toBe(false);
    expect(isDiaryContentEmpty('', '<p>Algo</p>')).toBe(false);
    expect(isDiaryContentEmpty('', '<div class="diary-check"><label><input type="checkbox"><span>tarea</span></label></div>')).toBe(false);
  });
});
