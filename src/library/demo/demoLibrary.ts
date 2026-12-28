/**
 * Biblioteca de demostración.
 *
 * Son obras reales de dominio público con metadatos reales (autor, año, género),
 * pero NO son archivos del usuario: cada registro lleva `isDemo: true` y la
 * interfaz lo señala como «Demostración». Se puede cargar y retirar con un clic
 * y nunca se mezcla con los libros que el usuario importe en fases posteriores.
 */
import type { Author, Book, Collection, ReadingProgress, Tag } from '@/models';
import { toSortName } from '@/models';

export const DEMO_ID_PREFIX = 'demo-';

const DAY = 86_400_000;
const HOUR = 3_600_000;

function daysAgo(now: Date, days: number): string {
  return new Date(now.getTime() - days * DAY).toISOString();
}

function hoursAgo(now: Date, hours: number): string {
  return new Date(now.getTime() - hours * HOUR).toISOString();
}

export interface DemoLibrary {
  authors: Author[];
  tags: Tag[];
  books: Book[];
  collections: Collection[];
  progress: ReadingProgress[];
}

export function buildDemoLibrary(now: Date = new Date()): DemoLibrary {
  const authorRows: Array<[string, string]> = [
    ['cervantes', 'Miguel de Cervantes'],
    ['clarin', 'Leopoldo Alas «Clarín»'],
    ['galdos', 'Benito Pérez Galdós'],
    ['becquer', 'Gustavo Adolfo Bécquer'],
    ['zorrilla', 'José Zorrilla'],
    ['calderon', 'Pedro Calderón de la Barca'],
    ['unamuno', 'Miguel de Unamuno'],
    ['valera', 'Juan Valera'],
    ['moratin', 'Leandro Fernández de Moratín'],
    ['irving', 'Washington Irving'],
    ['anonimo', 'Anónimo'],
    ['pardobazan', 'Emilia Pardo Bazán'],
  ];

  const authors: Author[] = authorRows.map(([key, name]) => ({
    id: `${DEMO_ID_PREFIX}author-${key}`,
    name,
    sortName: toSortName(name),
    isDemo: true,
  }));
  const authorId = (key: string) => `${DEMO_ID_PREFIX}author-${key}`;

  const tagRows: Array<[string, string]> = [
    ['novela', 'Novela'],
    ['clasico', 'Clásico'],
    ['teatro', 'Teatro'],
    ['poesia', 'Poesía'],
    ['realismo', 'Realismo'],
    ['romanticismo', 'Romanticismo'],
    ['filosofia', 'Filosofía'],
    ['picaresca', 'Picaresca'],
    ['naturalismo', 'Naturalismo'],
    ['leyendas', 'Leyendas'],
    ['ilustracion', 'Ilustración'],
  ];
  const tags: Tag[] = tagRows.map(([key, name]) => ({ id: `${DEMO_ID_PREFIX}tag-${key}`, name, isDemo: true }));
  const tagId = (key: string) => `${DEMO_ID_PREFIX}tag-${key}`;

  interface DemoBookSeed {
    key: string;
    title: string;
    author: string;
    year: string;
    format: Book['format'];
    description: string;
    tags: string[];
    status: Book['readingStatus'];
    favorite?: boolean;
    addedDaysAgo: number;
    progress?: { percent: number; chapter?: string; hoursAgo: number };
  }

  const seeds: DemoBookSeed[] = [
    {
      key: 'quijote',
      title: 'El ingenioso hidalgo don Quijote de la Mancha',
      author: 'cervantes',
      year: '1605',
      format: 'epub',
      description:
        'Alonso Quijano, un hidalgo que pierde el juicio de tanto leer novelas de caballerías, decide salir al mundo como caballero andante para deshacer agravios y ganar fama. Con Sancho Panza como escudero, la novela recorre caminos, ventas y molinos en la obra fundacional de la narrativa moderna.',
      tags: ['novela', 'clasico'],
      status: 'reading',
      favorite: true,
      addedDaysAgo: 28,
      progress: { percent: 34, chapter: 'Capítulo XIV', hoursAgo: 3 },
    },
    {
      key: 'regenta',
      title: 'La Regenta',
      author: 'clarin',
      year: '1884',
      format: 'epub',
      description:
        'Ana Ozores, casada con el regente de Vetusta, vive asfixiada por la rutina de una ciudad de provincias. Entre el magisterio espiritual de don Fermín de Pas y la corte de don Álvaro Mesía, Clarín retrata con ironía y detalle la sociedad española de la Restauración.',
      tags: ['novela', 'realismo'],
      status: 'reading',
      addedDaysAgo: 25,
      progress: { percent: 12, chapter: 'Capítulo III', hoursAgo: 26 },
    },
    {
      key: 'fortunata',
      title: 'Fortunata y Jacinta',
      author: 'galdos',
      year: '1887',
      format: 'epub',
      description:
        'Dos mujeres de origen distinto comparten un mismo hombre en el Madrid del siglo XIX. Galdós construye un friso inmenso de la ciudad y de sus clases sociales a través de la historia de Fortunata, la mujer del pueblo, y Jacinta, la esposa burguesa.',
      tags: ['novela', 'realismo'],
      status: 'unread',
      favorite: true,
      addedDaysAgo: 21,
    },
    {
      key: 'rimas',
      title: 'Rimas y leyendas',
      author: 'becquer',
      year: '1871',
      format: 'epub',
      description:
        'Las rimas breves de Bécquer, de inspiración popular y aire musical, junto a las leyendas que recrean tradiciones y paisajes misteriosos. Un clásico del romanticismo español reunido en un solo volumen.',
      tags: ['poesia', 'romanticismo'],
      status: 'reading',
      addedDaysAgo: 18,
      progress: { percent: 58, chapter: 'Rima LIII', hoursAgo: 70 },
    },
    {
      key: 'tenorio',
      title: 'Don Juan Tenorio',
      author: 'zorrilla',
      year: '1844',
      format: 'epub',
      description:
        'El seductor sevillano apuesta con don Luis Mejía quién de los dos comete más fechorías en un año. Traición, desafío, el convite de las estatuas y la redención por amor en el drama romántico más representado del teatro español.',
      tags: ['teatro', 'romanticismo'],
      status: 'finished',
      favorite: true,
      addedDaysAgo: 15,
      progress: { percent: 100, chapter: 'Parte segunda', hoursAgo: 200 },
    },
    {
      key: 'vida-sueno',
      title: 'La vida es sueño',
      author: 'calderon',
      year: '1635',
      format: 'epub',
      description:
        'Segismundo, príncipe encarcelado desde niño por temor a un vaticinio, descubre el poder, la injusticia y la libertad. La comedia filosófica de Calderón pregunta si la vida es ilusión o vigilia y qué hacemos con nuestra voluntad.',
      tags: ['teatro', 'clasico'],
      status: 'unread',
      addedDaysAgo: 12,
    },
    {
      key: 'niebla',
      title: 'Niebla',
      author: 'unamuno',
      year: '1914',
      format: 'epub',
      description:
        'Augusto Pérez, un hombre sin oficio ni carácter, ve despertar su vida cuando conoce a Eugenia. La nivola de Unamuno lleva la duda sobre la existencia al terreno de la ficción: el protagonista llega a discutir con su propio autor.',
      tags: ['novela', 'filosofia'],
      status: 'reading',
      addedDaysAgo: 9,
      progress: { percent: 76, chapter: 'Capítulo XVII', hoursAgo: 118 },
    },
    {
      key: 'pepita',
      title: 'Pepita Jiménez',
      author: 'valera',
      year: '1874',
      format: 'epub',
      description:
        'Luis de Vargas, seminarista a punto de ordenarse, vuelve a su pueblo para despedirse de su padre y conoce a Pepita Jiménez, una joven viuda. El conflicto entre vocación y deseo se cuenta con fino análisis psicológico y sátira amable.',
      tags: ['novela', 'realismo'],
      status: 'unread',
      addedDaysAgo: 7,
    },
    {
      key: 'si-ninas',
      title: 'El sí de las niñas',
      author: 'moratin',
      year: '1806',
      format: 'epub',
      description:
        'Doña Irene ha concertado el matrimonio de su hija Paquita con don Diego, un caballero maduro. La comedia neoclásica de Moratín defiende, en plena unidad de tiempo y lugar, el derecho de la joven a elegir y el sentido común frente a la autoridad.',
      tags: ['teatro', 'ilustracion'],
      status: 'paused',
      addedDaysAgo: 5,
      progress: { percent: 22, chapter: 'Jornada segunda', hoursAgo: 290 },
    },
    {
      key: 'alhambra',
      title: 'Cuentos de la Alhambra',
      author: 'irving',
      year: '1832',
      format: 'pdf',
      description:
        'Washington Irving se instala en la Alhambra y recoge leyendas moras de príncipes, tesoros y encantamientos, mezcladas con sus impresiones de viaje. Un libro entre la crónica, el cuento popular y la ensoñación orientalista.',
      tags: ['leyendas'],
      status: 'unread',
      favorite: true,
      addedDaysAgo: 3,
    },
    {
      key: 'lazarillo',
      title: 'La vida de Lazarillo de Tormes',
      author: 'anonimo',
      year: '1554',
      format: 'epub',
      description:
        'Lázaro cuenta en primera persona cómo sirvió a distintos amos —un ciego, un clérigo, un escudero— y cómo aprendió a sobrevivir con ingenio. Novela anónima y fundadora de la picaresca, publicada en 1554.',
      tags: ['novela', 'picaresca', 'clasico'],
      status: 'finished',
      addedDaysAgo: 2,
      progress: { percent: 100, chapter: 'Tratado VII', hoursAgo: 40 },
    },
    {
      key: 'pazos',
      title: 'Los pazos de Ulloa',
      author: 'pardobazan',
      year: '1886',
      format: 'epub',
      description:
        'El joven sacerdote Julián Álvarez llega a los pazos gallegos de los Moscoso como capellán y administrador. Allí encuentra un mundo rural dominado por el cacique, el abandono y la violencia, que Emilia Pardo Bazán describe con precisión naturalista.',
      tags: ['novela', 'naturalismo'],
      status: 'unread',
      addedDaysAgo: 1,
    },
  ];

  const books: Book[] = seeds.map((seed) => {
    const addedAt = daysAgo(now, seed.addedDaysAgo);
    return {
      id: `${DEMO_ID_PREFIX}book-${seed.key}`,
      title: seed.title,
      description: seed.description,
      language: 'es',
      format: seed.format,
      publicationDate: seed.year,
      authorIds: [authorId(seed.author)],
      tagIds: seed.tags.map(tagId),
      addedAt,
      updatedAt: addedAt,
      readingStatus: seed.status,
      favorite: seed.favorite ?? false,
      isDemo: true,
    };
  });

  const progress: ReadingProgress[] = seeds
    .filter((seed): seed is DemoBookSeed & { progress: NonNullable<DemoBookSeed['progress']> } => Boolean(seed.progress))
    .map((seed) => ({
      bookId: `${DEMO_ID_PREFIX}book-${seed.key}`,
      percentage: seed.progress.percent,
      chapter: seed.progress.chapter,
      lastOpenedAt: hoursAgo(now, seed.progress.hoursAgo),
    }));

  const collectionRows: Array<{ key: string; name: string; description: string; books: string[] }> = [
    {
      key: 'clasicos',
      name: 'Clásicos imprescindibles',
      description: 'Obras que conviene tener siempre a mano.',
      books: ['quijote', 'vida-sueno', 'niebla', 'lazarillo'],
    },
    {
      key: 'novela-xix',
      name: 'Novela del siglo XIX',
      description: 'El realismo y el naturalismo españoles.',
      books: ['regenta', 'fortunata', 'pazos'],
    },
    {
      key: 'poesia-teatro',
      name: 'Poesía y teatro',
      description: 'Verso y escena del romanticismo español.',
      books: ['rimas', 'tenorio'],
    },
  ];

  const collections: Collection[] = collectionRows.map((row) => ({
    id: `${DEMO_ID_PREFIX}collection-${row.key}`,
    name: row.name,
    description: row.description,
    bookIds: row.books.map((key) => `${DEMO_ID_PREFIX}book-${key}`),
    createdAt: daysAgo(now, 20),
    updatedAt: daysAgo(now, 2),
    isDemo: true,
  }));

  return { authors, tags, books, collections, progress };
}
