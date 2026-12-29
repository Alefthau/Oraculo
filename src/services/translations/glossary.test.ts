import { describe, expect, it } from 'vitest';
import type { GlossaryEntry } from '@/models';
import {
  findMissedGlossaryTerms,
  glossaryForPrompt,
  glossaryKey,
  glossaryToCsv,
  glossaryToJson,
  glossaryToText,
  mergeGlossaryDrafts,
  parseGlossaryCsv,
  parseGlossaryImport,
  parseGlossaryJson,
  parseGlossaryText,
  relevantGlossaryEntries,
  textContainsTerm,
} from './glossary';

function entry(source: string, target: string, note?: string): GlossaryEntry {
  return {
    id: `gl:${source}`,
    source,
    target,
    note,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('parseGlossaryText', () => {
  it('acepta =, ->, →, : y tabulador, e ignora comentarios y líneas vacías', () => {
    const drafts = parseGlossaryText(
      ['# glosario', 'lighthouse = faro', 'mist -> niebla', 'harbour → puerto', 'tide: marea', 'fog\tbruma', '', 'sin separador'].join('\n'),
    );
    expect(drafts).toEqual([
      { source: 'lighthouse', target: 'faro' },
      { source: 'mist', target: 'niebla' },
      { source: 'harbour', target: 'puerto' },
      { source: 'tide', target: 'marea' },
      { source: 'fog', target: 'bruma' },
    ]);
  });

  it('descarta líneas sin traducción', () => {
    expect(parseGlossaryText('faro = ')).toEqual([]);
  });
});

describe('parseGlossaryCsv', () => {
  it('lee con cabecera en español y respeta comillas, comas y saltos de línea', () => {
    const csv = [
      'original,traduccion,notas',
      'lighthouse,"faro, del puerto","Solo en la costa"',
      '"old tide","marea vieja","Nota con ""comillas""',
      'y salto"',
    ].join('\n');
    const drafts = parseGlossaryCsv(csv);
    expect(drafts).toHaveLength(2);
    expect(drafts[0]).toEqual({ source: 'lighthouse', target: 'faro, del puerto', note: 'Solo en la costa' });
    expect(drafts[1].note).toContain('"comillas"');
    expect(drafts[1].note).toContain('salto');
  });

  it('lee sin cabecera y con punto y coma', () => {
    const drafts = parseGlossaryCsv('lighthouse;faro\nmist;niebla');
    expect(drafts).toEqual([
      { source: 'lighthouse', target: 'faro' },
      { source: 'mist', target: 'niebla' },
    ]);
  });
});

describe('parseGlossaryJson', () => {
  it('lee una lista de objetos con claves en español o inglés', () => {
    const drafts = parseGlossaryJson(
      JSON.stringify([
        { source: 'lighthouse', target: 'faro', note: 'puerto' },
        { original: 'mist', traduccion: 'niebla' },
        { termino: 'tide', term: '', preferida: 'marea' },
      ]),
    );
    expect(drafts).toEqual([
      { source: 'lighthouse', target: 'faro', note: 'puerto' },
      { source: 'mist', target: 'niebla' },
      { source: 'tide', target: 'marea' },
    ]);
  });

  it('lee un mapa { original: traducción } y devuelve [] si el JSON es inválido', () => {
    expect(parseGlossaryJson('{"lighthouse":"faro","mist":"niebla"}')).toEqual([
      { source: 'lighthouse', target: 'faro' },
      { source: 'mist', target: 'niebla' },
    ]);
    expect(parseGlossaryJson('{no es json')).toEqual([]);
  });
});

describe('parseGlossaryImport', () => {
  it('autodetecta JSON, CSV y texto', () => {
    expect(parseGlossaryImport('[{"source":"a","target":"b"}]')).toEqual([{ source: 'a', target: 'b' }]);
    expect(parseGlossaryImport('original,traduccion\n"lighthouse","faro"\nmist,niebla')).toHaveLength(2);
    expect(parseGlossaryImport('lighthouse = faro\nmist = niebla')).toHaveLength(2);
    expect(parseGlossaryImport('solo texto sin separador', 'text')).toEqual([]);
  });
});

describe('exportación del glosario', () => {
  const entries = [entry('lighthouse', 'faro', 'Solo en la costa'), entry('mist', 'niebla')];

  it('exporta CSV con cabecera y escapado', () => {
    const csv = glossaryToCsv(entries);
    expect(csv.split('\n')[0]).toBe('original,traduccion,notas');
    expect(csv).toContain('lighthouse,faro,Solo en la costa');
    expect(parseGlossaryCsv(csv)).toEqual([
      { source: 'lighthouse', target: 'faro', note: 'Solo en la costa' },
      { source: 'mist', target: 'niebla' },
    ]);
  });

  it('exporta JSON reimportable y texto legible', () => {
    const json = glossaryToJson(entries);
    expect(JSON.parse(json)).toEqual([
      { source: 'lighthouse', target: 'faro', note: 'Solo en la costa' },
      { source: 'mist', target: 'niebla' },
    ]);
    expect(parseGlossaryJson(json)).toEqual([
      { source: 'lighthouse', target: 'faro', note: 'Solo en la costa' },
      { source: 'mist', target: 'niebla' },
    ]);
    expect(glossaryToText(entries)).toContain('lighthouse = faro # Solo en la costa');
  });
});

describe('mergeGlossaryDrafts', () => {
  it('fusiona por término sin distinguir mayúsculas y conserva el id existente', () => {
    const merged = mergeGlossaryDrafts([entry('Lighthouse', 'faro')], [
      { source: 'lighthouse', target: 'faro del puerto' },
      { source: 'mist', target: 'niebla' },
    ]);
    expect(merged).toHaveLength(2);
    const lighthouse = merged.find((item) => item.source.toLowerCase() === 'lighthouse');
    expect(lighthouse?.target).toBe('faro del puerto');
    expect(lighthouse?.existingId).toBe('gl:Lighthouse');
    expect(merged.find((item) => item.source === 'mist')?.existingId).toBeUndefined();
  });

  it('con replace sustituye todo el glosario', () => {
    const replaced = mergeGlossaryDrafts([entry('tide', 'marea')], [{ source: 'mist', target: 'niebla' }], 'replace');
    expect(replaced).toEqual([{ source: 'mist', target: 'niebla', note: undefined, existingId: undefined }]);
  });
});

describe('glosario y texto', () => {
  it('glossaryKey normaliza mayúsculas, tildes y espacios', () => {
    expect(glossaryKey('  Faro  Viejo ')).toBe(glossaryKey('faro viejo'));
    expect(glossaryKey('Marea')).toBe('marea');
  });

  it('textContainsTerm respeta límites de palabra y frases', () => {
    expect(textContainsTerm('La niebla espesa cubría el faro.', 'niebla')).toBe(true);
    expect(textContainsTerm('La niebla espesa cubría el faro.', 'NIEBLA')).toBe(true);
    expect(textContainsTerm('La niebla espesa cubría el faro.', 'nieblas')).toBe(false);
    expect(textContainsTerm('La niebla espesa cubría el faro.', 'faro')).toBe(true);
    expect(textContainsTerm('Un farolillo de aceite.', 'faro')).toBe(false);
    expect(textContainsTerm('El faro viejo del muelle.', 'faro viejo')).toBe(true);
    expect(textContainsTerm('', 'faro')).toBe(false);
  });

  it('relevantGlossaryEntries solo incluye términos presentes en el texto o el contexto', () => {
    const entries = [entry('lighthouse', 'faro'), entry('mist', 'niebla'), entry('tide', 'marea')];
    const relevant = relevantGlossaryEntries(entries, 'The lighthouse stood still.', 'A thick mist rolled in.');
    expect(relevant.map((item) => item.source)).toEqual(['lighthouse', 'mist']);
  });

  it('findMissedGlossaryTerms señala los términos que no se respetaron', () => {
    const entries = [entry('lighthouse', 'faro'), entry('mist', 'niebla'), entry('tide', 'marea')];
    const missed = findMissedGlossaryTerms(entries, 'The lighthouse was lost in the mist.', 'El faro se perdió en la bruma.');
    expect(missed).toEqual(['mist']);
    expect(findMissedGlossaryTerms(entries, 'The lighthouse was lost in the mist.', 'El faro se perdió en la niebla.')).toEqual([]);
  });

  it('glossaryForPrompt genera líneas con nota opcional', () => {
    expect(glossaryForPrompt([entry('lighthouse', 'faro', 'solo en la costa'), entry('mist', 'niebla')])).toEqual([
      '- «lighthouse» → «faro» (solo en la costa)',
      '- «mist» → «niebla»',
    ]);
  });
});
