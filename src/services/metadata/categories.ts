import { BOOK_CATEGORIES, type BookCategory } from '@/models/categories';
import { normalizeText } from './normalize';

/**
 * Clasificación de un libro a partir de las materias («subjects») que
 * devuelve Open Library. Es una inferencia conservadora: cada materia se
 * compara con alias en inglés y español por frase completa; si ninguna
 * materia encaja con ningún alias, no se propone categoría.
 */

interface CategoryRule {
  category: BookCategory;
  /** Alias que identifican claramente la categoría (peso 1). */
  strong: string[];
  /** Alias genéricos que solo cuentan si nada más específico encaja (peso 0.5). */
  weak?: string[];
}

const RULES: CategoryRule[] = [
  {
    category: 'Novela',
    strong: [
      'novela',
      'novelas',
      'narrativa',
      'literary fiction',
      'historical fiction',
      'novela historica',
      'novelas historicas',
      'romance fiction',
    ],
    weak: ['fiction', 'novels', 'novel'],
  },
  {
    category: 'Cuento',
    strong: [
      'cuento',
      'cuentos',
      'short stories',
      'short story',
      'relatos',
      'relato',
      'cuentos cortos',
    ],
  },
  {
    category: 'Poesía',
    strong: ['poesia', 'poetry', 'poems', 'poem', 'poema', 'poemas', 'versos'],
  },
  {
    category: 'Teatro',
    strong: ['teatro', 'obra teatral', 'obras teatrales', 'drama', 'plays', 'theatre', 'theater'],
  },
  {
    category: 'Ensayo',
    strong: ['ensayo', 'ensayos', 'essay', 'essays', 'nonfiction', 'non fiction'],
  },
  {
    category: 'Historia',
    strong: [
      'historia',
      'history',
      'historical',
      'historical works',
      'military history',
      'historia universal',
      'historia de espana',
    ],
  },
  {
    category: 'Biografía',
    strong: [
      'biografia',
      'biografias',
      'biography',
      'biographies',
      'autobiografia',
      'autobiography',
      'autobiographies',
    ],
  },
  {
    category: 'Memorias',
    strong: ['memorias', 'memoir', 'memoirs'],
  },
  {
    category: 'Ciencia ficción',
    strong: [
      'ciencia ficcion',
      'science fiction',
      'sci fi',
      'scifi',
      'cyberpunk',
      'space opera',
      'distopia',
      'dystopia',
      'dystopian',
    ],
  },
  {
    category: 'Fantasía',
    strong: ['fantasia', 'fantasy', 'fantasy fiction', 'high fantasy'],
  },
  {
    category: 'Misterio',
    strong: [
      'misterio',
      'mystery',
      'mystery fiction',
      'detective and mystery stories',
      'detective fiction',
      'whodunit',
    ],
  },
  {
    category: 'Novela negra',
    strong: [
      'novela negra',
      'novela policiaca',
      'novela policial',
      'policiaca',
      'policial',
      'noir',
      'crime fiction',
      'hard boiled',
      'hardboiled',
    ],
  },
  {
    category: 'Thriller',
    strong: ['thriller', 'thrillers', 'suspense', 'suspenso', 'espionaje', 'spy fiction'],
  },
  {
    category: 'Aventuras',
    strong: [
      'aventuras',
      'adventure',
      'adventures',
      'adventure fiction',
      'adventure stories',
      'sea stories',
    ],
  },
  {
    category: 'Romántica',
    strong: [
      'romantica',
      'novela romantica',
      'romance',
      'romantic',
      'love stories',
      'romance fiction',
    ],
  },
  {
    category: 'Terror',
    strong: ['terror', 'horror', 'horror fiction', 'ghost stories', 'cuentos de terror'],
  },
  {
    category: 'Clásicos',
    strong: [
      'clasicos',
      'clasicos universales',
      'classics',
      'classic literature',
      'literatura clasica',
    ],
  },
  {
    category: 'Filosofía',
    strong: ['filosofia', 'philosophy', 'filosofia moderna', 'filosofia antigua'],
  },
  {
    category: 'Ciencia',
    strong: ['ciencia', 'ciencias', 'science', 'sciences', 'physics', 'fisica', 'quimica', 'biology', 'biologia'],
  },
  {
    category: 'Divulgación científica',
    strong: ['divulgacion cientifica', 'popular science', 'science popularization', 'divulgacion'],
  },
  {
    category: 'Viajes',
    strong: ['viajes', 'travel', 'travel literature', 'travels', 'relatos de viaje', 'literatura de viajes'],
  },
  {
    category: 'Autoayuda',
    strong: ['autoayuda', 'self help', 'selfhelp', 'desarrollo personal', 'superacion personal'],
  },
  {
    category: 'Religión',
    strong: ['religion', 'theology', 'teologia', 'spirituality', 'espiritualidad', 'bible', 'biblia', 'religiones'],
  },
  {
    category: 'Arte',
    strong: ['arte', 'artes', 'art', 'arts', 'painting', 'pintura', 'architecture', 'arquitectura', 'art history', 'historia del arte'],
  },
  {
    category: 'Música',
    strong: ['musica', 'music', 'musica clasica', 'music history'],
  },
  {
    category: 'Cómic',
    strong: ['comic', 'comics', 'comic books', 'graphic novels', 'novela grafica', 'manga', 'historietas', 'tebeos'],
  },
  {
    category: 'Juvenil',
    strong: ['juvenil', 'literatura juvenil', 'young adult', 'young adult fiction', 'juvenile fiction', 'teen fiction'],
  },
  {
    category: 'Infantil',
    strong: [
      'infantil',
      'literatura infantil',
      'childrens literature',
      'children literature',
      'children fiction',
      'picture books',
      'libros infantiles',
    ],
  },
  {
    category: 'Referencia',
    strong: ['referencia', 'reference', 'reference works', 'encyclopedia', 'enciclopedia', 'enciclopedias'],
  },
  {
    category: 'Diccionario',
    strong: ['diccionario', 'diccionarios', 'dictionary', 'dictionaries'],
  },
  {
    category: 'Pedagogía',
    strong: ['pedagogia', 'pedagogy', 'education', 'educacion', 'teaching', 'didactica', 'docencia'],
  },
  {
    category: 'Economía',
    strong: ['economia', 'economics', 'economy', 'finanzas', 'finance', 'empresa', 'business', 'empresas'],
  },
  {
    category: 'Política',
    strong: ['politica', 'politics', 'political science', 'ciencia politica', 'politicas publicas'],
  },
  {
    category: 'Derecho',
    strong: ['derecho', 'law', 'legal', 'leyes', 'jurisprudencia', 'legislacion'],
  },
  {
    category: 'Medicina',
    strong: ['medicina', 'medicine', 'medical', 'salud', 'health', 'enfermeria', 'nursing'],
  },
  {
    category: 'Tecnología',
    strong: ['tecnologia', 'technology', 'informatica', 'computing', 'computer science', 'ingenieria', 'engineering'],
  },
  {
    category: 'Cocina',
    strong: ['cocina', 'cooking', 'cookbook', 'cookbooks', 'gastronomia', 'recetas', 'recipes'],
  },
  {
    category: 'Deporte',
    strong: ['deporte', 'deportes', 'sport', 'sports', 'futbol', 'football', 'baloncesto', 'basketball'],
  },
  {
    category: 'Guías de viaje',
    strong: ['guias de viaje', 'guia de viaje', 'travel guides', 'travel guide', 'guidebooks', 'guidebook'],
  },
];

interface CompiledAlias {
  category: BookCategory;
  phrase: string;
  weight: number;
  order: number;
}

const COMPILED: CompiledAlias[] = (() => {
  const list: CompiledAlias[] = [];
  let order = 0;
  for (const rule of RULES) {
    for (const alias of rule.strong) {
      const phrase = normalizeText(alias);
      if (phrase) list.push({ category: rule.category, phrase, weight: 1, order: order++ });
    }
    for (const alias of rule.weak ?? []) {
      const phrase = normalizeText(alias);
      if (phrase) list.push({ category: rule.category, phrase, weight: 0.5, order: order++ });
    }
  }
  return list;
})();

function containsPhrase(haystack: string, phrase: string): boolean {
  if (!phrase) return false;
  const padded = ` ${haystack} `;
  return padded.includes(` ${phrase} `);
}

export interface CategoryScore {
  category: BookCategory;
  score: number;
  /** Posición de la primera materia que respalda la categoría. */
  firstIndex: number;
  subjects: string[];
}

/**
 * Puntúa todas las categorías con señal en las materias dadas. En cada
 * materia solo puntúa el alias más largo que encaja (así «science fiction»
 * no cuenta también como «science» ni como «fiction»). Las puntuaciones se
 * suman por frecuencia de materias; los empates se rompen por la primera
 * materia que respalda cada categoría y, después, por el orden de la lista.
 */
export function scoreCategoriesFromSubjects(subjects: unknown): CategoryScore[] {
  const list = Array.isArray(subjects)
    ? subjects.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  const scores = new Map<BookCategory, CategoryScore>();
  list.forEach((subject, index) => {
    const normalized = normalizeText(subject);
    if (!normalized) return;
    let longest = 0;
    const matches: CompiledAlias[] = [];
    for (const alias of COMPILED) {
      if (!containsPhrase(normalized, alias.phrase)) continue;
      const length = alias.phrase.length;
      if (length > longest) {
        longest = length;
        matches.length = 0;
        matches.push(alias);
      } else if (length === longest) {
        matches.push(alias);
      }
    }
    if (!matches.length) return;
    for (const match of matches) {
      const current = scores.get(match.category);
      if (current) {
        current.score += match.weight;
        current.subjects.push(subject);
      } else {
        scores.set(match.category, {
          category: match.category,
          score: match.weight,
          firstIndex: index,
          subjects: [subject],
        });
      }
    }
  });
  return [...scores.values()].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.firstIndex !== b.firstIndex) return a.firstIndex - b.firstIndex;
    return BOOK_CATEGORIES.indexOf(a.category) - BOOK_CATEGORIES.indexOf(b.category);
  });
}

/** Devuelve la categoría inferida o undefined si las materias no dan señal. */
export function inferCategoryFromSubjects(subjects: unknown): BookCategory | undefined {
  return scoreCategoriesFromSubjects(subjects)[0]?.category;
}
