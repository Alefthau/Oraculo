import { describe, expect, it } from 'vitest';
import {
  isbn10To13,
  isbn13To10,
  isbnsEqual,
  isValidIsbn,
  languagesMatch,
  normalizeAuthorName,
  normalizeIsbn,
  normalizeLanguage,
  normalizePublisher,
  normalizeSeriesName,
  normalizeText,
  normalizeTitle,
  normalizeTitleFull,
  parseFileName,
  splitTitle,
  stripLeadingArticle,
  toIsbn13,
  yearFromDate,
} from './normalize';

describe('normalización de texto (ES/EN)', () => {
  it('pasa a minúsculas y quita acentos y signos', () => {
    expect(normalizeText('El Nombre del VIENTO: Crónica')).toBe('el nombre del viento cronica');
    expect(normalizeText('  ¿Cien años de soledad?  ')).toBe('cien anos de soledad');
  });
  it('quita artículos iniciales solo si hay más palabras', () => {
    expect(stripLeadingArticle('el nombre del viento')).toBe('nombre del viento');
    expect(stripLeadingArticle('la')).toBe('la');
    expect(stripLeadingArticle('the hobbit')).toBe('hobbit');
  });
  it('separa título y subtítulo por dos puntos o guion', () => {
    expect(splitTitle('El nombre del viento: Crónica del asesino de reyes')).toEqual({
      main: 'El nombre del viento',
      subtitle: 'Crónica del asesino de reyes',
    });
    expect(splitTitle('Dune - Edición especial')).toEqual({ main: 'Dune', subtitle: 'Edición especial' });
    expect(splitTitle('Cien años de soledad')).toEqual({ main: 'Cien años de soledad' });
  });
  it('normaliza el título principal y el completo', () => {
    expect(normalizeTitle('El nombre del viento: Crónica del asesino de reyes')).toBe('nombre del viento');
    expect(normalizeTitleFull('El nombre del viento: Crónica del asesino de reyes')).toBe(
      'nombre del viento cronica del asesino de reyes',
    );
    expect(normalizeTitle('Harry Potter y la piedra filosofal')).toBe('harry potter y la piedra filosofal');
  });
  it('reordena «Apellido, Nombre» y quita acentos', () => {
    expect(normalizeAuthorName('Rothfuss, Patrick')).toBe('patrick rothfuss');
    expect(normalizeAuthorName('García Márquez, Gabriel')).toBe('gabriel garcia marquez');
    expect(normalizeAuthorName('Patrick Rothfuss')).toBe('patrick rothfuss');
    expect(normalizeAuthorName('García Márquez, Gabriel, Jr.')).toBe('gabriel jr garcia marquez');
  });
  it('normaliza nombres de serie sin artículo inicial', () => {
    expect(normalizeSeriesName('La Saga de Harry Potter')).toBe('saga de harry potter');
    expect(normalizeSeriesName('Crónica del Asesino de Reyes')).toBe('cronica del asesino de reyes');
  });
  it('reconoce idiomas en español, inglés y códigos MARC', () => {
    expect(normalizeLanguage('spa')).toBe('es');
    expect(normalizeLanguage('Inglés')).toBe('en');
    expect(normalizeLanguage('en-US')).toBe('en');
    expect(normalizeLanguage('gre')).toBe('el');
    expect(normalizeLanguage('')).toBeUndefined();
    expect(normalizeLanguage('und')).toBeUndefined();
    expect(normalizeLanguage('zxx')).toBeUndefined();
    expect(languagesMatch('es', 'spa')).toBe(true);
    expect(languagesMatch('es', 'eng')).toBe(false);
    expect(languagesMatch('es', undefined)).toBe(false);
  });
  it('extrae el año de fechas variadas', () => {
    expect(yearFromDate('2024')).toBe(2024);
    expect(yearFromDate('15 de marzo de 2007')).toBe(2007);
    expect(yearFromDate(1998)).toBe(1998);
    expect(yearFromDate('sin fecha')).toBeUndefined();
  });
  it('normaliza editoriales quitando formas jurídicas y palabras genéricas', () => {
    expect(normalizePublisher('Ediciones B, S.A.')).toBe('b');
    expect(normalizePublisher('Penguin Books')).toBe('penguin');
    expect(normalizePublisher('Debolsillo')).toBe('debolsillo');
  });
});

describe('ISBN', () => {
  it('deja solo dígitos y la X final y rechaza longitudes raras', () => {
    expect(normalizeIsbn('978-84-663-5402-8')).toBe('9788466354028');
    expect(normalizeIsbn('84-204-6457-1')).toBe('8420464571');
    expect(normalizeIsbn('080442957X')).toBe('080442957X');
    expect(normalizeIsbn('12345')).toBeNull();
  });
  it('valida dígitos de control de ISBN-10 y ISBN-13', () => {
    expect(isValidIsbn('9788466354028')).toBe(true);
    expect(isValidIsbn('978-84-663-5402-8')).toBe(true);
    expect(isValidIsbn('080442957X')).toBe(true);
    expect(isValidIsbn('9788466354029')).toBe(false);
    expect(isValidIsbn('0804429571')).toBe(false);
  });
  it('convierte ISBN-10 a ISBN-13 y vuelta', () => {
    expect(isbn10To13('080442957X')).toBe('9780804429573');
    expect(isbn13To10('9780804429573')).toBe('080442957X');
    expect(toIsbn13('84-204-6457-1')).toMatch(/^978842046457\d$/);
    expect(toIsbn13('9788466354028')).toBe('9788466354028');
    expect(isbn13To10('9791234567896')).toBeNull();
  });
  it('compara ISBN-10 con ISBN-13 como iguales', () => {
    expect(isbnsEqual('080442957X', '978-0-8044-2957-3')).toBe(true);
    expect(isbnsEqual('9788466354028', '9788466354029')).toBe(false);
    expect(isbnsEqual(undefined, '9788466354028')).toBe(false);
  });
});

describe('nombres de archivo', () => {
  it('lee «Autor - Título (año).epub»', () => {
    expect(parseFileName('Patrick Rothfuss - El nombre del viento (2007).epub')).toEqual({
      title: 'El nombre del viento',
      author: 'Patrick Rothfuss',
      year: 2007,
    });
  });
  it('lee «Título - Autor [Calibre] (2019).epub» con título que empieza por artículo', () => {
    expect(parseFileName('El nombre del viento - Patrick Rothfuss [Calibre] (2019).epub')).toEqual({
      title: 'El nombre del viento',
      author: 'Patrick Rothfuss',
      year: 2019,
    });
  });
  it('limpia etiquetas de descarga y guiones bajos', () => {
    expect(parseFileName('Cien_anos_de_soledad_(z-lib.org).epub')).toEqual({
      title: 'Cien anos de soledad',
    });
  });
  it('tolera nombres raros sin autor ni año', () => {
    expect(parseFileName('libro_sin_formato.epub')).toEqual({ title: 'libro sin formato' });
    expect(parseFileName('')).toEqual({ title: '' });
  });
});
