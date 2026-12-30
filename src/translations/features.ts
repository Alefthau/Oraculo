/**
 * Fichas de las funciones.
 *
 * Cada botón que todavía no puede cumplir su promesa abre una ficha como esta
 * (nunca simula el resultado): explica qué hace o hará la función y qué podrá
 * hacer el usuario cuando esté disponible. Las funciones pendientes se
 * presentan como «Próximamente».
 */
export type FeatureId =
  | 'import'
  | 'reader'
  | 'metadata'
  | 'download'
  | 'translate'
  | 'annotations'
  | 'drive'
  | 'box'
  | 'opds'
  | 'calibre'
  | 'openrouter'
  | 'sync'
  | 'backup';

export interface FeatureCopy {
  id: FeatureId;
  title: string;
  summary: string;
  bullets: string[];
}

export const FEATURES: Record<FeatureId, FeatureCopy> = {
  import: {
    id: 'import',
    title: 'Importar libros',
    summary:
      '«Añadir libros» importa de verdad EPUB, PDF, TXT, Markdown, FB2, cómics CBZ/CBR, DOCX y RTF: lee el archivo, extrae la portada y los metadatos y lo guarda en tu biblioteca. Los formatos reflowables se convierten a un EPUB 3 interno conservando el original intacto. Cualquier otro archivo se rechaza con un aviso claro.',
    bullets: [
      'EPUB y PDF nativos, sin conversión',
      'TXT, Markdown, FB2, DOCX y RTF convertidos a EPUB 3 interno, con el archivo original guardado aparte',
      'Cómics CBZ y CBR con ComicInfo.xml, orden natural de páginas y portada de la primera página',
      'Detección de duplicados y de archivos dañados, con errores por archivo',
    ],
  },
  reader: {
    id: 'reader',
    title: 'Lector integrado',
    summary:
      'El lector integrado abre EPUB, PDF y los formatos de texto convertidos a EPUB (TXT, Markdown, FB2, DOCX y RTF): EPUB con paginación o desplazamiento vertical y tipografía y temas propios; PDF con zoom, rotación, página individual o continua, miniaturas, índice interno y búsqueda. Los cómics CBZ/CBR tienen un visor de páginas con ajuste a ancho, página o tamaño original, doble página, sentido LTR/RTL, zoom, miniaturas, marcadores y progreso por página.',
    bullets: [
      'EPUB: paginación o desplazamiento vertical, tipografía y temas',
      'PDF: zoom, rotación, página individual o continua y miniaturas',
      'Cómics: doble página, sentido de lectura, zoom, miniaturas y marcadores',
      'Búsqueda, índice y anotaciones en texto; en cómics solo lo que aplica a imágenes',
      'Progreso persistente y restauración de la posición en todos los formatos',
    ],
  },
  metadata: {
    id: 'metadata',
    title: 'Metadatos, series y portadas',
    summary:
      '«Buscar metadatos en Internet» consulta Open Library (gratuito, sin cuenta ni clave), muestra candidatos con su porcentaje de coincidencia, aplica los datos elegidos en una sola transacción y descarga la portada. Cada campo indica su procedencia y se puede bloquear para que no se sobrescriba. Las series se detectan, se editan a mano y tienen su propia vista con los huecos visibles; la biblioteca permite buscar metadatos en lote.',
    bullets: [
      'Candidatos de Open Library con desglose de coincidencia (título, autoría, idioma, año, editorial y páginas)',
      'Aplicar solo con confirmación o automáticamente desde el 95 %; entre el 70 % y el 94 % queda para revisar',
      'Portadas descargadas y validadas, guardadas en el dispositivo; si no hay portada válida se genera la tipográfica',
      'Series con posición real (precuelas y ómnibus incluidos), editor en línea y vista de serie con huecos',
      'Campos bloqueados que nunca se pisan y tabla campo → valor → fuente en la ficha',
    ],
  },
  download: {
    id: 'download',
    title: 'Descargar',
    summary:
      'La descarga bajo demanda funciona al conectar carpetas de Google Drive o Box en Fuentes: el archivo se descarga con progreso y se importa a tu biblioteca local. Los libros de la biblioteca local ya están en este dispositivo.',
    bullets: [
      'Descargar solo los libros que abras o añadas',
      'Importar a la biblioteca con el mismo flujo que un archivo local',
      'Estados de progreso, duplicado y error con reintento',
    ],
  },
  translate: {
    id: 'translate',
    title: 'Traducir',
    summary:
      'Traducción completa de libros desde la ficha: Pliego extrae y segmenta el EPUB o el PDF, muestra una estimación honesta de peticiones y tiempo, pide confirmación y traduce en una cola persistente que puedes pausar, reanudar, cancelar o reintentar. Al terminar guarda un EPUB 3 traducido como libro nuevo enlazado al original. La traducción breve de selección o párrafo sigue disponible en el lector.',
    bullets: [
      'Cola persistente con pausa, reanudación, cancelación y reintentos ante 429, 402, 401 o caída de red',
      'Extracción de EPUB (orden del spine, títulos, cursivas, negritas, enlaces y notas) y de PDF con capa de texto',
      'EPUB 3 traducido reflowable con portada, índice, capítulos en orden y colofón, guardado como libro nuevo',
      'Panel «Traducciones» con progreso por capítulo, consumo real de la sesión y avisos de límites gratuitos',
    ],
  },
  annotations: {
    id: 'annotations',
    title: 'Marcadores, notas y resaltados',
    summary:
      'Disponibles en los lectores EPUB y PDF: marcadores, resaltados y subrayados con color, notas asociadas a un fragmento o a una página y exportación a Markdown desde la ficha. Los cómics guardan marcadores por página.',
    bullets: [
      'Marcadores de lectura en EPUB, PDF y cómics',
      'Resaltados y subrayados con color',
      'Notas de texto y panel «Notas y anotaciones»',
      'Exportación a Markdown desde la ficha',
    ],
  },
  drive: {
    id: 'drive',
    title: 'Conectar Google Drive',
    summary:
      'Google Drive funciona en Fuentes: guarda tus credenciales en Ajustes › Nube, conecta con el inicio de sesión oficial de Google (permiso drive.readonly) y elige una o varias carpetas para explorarlas e importar sus libros. Pliego nunca te pedirá tu contraseña de Google.',
    bullets: [
      'OAuth oficial con Google Identity Services y permiso de solo lectura',
      'Elegir una o varias carpetas por ID o enlace',
      'Listar archivos y subcarpetas, con paginación',
      'Descargar bajo demanda e importar a la biblioteca',
      'Revocar el acceso al desconectar',
    ],
  },
  box: {
    id: 'box',
    title: 'Conectar Box',
    summary:
      'Box funciona en Fuentes: guarda las credenciales de tu propia app de Box en Ajustes › Nube, conecta con OAuth 2.0 (PKCE) y elige una o varias carpetas para explorarlas e importar sus libros. El conector es independiente del de Drive.',
    bullets: [
      'OAuth 2.0 con PKCE y protección contra CSRF',
      'Renovación automática del acceso caducado',
      'Elegir una o varias carpetas por ID o enlace',
      'Listar archivos y subcarpetas, con paginación',
      'Descargar bajo demanda, importar a la biblioteca y revocar al desconectar',
    ],
  },
  opds: {
    id: 'opds',
    title: 'Catálogos OPDS',
    summary:
      'Disponible en Fuentes: añade la URL de un catálogo OPDS 1.2 (Atom/XML) o 2.0 (JSON) y explora sus secciones, busca si publica plantilla OpenSearch y descarga EPUB o PDF a tu biblioteca local.',
    bullets: ['Validar la URL del catálogo', 'Navegar por secciones y buscar', 'Descargar publicaciones autorizadas'],
  },
  calibre: {
    id: 'calibre',
    title: 'Calibre / servidor compatible',
    summary:
      'Disponible en Fuentes: Calibre-Web (/opds) y Calibre Content Server (/opds) publican catálogos OPDS. Añade la URL del servidor, con usuario y contraseña si lo protege.',
    bullets: ['Añadir la URL del servidor', 'Explorar y buscar su catálogo', 'Descargar libros'],
  },
  openrouter: {
    id: 'openrouter',
    title: 'OpenRouter',
    summary:
      'OpenRouter está disponible en Ajustes › Traducción. Usas tu propia clave (BYOK), guardada cifrada con AES-GCM en este dispositivo y nunca incluida en el código ni en logs.',
    bullets: [
      'Guardar la clave cifrada y mostrarla solo como «Clave guardada»',
      'Consultar el catálogo real de modelos y elegir uno o el router gratuito',
      'Probar la conexión con una petición pequeña y errores tipados',
      'Aviso claro antes de enviar texto del libro a un servicio externo',
    ],
  },
  sync: {
    id: 'sync',
    title: 'Sincronización entre dispositivos',
    summary:
      'La sincronización de progreso y anotaciones, próximamente, con un backend opcional. Tu biblioteca seguirá funcionando en local sin cuenta.',
    bullets: ['Progreso y anotaciones versionados', 'Resolver conflictos sin perder notas', 'Copias de seguridad exportables'],
  },
  backup: {
    id: 'backup',
    title: 'Copias de seguridad',
    summary:
      'La exportación e importación de copias de seguridad, próximamente. Incluirá biblioteca, progreso, colecciones y ajustes.',
    bullets: ['Exportar una copia completa', 'Restaurar en otro dispositivo', 'Elegir qué incluir'],
  },
};

export function getFeature(id: FeatureId): FeatureCopy {
  return FEATURES[id];
}
