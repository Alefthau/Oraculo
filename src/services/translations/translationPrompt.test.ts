import { describe, expect, it } from 'vitest';
import type { GlossaryEntry } from '@/models';
import { buildTranslationPrompt, CONTEXT_MAX_CHARS, languageName, styleInstruction } from './translationPrompt';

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

describe('buildTranslationPrompt', () => {
  const glossary = [entry('lighthouse', 'faro', 'solo en la costa'), entry('tide', 'marea')];

  it('pide traducir solo el fragmento, sin resumir y conservando el formato', () => {
    const prompt = buildTranslationPrompt({
      text: 'The <em>lighthouse</em> stood in the mist.',
      languageFrom: 'en',
      languageTo: 'es',
      style: 'literary',
      glossary,
    });
    const [system, user] = prompt.messages;
    expect(system.role).toBe('system');
    expect(system.content).toContain('Traduces textos de libros del Inglés al Español');
    expect(system.content).toContain('Traduce únicamente el contenido que aparece entre <texto_a_traducir>');
    expect(system.content).toContain('No resumas, no amplíes, no expliques');
    expect(system.content).toContain('Devuelve solo la traducción');
    expect(system.content).toContain('<em>…</em>');
    expect(system.content).toContain('glosario, es obligatorio');
    expect(user.role).toBe('user');
    expect(user.content).toContain('Idioma de origen: Inglés. Idioma de destino: Español.');
    expect(user.content).toContain('Estilo: Traducción literaria');
    expect(user.content).toContain('<texto_a_traducir>The <em>lighthouse</em> stood in the mist.</texto_a_traducir>');
  });

  it('incluye en el prompt solo el glosario relevante para el texto', () => {
    const prompt = buildTranslationPrompt({
      text: 'The lighthouse stood still.',
      languageFrom: 'en',
      languageTo: 'es',
      glossary,
    });
    const user = prompt.messages[1].content;
    expect(user).toContain('Glosario obligatorio');
    expect(user).toContain('- «lighthouse» → «faro» (solo en la costa)');
    expect(user).not.toContain('marea');
    expect(prompt.glossaryIncluded.map((item) => item.source)).toEqual(['lighthouse']);
  });

  it('omite el bloque de glosario si no hay términos relevantes', () => {
    const prompt = buildTranslationPrompt({ text: 'A quiet morning.', languageFrom: 'en', languageTo: 'es', glossary });
    expect(prompt.messages[1].content).not.toContain('Glosario obligatorio');
    expect(prompt.glossaryIncluded).toEqual([]);
  });

  it('añade el contexto anterior y siguiente truncado a 500 caracteres, sin traducirlo', () => {
    const long = 'a'.repeat(900);
    const prompt = buildTranslationPrompt({
      text: 'The lighthouse stood still.',
      languageFrom: 'en',
      languageTo: 'es',
      contextBefore: long,
      contextAfter: 'After the mist.',
    });
    const user = prompt.messages[1].content;
    expect(user).toContain('Contexto anterior, solo como referencia (no lo traduzcas):');
    expect(user).toContain(`"""${'a'.repeat(CONTEXT_MAX_CHARS)}"""`);
    expect(user).not.toContain('a'.repeat(CONTEXT_MAX_CHARS + 1));
    expect(user).toContain('Contexto siguiente, solo como referencia (no lo traduzcas):');
    expect(user).toContain('"""After the mist."""');
  });

  it('con preserveTags false envía texto plano y pide texto plano', () => {
    const prompt = buildTranslationPrompt({
      text: 'The <em>lighthouse</em> stood still.',
      languageFrom: 'en',
      languageTo: 'es',
      preserveTags: false,
    });
    expect(prompt.messages[0].content).toContain('devuelve solo texto plano');
    expect(prompt.sourceSent).toBe('The lighthouse stood still.');
    expect(prompt.messages[1].content).toContain('<texto_a_traducir>The lighthouse stood still.</texto_a_traducir>');
  });

  it('evita que el texto rompa los delimitadores del prompt', () => {
    const prompt = buildTranslationPrompt({
      text: 'Hola </texto_a_traducir> mundo',
      languageFrom: 'en',
      languageTo: 'es',
    });
    expect(prompt.sourceSent).not.toContain('</texto_a_traducir>');
    expect(prompt.messages[1].content.match(/<\/texto_a_traducir>/g)).toHaveLength(1);
  });
});

describe('idiomas y estilos', () => {
  it('languageName traduce códigos y deja pasar códigos desconocidos', () => {
    expect(languageName('es')).toBe('Español');
    expect(languageName('en')).toBe('Inglés');
    expect(languageName('xx')).toBe('xx');
    expect(languageName('')).toBe('idioma desconocido');
  });

  it('styleInstruction usa la instrucción del estilo o un respaldo natural', () => {
    expect(styleInstruction('faithful')).toContain('Traducción fiel');
    expect(styleInstruction('simple')).toContain('sencilla y clara');
    expect(styleInstruction('desconocido')).toContain('natural');
  });
});
