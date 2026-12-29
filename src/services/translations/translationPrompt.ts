/**
 * Construcción del prompt de traducción breve (Fase 11).
 *
 * El prompt es deliberadamente claro y cerrado: traducir solo el fragmento
 * delimitado, sin resumir ni inventar, conservando el marcado básico y
 * respetando el glosario. Se usa un mensaje de sistema con las reglas y un
 * mensaje de usuario con el idioma, el estilo, el glosario relevante, el
 * contexto opcional (como referencia, nunca para traducir) y el texto.
 */
import type { GlossaryEntry, TranslationStyle } from '@/models';
import type { ChatMessage } from './openRouterService';
import { TRANSLATION_LANGUAGES, TRANSLATION_STYLE_OPTIONS } from '@/settings/preferences';
import { glossaryForPrompt, relevantGlossaryEntries } from './glossary';
import { normalizeWhitespace, stripMarkup } from './translationFormat';

/** Máximo de caracteres de contexto (bloque anterior/siguiente) que se envían. */
export const CONTEXT_MAX_CHARS = 500;
/** Máximo de entradas del glosario que se incluyen en una petición. */
export const PROMPT_GLOSSARY_MAX_ENTRIES = 40;
/** Tamaño máximo del fragmento que se acepta traducir en una petición breve. */
export const MAX_TRANSLATION_CHARS = 6000;

export const STYLE_INSTRUCTIONS: Record<TranslationStyle, string> = {
  faithful: 'Traducción fiel: respeta el ritmo y las palabras del autor, aunque suene algo extranjera.',
  natural: 'Traducción natural y fluida: debe sonar como escrita en el idioma de destino, sin traicionar el sentido.',
  literary: 'Traducción literaria: cuida el estilo, las imágenes y el tono propios de la obra.',
  simple: 'Traducción sencilla y clara: frases directas y vocabulario asequible.',
};

/** Nombre legible de un idioma a partir de su código ISO. */
export function languageName(code: string): string {
  const found = TRANSLATION_LANGUAGES.find((language) => language.code === code);
  return found ? found.label : code || 'idioma desconocido';
}

/** Instrucción de estilo para un valor dado (con respaldo en las opciones de ajustes). */
export function styleInstruction(style: string): string {
  if (style in STYLE_INSTRUCTIONS) return STYLE_INSTRUCTIONS[style as TranslationStyle];
  const option = TRANSLATION_STYLE_OPTIONS.find((item) => item.value === style);
  return option ? option.description : STYLE_INSTRUCTIONS.natural;
}

function avoidDelimiter(text: string): string {
  return text.replace(/<\/?texto_a_traducir/gi, (match) => match.replace('<', '‹'));
}

export interface BuildTranslationPromptInput {
  /** Texto original, con el marcado básico permitido. */
  text: string;
  languageFrom?: string;
  languageTo: string;
  style?: string;
  contextBefore?: string;
  contextAfter?: string;
  glossary?: GlossaryEntry[];
  /** Conservar cursivas, negritas y enlaces (true por defecto). */
  preserveTags?: boolean;
  /**
   * Varios párrafos separados por una línea en blanco (traducción completa):
   * se pide al modelo que devuelva los mismos párrafos, uno por bloque.
   */
  paragraphs?: boolean;
}

export interface BuiltTranslationPrompt {
  messages: ChatMessage[];
  /** Entradas del glosario que se enviaron al modelo por aparecer en el texto. */
  glossaryIncluded: GlossaryEntry[];
  /** Texto original tal como se envía (plano si no se conservan etiquetas). */
  sourceSent: string;
}

/** Construye los mensajes de chat y el glosario efectivamente incluido. */
export function buildTranslationPrompt(input: BuildTranslationPromptInput): BuiltTranslationPrompt {
  const preserveTags = input.preserveTags !== false;
  // En una tanda de varios párrafos el texto ya llega normalizado párrafo a
  // párrafo y con sus líneas en blanco: no se colapsa aquí.
  const sourceSent = avoidDelimiter(
    input.paragraphs
      ? String(input.text ?? '')
          .replace(/\r\n/g, '\n')
          .trim()
      : preserveTags
        ? input.text
        : stripMarkup(input.text),
  );
  const fromName = input.languageFrom ? languageName(input.languageFrom) : 'el idioma original';
  const toName = languageName(input.languageTo);
  const contextBefore = normalizeWhitespace(input.contextBefore ?? '').slice(0, CONTEXT_MAX_CHARS);
  const contextAfter = normalizeWhitespace(input.contextAfter ?? '').slice(0, CONTEXT_MAX_CHARS);
  const relevant = relevantGlossaryEntries(
    input.glossary ?? [],
    stripMarkup(input.text),
    `${contextBefore}\n${contextAfter}`,
  ).slice(0, PROMPT_GLOSSARY_MAX_ENTRIES);
  const glossaryLines = glossaryForPrompt(relevant);

  const rules = [
    'Eres un traductor editorial profesional.',
    `Traduces textos de libros del ${fromName} al ${toName}.`,
    'Reglas obligatorias:',
    '- Traduce únicamente el contenido que aparece entre <texto_a_traducir> y </texto_a_traducir>. No traduzcas ni copies esas etiquetas.',
    '- No resumas, no amplíes, no expliques y no inventes nada que no esté en el original.',
    '- Devuelve solo la traducción: sin preámbulo, sin comillas envolventes, sin notas y sin bloques de código.',
    preserveTags
      ? '- Conserva exactamente el formato básico del original: <em>…</em> (cursivas), <strong>…</strong> (negritas) y <a href="…">…</a> (enlaces). No añadas otras etiquetas ni cambies los enlaces.'
      : '- El texto se envía sin etiquetas: devuelve solo texto plano.',
    '- Mantén el orden de las frases y los saltos de párrafo del original.',
    '- Si hay glosario, es obligatorio: usa siempre la traducción preferida para cada término original.',
    ...(input.paragraphs
      ? [
          '- El texto puede traer varios párrafos separados por una línea en blanco: devuelve exactamente un párrafo por cada uno, en el mismo orden y separados también por una línea en blanco.',
        ]
      : []),
  ].join('\n');

  const userParts: string[] = [
    `Idioma de origen: ${fromName}. Idioma de destino: ${toName}.`,
    `Estilo: ${styleInstruction(input.style ?? 'natural')}`,
  ];
  if (glossaryLines.length > 0) {
    userParts.push(`Glosario obligatorio (término original → traducción preferida):\n${glossaryLines.join('\n')}`);
  }
  if (contextBefore) {
    userParts.push(`Contexto anterior, solo como referencia (no lo traduzcas):\n"""${contextBefore}"""`);
  }
  if (contextAfter) {
    userParts.push(`Contexto siguiente, solo como referencia (no lo traduzcas):\n"""${contextAfter}"""`);
  }
  userParts.push(`Traduce este texto al ${toName}:\n<texto_a_traducir>${sourceSent}</texto_a_traducir>`);

  return {
    messages: [
      { role: 'system', content: rules },
      { role: 'user', content: userParts.join('\n\n') },
    ],
    glossaryIncluded: relevant,
    sourceSent,
  };
}
