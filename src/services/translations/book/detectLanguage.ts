/**
 * Detección heurística del idioma original (Fase 12).
 *
 * Solo se usa cuando el archivo no declara un idioma utilizable (dc:language
 * vacío o ausente, o un PDF sin metadatos). Cuenta palabras funcionales muy
 * frecuentes de cada idioma y signos característicos; si no hay evidencia
 * suficiente devuelve `undefined` para no inventar un idioma.
 */
const STOPWORDS: Record<string, string[]> = {
  es: ['de', 'la', 'que', 'el', 'en', 'y', 'los', 'del', 'las', 'un', 'por', 'con', 'una', 'para', 'como', 'más', 'pero', 'sus', 'le', 'ya', 'se', 'al', 'lo', 'es', 'fue', 'esta', 'entre', 'cuando', 'muy', 'sin', 'sobre', 'también', 'hasta', 'hay', 'donde', 'quien', 'desde', 'todo', 'nos', 'ni', 'otra', 'otro', 'él', 'ella', 'ellos'],
  en: ['the', 'of', 'and', 'to', 'in', 'a', 'is', 'that', 'for', 'it', 'as', 'was', 'with', 'be', 'by', 'on', 'not', 'he', 'this', 'are', 'or', 'his', 'from', 'at', 'which', 'but', 'have', 'had', 'they', 'you', 'were', 'their', 'one', 'all', 'would', 'there', 'what', 'so', 'up', 'out', 'when', 'who', 'them', 'she', 'her'],
  fr: ['le', 'la', 'les', 'de', 'des', 'et', 'un', 'une', 'du', 'en', 'que', 'qui', 'dans', 'pour', 'pas', 'sur', 'au', 'aux', 'avec', 'ce', 'cette', 'il', 'elle', 'ils', 'nous', 'vous', 'est', 'sont', 'mais', 'ou', 'où', 'par', 'plus', 'son', 'sa', 'ses', 'leur', 'comme', 'tout', 'fait', 'être', 'avoir'],
  de: ['der', 'die', 'das', 'und', 'den', 'von', 'zu', 'mit', 'sich', 'des', 'auf', 'für', 'ist', 'im', 'dem', 'nicht', 'ein', 'eine', 'als', 'auch', 'es', 'er', 'sie', 'wir', 'bei', 'nach', 'aus', 'wie', 'noch', 'werden', 'wird', 'dass', 'oder', 'aber', 'nur', 'über', 'unter', 'zwischen'],
  it: ['il', 'lo', 'la', 'i', 'gli', 'le', 'di', 'del', 'della', 'che', 'e', 'un', 'una', 'per', 'con', 'non', 'sono', 'nel', 'nella', 'al', 'alla', 'come', 'più', 'ma', 'anche', 'suo', 'sua', 'questo', 'questa', 'essere', 'avere', 'da', 'si', 'ci'],
  pt: ['o', 'a', 'os', 'as', 'de', 'do', 'da', 'dos', 'das', 'e', 'que', 'em', 'no', 'na', 'nos', 'nas', 'um', 'uma', 'para', 'com', 'não', 'por', 'mais', 'como', 'mas', 'seu', 'sua', 'ele', 'ela', 'eles', 'elas', 'foi', 'são', 'ao', 'pelo', 'pela', 'também', 'entre', 'quando', 'muito'],
  ca: ['el', 'la', 'els', 'les', 'de', 'del', 'dels', 'i', 'que', 'en', 'un', 'una', 'per', 'amb', 'no', 'és', 'són', 'com', 'més', 'però', 'seu', 'seva', 'aquest', 'aquesta', 'com', 'quan', 'molt', 'també', 'entre', 'des', 'fins', 'perquè', 'ella', 'ell', 'ells'],
  gl: ['o', 'a', 'os', 'as', 'de', 'do', 'da', 'dos', 'das', 'e', 'que', 'en', 'un', 'unha', 'para', 'con', 'non', 'por', 'máis', 'como', 'pero', 'seu', 'súa', 'el', 'ela', 'eles', 'elas', 'foi', 'son', 'ao', 'pola', 'tamén', 'entre', 'cando', 'moi', 'este', 'esta'],
  eu: ['eta', 'da', 'ez', 'bat', 'dira', 'bere', 'baina', 'edo', 'izan', 'zen', 'du', 'ditu', 'nire', 'bere', 'hauek', 'hori', 'horrek', 'gure', 'zuen', 'ziren', 'dago', 'bada', 'ere', 'beste', 'batzuk', 'gehiago', 'asko'],
};

const TOKEN = /[a-záéíóúüñçàèìòùâêîôûãõëïö-]+/gi;

function normalizeToken(token: string): string {
  return token.toLowerCase();
}

/**
 * Devuelve el código de idioma más probable (es, en, fr, de, it, pt, ca, gl,
 * eu) o `undefined` si el texto no da evidencia suficiente.
 */
export function detectLanguage(text: string): string | undefined {
  const sample = String(text ?? '').slice(0, 6000);
  const tokens = sample.match(TOKEN) ?? [];
  if (tokens.length < 20) return undefined;
  const counts = new Map<string, number>();
  for (const token of tokens) {
    const key = normalizeToken(token);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const scores = new Map<string, number>();
  for (const [code, words] of Object.entries(STOPWORDS)) {
    let score = 0;
    for (const word of words) {
      const count = counts.get(word) ?? 0;
      if (count > 0) score += Math.min(count, 12);
    }
    // Signos ortográficos propios de algunos idiomas.
    if (code === 'es' && /[ñ¿¡]/i.test(sample)) score += 3;
    if (code === 'de' && /[ßäöü]/i.test(sample)) score += 2;
    if (code === 'pt' && /[ãõ]/i.test(sample)) score += 3;
    if (code === 'ca' && /l·l|[àèò]/i.test(sample)) score += 1;
    if (code === 'fr' && /[œçèêë]/.test(sample)) score += 1;
    if (code === 'eu' && /(tx|tz|tz|k|z)\b/i.test(sample)) score += 0.5;
    scores.set(code, score);
  }
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const [best, bestScore] = ranked[0] ?? ['', 0];
  const second = ranked[1]?.[1] ?? 0;
  if (!best || bestScore < 6) return undefined;
  // Empate técnico: sin evidencia clara.
  if (second > 0 && bestScore - second < Math.max(2, bestScore * 0.12)) return undefined;
  return best;
}
