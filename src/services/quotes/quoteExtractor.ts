/**
 * Elección de frases con «miga» de un libro ya extraído (EPUB o PDF) para la
 * cita de la portada. No usa ninguna IA ni servicio externo: puntúa las
 * frases del propio texto con reglas sencillas (longitud, palabras
 * reflexivas, que no sea diálogo…) y devuelve las mejores.
 */
import { QUOTE_MAX_LENGTH, QUOTE_MIN_LENGTH, type QuotePhrase } from '@/models';
import type { ExtractedBook } from '@/services/translations/book/types';

/** Palabras que suelen aparecer en frases reflexivas o memorables. */
const REFLECTIVE_WORDS = [
  'vida',
  'alma',
  'corazón',
  'tiempo',
  'amor',
  'muerte',
  'libertad',
  'esperanza',
  'recuerdo',
  'recuerdos',
  'sueño',
  'sueños',
  'verdad',
  'destino',
  'miedo',
  'felicidad',
  'soledad',
  'memoria',
  'silencio',
  'camino',
  'mundo',
  'palabra',
  'palabras',
  'pensamiento',
  'pensar',
  'sentido',
  'razón',
  'fuerza',
  'valor',
  'paz',
  'guerra',
  'futuro',
  'pasado',
  'presente',
  'historia',
  'hombre',
  'hombres',
  'mujer',
  'mujeres',
  'niño',
  'niños',
  'padre',
  'madre',
  'amigo',
  'amigos',
  'enemigo',
  'casa',
  'tierra',
  'cielo',
  'mar',
  'noche',
  'día',
  'días',
  'años',
  'libro',
  'libros',
  'leer',
  'lectura',
  'conocer',
  'comprender',
  'entender',
  'vivir',
  'morir',
  'querer',
  'amar',
  'soñar',
  'creer',
  'verdadero',
  'hermoso',
  'bello',
  'triste',
  'tristeza',
  'alegría',
  'dolor',
  'sufrimiento',
  'justicia',
  'injusticia',
  'dios',
  'fe',
  'oración',
  'sabiduría',
  'necio',
  'necios',
  'sabio',
  'sabios',
  'orgullo',
  'vanidad',
  'riqueza',
  'pobreza',
  'riquezas',
  'dinero',
  'poder',
  'gloria',
  'honor',
  'vergüenza',
  'culpa',
  'perdón',
  'olvido',
  'ausencia',
  'presencia',
  'distancia',
  'silencio',
  'voz',
  'mirada',
  'ojos',
  'mano',
  'manos',
  'sangre',
  'fuego',
  'agua',
  'viento',
  'lluvia',
  'sol',
  'luna',
  'estrella',
  'estrellas',
  'flor',
  'flores',
  'árbol',
  'árboles',
  'piedra',
  'río',
  'montaña',
  'montañas',
  'invierno',
  'verano',
  'otoño',
  'primavera',
  'infancia',
  'juventud',
  'vejez',
  'edad',
  'cuerpo',
  'espíritu',
  'mente',
  'conciencia',
];

/** Normaliza espacios y comillas tipográficas sin tocar el texto. */
export function normalizePhrase(raw: string): string {
  return String(raw ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"“”«»'‘’]+/, '')
    .replace(/[\s"“”«»'‘’]+$/, '')
    .trim();
}

/** Parte un párrafo en frases por punto, interrogación, exclamación o puntos suspensivos. */
export function splitSentences(text: string): string[] {
  const clean = normalizePhrase(text);
  if (!clean) return [];
  const parts = clean.split(/(?<=[.!?…])\s+(?=[«"“¡¿A-ZÁÉÍÓÚÑ])/u);
  return parts.map((part) => part.trim()).filter(Boolean);
}

function looksLikeDialogue(text: string): boolean {
  if (/^[—–\-]\s/.test(text)) return true;
  if (text.includes('—')) return true;
  if (/["“”]/.test(text)) return true;
  if (/[«»]/.test(text)) return true;
  return false;
}

function looksLikeNoise(text: string): boolean {
  if (/https?:|www\./i.test(text)) return true;
  if (/\d{3,}/.test(text)) return true;
  if (/[{}<>_=@#$%^&*|\\/]/.test(text)) return true;
  const letters = text.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  if (letters.length < 20) return true;
  const upper = letters.replace(/[^A-ZÁÉÍÓÚÜÑ]/g, '').length;
  if (upper / letters.length > 0.5) return true;
  return false;
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Puntuación de lo «reflexiva» o memorable que parece una frase. */
export function scorePhrase(text: string): number {
  const normalized = normalizePhrase(text);
  if (normalized.length < QUOTE_MIN_LENGTH || normalized.length > QUOTE_MAX_LENGTH) return -Infinity;
  if (wordCount(normalized) < 7) return -Infinity;
  if (looksLikeDialogue(normalized)) return -Infinity;
  if (looksLikeNoise(normalized)) return -Infinity;
  if (!/[.!?…]["'”»]?$/.test(normalized)) return -Infinity;

  let score = 0;
  const lower = normalized.toLocaleLowerCase('es');
  let hits = 0;
  for (const word of REFLECTIVE_WORDS) {
    if (lower.includes(` ${word} `) || lower.startsWith(`${word} `) || lower.endsWith(` ${word}.`) || lower.endsWith(` ${word},`)) {
      hits += 1;
    }
  }
  score += Math.min(hits, 4) * 2;
  if (normalized.length >= 70 && normalized.length <= 200) score += 2;
  if (normalized.includes(',') && !normalized.includes(';')) score += 1;
  if (/[?¡!]/.test(normalized)) score -= 2;
  if (/\b(dijo|preguntó|respondió|exclamó|contestó|gritó|susurró)\b/i.test(normalized)) score -= 3;
  return score;
}

/**
 * Frases candidatas de un libro extraído: primero las mejor puntuadas, sin
 * repetir, y como mucho `max`. El orden entre frases con la misma puntuación
 * sigue el orden de lectura, así que el resultado es determinista.
 */
export function extractQuotePhrases(book: ExtractedBook, max = 24): QuotePhrase[] {
  const candidates: Array<QuotePhrase & { score: number; order: number }> = [];
  let order = 0;
  const seen = new Set<string>();
  const push = (text: string, chapter?: string) => {
    const normalized = normalizePhrase(text);
    const key = normalized.toLocaleLowerCase('es');
    if (seen.has(key)) return;
    const score = scorePhrase(normalized);
    if (!Number.isFinite(score)) return;
    seen.add(key);
    candidates.push({ text: normalized, chapter, score, order: order++ });
  };
  for (const chapter of book.chapters ?? []) {
    const chapterTitle = chapter.title && chapter.title.trim() ? chapter.title.trim() : undefined;
    for (const block of chapter.blocks ?? []) {
      if (block.kind !== 'paragraph' && block.kind !== 'quote' && block.kind !== 'list') continue;
      const plain = normalizePhrase(block.sourcePlain ?? '');
      if (!plain) continue;
      if (plain.length >= QUOTE_MIN_LENGTH && plain.length <= QUOTE_MAX_LENGTH) {
        push(plain, chapterTitle);
        continue;
      }
      if (plain.length > QUOTE_MAX_LENGTH) {
        for (const sentence of splitSentences(plain)) push(sentence, chapterTitle);
      }
    }
  }
  const good = candidates.filter((item) => item.score > 0);
  const pool = good.length > 0 ? good : candidates;
  pool.sort((a, b) => b.score - a.score || a.order - b.order);
  return pool.slice(0, max).map((item) => {
    const phrase: QuotePhrase = { text: item.text };
    if (item.chapter) phrase.chapter = item.chapter;
    return phrase;
  });
}
