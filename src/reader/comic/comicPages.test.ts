import { describe, expect, it } from 'vitest';
import {
  buildSpreads,
  comicImageMime,
  isComicImage,
  isJunkComicEntry,
  naturalCompare,
  parseComicFileName,
  parseComicInfoXml,
  sortComicPages,
  spreadIndexForPage,
} from './comicPages';

describe('páginas de cómic', () => {
  it('ordena de forma natural 1, 2, 10 y no 1, 10, 2', () => {
    const names = ['10.jpg', '2.jpg', '1.jpg', 'página 11.png', 'página 3.png'];
    expect([...names].sort(naturalCompare)).toEqual(['1.jpg', '2.jpg', '10.jpg', 'página 3.png', 'página 11.png']);
  });

  it('filtra entradas basura y no imágenes', () => {
    expect(isComicImage('01.JPG')).toBe(true);
    expect(isComicImage('pagina.webp')).toBe(true);
    expect(isComicImage('portada.avif')).toBe(true);
    expect(isComicImage('ComicInfo.xml')).toBe(false);
    expect(isComicImage('leeme.txt')).toBe(false);
    expect(isJunkComicEntry('__MACOSX/01.jpg')).toBe(true);
    expect(isJunkComicEntry('._01.jpg')).toBe(true);
    expect(isJunkComicEntry('carpeta/01.jpg')).toBe(false);
    expect(comicImageMime('a.png')).toBe('image/png');
    expect(comicImageMime('a.webp')).toBe('image/webp');
    expect(comicImageMime('a.gif')).toBe('image/gif');
    expect(comicImageMime('a.avif')).toBe('image/avif');
    expect(comicImageMime('a.jpg')).toBe('image/jpeg');
  });

  it('ordena y limpia la lista de páginas de un CBZ', () => {
    const entries = ['ComicInfo.xml', '10.jpg', '2.jpg', '1.jpg', '__MACOSX/._1.jpg', '._2.jpg', 'leeme.txt', '3.png'];
    expect(sortComicPages(entries)).toEqual(['1.jpg', '2.jpg', '3.png', '10.jpg']);
  });

  it('lee ComicInfo.xml con sus campos habituales', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<ComicInfo>
  <Title>El faro de hierro</Title>
  <Series>Las crónicas del muelle</Series>
  <Number>3</Number>
  <Writer>Marta Salinas</Writer>
  <Publisher>Ediciones Faro</Publisher>
  <Summary>Una vigilante del puerto.</Summary>
  <Year>2024</Year>
  <Month>5</Month>
  <Genre>Aventura, Misterio</Genre>
  <LanguageISO>es</LanguageISO>
  <PageCount>10</PageCount>
</ComicInfo>`;
    const info = parseComicInfoXml(xml);
    expect(info).toEqual({
      title: 'El faro de hierro',
      series: 'Las crónicas del muelle',
      number: 3,
      writer: 'Marta Salinas',
      publisher: 'Ediciones Faro',
      summary: 'Una vigilante del puerto.',
      year: 2024,
      month: 5,
      genre: ['Aventura', 'Misterio'],
      language: 'es',
      pageCount: 10,
    });
  });

  it('ignora un ComicInfo.xml dañado o con otra raíz', () => {
    expect(parseComicInfoXml('<ComicInfo><Title>roto</ComicInfo>')).toBeUndefined();
    expect(parseComicInfoXml('<Otra><Title>x</Title></Otra>')).toBeUndefined();
    expect(parseComicInfoXml('')).toBeUndefined();
  });

  it('deduce serie y número del nombre del archivo', () => {
    expect(parseComicFileName('Sandman - 03.cbz')).toMatchObject({ series: 'Sandman', number: 3 });
    expect(parseComicFileName('Sandman #12.cbr')).toMatchObject({ number: 12 });
    expect(parseComicFileName('Sandman v02 (2020).cbz')).toMatchObject({ number: 2 });
    expect(parseComicFileName('Sandman tomo 3.cbz')).toMatchObject({ number: 3 });
    const plain = parseComicFileName('El faro de hierro.cbz');
    expect(plain.base).toBe('El faro de hierro');
    expect(plain.number).toBeUndefined();
  });

  it('agrupa pliegos con portada sola y empareja el resto', () => {
    expect(buildSpreads(5, { doublePage: true })).toEqual([[0], [1, 2], [3, 4]]);
    expect(buildSpreads(4, { doublePage: true })).toEqual([[0], [1, 2], [3]]);
    expect(buildSpreads(5, { doublePage: true, coverAlone: false })).toEqual([[0, 1], [2, 3], [4]]);
    expect(buildSpreads(4, { doublePage: false })).toEqual([[0], [1], [2], [3]]);
    expect(buildSpreads(1, { doublePage: true })).toEqual([[0]]);
    expect(buildSpreads(0, { doublePage: true })).toEqual([]);
  });

  it('encuentra el pliego que contiene cada página', () => {
    const spreads = buildSpreads(5, { doublePage: true });
    expect(spreadIndexForPage(spreads, 0)).toBe(0);
    expect(spreadIndexForPage(spreads, 1)).toBe(1);
    expect(spreadIndexForPage(spreads, 2)).toBe(1);
    expect(spreadIndexForPage(spreads, 4)).toBe(2);
    expect(spreadIndexForPage(spreads, 99)).toBe(0);
  });
});
