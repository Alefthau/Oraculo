# Hoja de ruta técnica: buscador de metadatos, series y portadas estilo Calibre

> **Objetivo de este documento:** definir *qué construir, en qué orden y con qué reglas* para añadir a un lector de libros electrónicos una sección que, por libro o por lotes, busque metadatos en Internet, identifique si pertenece a una serie/saga/trilogía, determine su orden, descargue la portada y lo guarde todo en la librería del usuario.
>
> No incluye la aplicación. Incluye el diseño de trabajo y los prompts para construirla después con un asistente de código (Cursor, Claude Code, Copilot, ChatGPT, etc.).

---

## 0. Decisiones clave (resumen en 1 página)

1. **No hagas scraping de Goodreads/Amazon en el MVP.** Son fuentes frágiles y con términos restrictivos. Usa APIs públicas con adaptadores intercambiables.
2. **Cadena de proveedores recomendada**
   - **Open Library** → base gratuita, sin clave para lectura, buena cobertura de ediciones e ISBN. Sus portadas tienen límites de uso (no pensadas para descarga masiva; por ISBN hay rate-limit por IP).
   - **Google Books API** → muy buena para título/autor/ISBN y portadas. Requiere API key de Google Cloud y respeta cuota por proyecto.
   - **Hardcover (API GraphQL)** → **proveedor principal para series**: expone `book_series` con `position`, nombre de serie, nº de libros (`books_count`, `primary_books_count`), si la serie está terminada (`is_completed`) y distinción entre libros principales y compilaciones. Requiere token.
   - Opcionales fase 2: Internet Archive, ISBNdb (pago, útil ES), AniList/MangaDex solo si luego quieres manga.
3. **Modelo mental obligatorio:** separar **Obra** (la novela abstracta), **Edición** (ISBN/editorial/idioma) y **Archivo local** (el EPUB/PDF del usuario). Calibre mezcla cosas; si tú las separas desde el día 1, las series y las duplicidades se resuelven solas.
4. **Nunca sobrescribas a ciegas.** Todo campo guarda procedencia (fuente + confianza). Los campos editados a mano se bloquean (`locked`) y el buscador no los pisa.
5. **La serie no se adivina solo por el título.** Orden de confianza: (a) API de series (Hardcover), (b) endpoint de “libros de la serie” para validar total/posición, (c) patrones del título/subtítulo, (d) búsqueda web/`"Building the saga` manual como último recurso.
6. **Portada = activo local.** Descargar, validar (MIME, tamaño, que no sea la imagen en blanco de Open Library), deduplicar por hash, guardar original + miniatura WebP. Guardar también la URL de origen por si hay que re-descargar.
7. **Batch con cola.** Buscar 300 libros no puede ser 300 llamadas síncronas en la UI. Cola de trabajos con progreso, reintentos, cancelación y registro de errores por libro.

---

## 1. Alcance

### 1.1 Dentro del MVP
- Buscar metadatos por **ISBN** (si el archivo o el EPUB ya lo trae), por **título + autor**, o por **nombre de archivo** limpio.
- Rellenar: título, subtítulo, autores (con roles: autor, traductor, ilustrador…), editorial, fecha, idioma, páginas, ISBN-10/13, sinopsis, categorías/temas, portada.
- Detectar **serie/saga/trilogía/bilogía/duología** + **posición** (acepta decimales: 0, 0.5, 1.5 para precuelas/novelas intercaladas) + **nº total conocido** + **serie terminada sí/no**.
- Descargar y guardar portada e imágenes derivadas (miniatura para rejilla).
- Modo **individual** (revisar resultados lado a lado antes de aplicar) y modo **lote** (importar carpeta → cola → informe de aciertos/errores).
- Corrección manual persistente: el usuario puede fijar título/autor/serie/portada y el sistema no lo vuelve a pisar.
- Vista de serie: agrupar en la biblioteca, ordenar por posición, mostrar huecos (“te falta el 2”) y libros que tienes pero están fuera de orden de lectura.

### 1.2 Fuera del MVP (fase 2+)
- Scrapeo de Goodreads/Amazon/Casa del Libro.
- Sincronización con cuentas de Hardcover/Goodreads del usuario.
- Recomendaciones, ratings personales multi-plataforma.
- Edición del EPUB interno (escribir metadatos *dentro* del archivo). En MVP se guarda en tu BD; opcionalmente se incrusta después en el EPUB.
- Manga con orden por tomos distinto al de novela (AniList) salvo estructura genérica preparada.

### 1.3 Historias de usuario (para el backlog)
| ID | Historia | Criterio de aceptación |
|---|---|---|
| US-01 | Como usuario importo una carpeta y pulso “Buscar metadatos” | Se crea 1 job por libro; progreso visible; cancellable |
| US-02 | Busco un libro suelto y veo candidatos de varias fuentes | Comparativa con % de coincidencia y fuente de cada candidato |
| US-03 | Aplico un candidato | Se guardan metadatos + portada + procedencia; si falla la red, el libro no queda a medias (transacción) |
| US-04 | Un libro de saga muestra “Saga X · Libro 2 de 3” | Posición y total visibles en rejilla y en ficha |
| US-05 | Corrijo una serie a mano | Al re-buscar, no se sobrescribe (campo bloqueado) |
| US-06 | Veo mi saga en orden aunque los archivos estén desordenados | Vista serie ordena por `position`, luego fecha |
| US-07 | Re-busco solo los que fallaron | Filtro “sin metadatos / con errores” + botón reintentar |

---

## 2. Conceptos de datos (lo más importante del diseño)

```
Obra (Work) 1 ─── N Edición (Edition) 1 ─── N Archivo local (BookFile = tu libro en la app)
   │                    │
   ├── Autores          ├── ISBNs, editorial, año, páginas, idioma
   ├── Series (N:M)     └── Portada preferida de la edición
   └── Temas
```

- **Obra:** “El nombre del viento” (idea abstracta). Puede tener muchas ediciones (tapa blanda ES, bolsillo EN, ebook…).
- **Edición:** una publicación concreta con ISBN, editorial, año, idioma, nº de páginas.
- **Serie:** pertenece a la **Obra**, no al archivo. Que la edición española no traiga “Libro 2” en ningún sitio no impide que sea el 2º de la saga.
- **Tu libro (BookFile):** el EPUB/PDF que tiene el usuario. Apunta a una Obra (+ edición si se conoce) y guarda los campos ya “aplicados” para mostrar en biblioteca sin tener que unir tablas en cada pantalla. Sus campos editables a mano se protegen con `locked_fields`.

Por qué importa: Calibre genera duplicados de series porque mezcla obra≡archivo. Separando, “buscar metadatos” reutiliza la Obra ya identificada si otro archivo (otra edición) ya la tiene.

---

## 3. Flujo de usuario paso a paso

### 3.1 Flujo individual (pantalla de ficha del libro)
1. Usuario abre ficha → ve título/autor pobres (extraídos del archivo) y botón **“Buscar metadatos en Internet”**.
2. Sistema construye la consulta (ver §5) y lanza búsqueda en paralelo a los proveedores activos.
3. Se abre panel/modal de resultados: tarjetas por candidato con portada mini, título, autor, editorial/año/idioma, **serie + posición si la fuente la da**, y **% de coincidencia** con lo que tenías.
4. Usuario elige candidato (o “Aplicar el mejor automáticamente” si ≥ 95 %), revisa campos detectados en una tabla “campo → valor → fuente”, y confirma.
5. Al aplicar: descarga portada, guarda obra/edición/serie/procedencia en transacción, marca campos bloqueados si el usuario editó algo en ese momento.
6. Toast: “Metadatos guardados · Saga detectada: X (2/3) · Portada descargada”.

### 3.2 Flujo por lote (importar carpeta)
1. Usuario selecciona carpeta o varios libros → **“Identificar libros seleccionados”**.
2. Se crea una **cola** con estado por libro: `pendiente → buscando → candidato → aplicado / sin_resultados / error`.
3. Panel lateral de progreso: X/Y terminados, nº aplicados automáticamente (≥95 %), nº para revisar (70–94 %), nº sin resultados, nº errores de red.
4. Al terminar: informe resumido + botón “Revisar los dudosos” que abre el flujo individual solo con esos.
5. Reanudable: si se cierra la app, la cola persiste en BD y se puede reanudar.

### 3.3 Pantallas / componentes a construir
| Pantalla | Componentes | Notas |
|---|---|---|
| Biblioteca | Rejilla con badge de serie, filtro “Sin metadatos”, orden por serie+posición | Badge: `Libro 2` o `2/3` solo si total fiable |
| Ficha de libro | Datos, portada grande, editor de serie inline, botón buscar/cambiar portada | Mostrar procedencia: “Serie según Hardcover” |
| Modal de candidatos | Comparativa multi-fuente, % match, aplicar | Corazón del sistema: lo primero a pulir |
| Panel de lote | Progreso, errores, reintentar, cancelar | Siempre visible si hay job activo |
| Vista de serie | Línea temporal 1→N, huecos, “solo en mi biblioteca” vs “serie completa” | Toggle mostrar libros que no tienes |

---

## 4. Proveedores: tabla de decisión

| Proveedor |_gen | Clave | Fuerte en | Débil en | Uso en tu plan |
|---|---|---|---|---|---|
| **Open Library** | `GET /search.json`, `/isbn/{isbn}.json`, `/api/books`, Covers API | No (lectura) | Ediciones, ISBN, autores, portadas (sistema comunitario) | Series irregular; portadas con rate-limit por IP para descarga masiva | Fuente base nº1 sin configurar nada |
| **Google Books** | `GET /v1/volumes?q=isbn:… intitle:… inauthor:…` | **Sí, API key (cuota por proyecto)** | Título/autor/ISBN, sinopsis, categorías, portadas “large” | Series casi inexistentes; cuota diaria | Fuente nº2 + portadas de calidad |
| **Hardcover** | GraphQL `https://api.hardcover.app/v1/graphql` | **Sí, token personal** | **Series: nombre, posición, total, completada, principal vs compilación**; géneros/etiquetas | Requiere cuenta; hay duplicados que filtrar (ver §6.3) | **Fuente de series nº1** |
| Internet Archive | API metadata | No | Ediciones clásicas/dominio público | Calidad variable | Opcional fase 2 |
| ISBNdb / equivalentes | REST pago | Sí (pago) | Cobertura comercial ES, portadas | Coste | Opcional si quieres datos comerciales ES |
| AniList / MangaDex | GraphQL/REST | No/Sí | Manga: tomos, orden | Solo manga | Fase 2 si hay manga |

**Reglas legales/operativas**
- Guarda las claves **solo en servidor/entorno local seguro** (`.env`, keychain del SO). Nunca en el bundle del frontend.
- Respeta rate limits con cola + backoff exponencial; cachea respuestas crudas (TTL 30 días) para no repetir peticiones.
- Atribuye fuentes en la UI (“Datos: Open Library / Google Books / Hardcover”) — suele ser requisito/buena práctica.
- Las portadas son imágenes con copyright: se guardan para uso personal/local en la biblioteca del usuario; no las republíques como servicio público sin licencia.

### 4.1 Ejemplo de consultas (para el desarrollador)
**Open Library por ISBN y por título/autor**
```
GET https://openlibrary.org/isbn/{isbn13}.json
GET https://openlibrary.org/search.json?title={title}&author={author}&fields=key,title,author_name,first_publish_year,cover_i,edition_key,isbn&limit=10
GET https://openlibrary.org/api/books?bibkeys=ISBN:{isbn10},ISBN:{isbn13}&format=json&jscmd=data
Portada: https://covers.openlibrary.org/b/id/{cover_i}-L.jpg?default=false   // ?default=false → 404 si no hay (evita guardar imagen en blanco)
```

**Google Books**
```
GET https://www.googleapis.com/books/v1/volumes?q=isbn:{isbn}&maxResults=10
GET https://www.googleapis.com/books/v1/volumes?q=intitle:{title}+inauthor:{author}&langRestrict=es
// volumen.volumeInfo: title, subtitle, authors[], publisher, publishedDate, industryIdentifiers[], pageCount, categories[], imageLinks{thumbnail,smallThumbnail}
```

**Hardcover (GraphQL): buscar libro y su serie destacada**
```graphql
query GetBookSeries($title: String!, $author: String) {
  books(
    where: { title: { _ilike: $title }, _and: [{ canonical_id: { _is_null: true } }] }
    order_by: { users_count: desc }
    limit: 5
  ) {
    id slug title
    cached_featured_series   # { position, series { id, name, slug, books_count, primary_books_count, is_completed } }
    book_series(where: { featured: { _eq: true } }) {
      position
      details
      series { id name slug books_count primary_books_count is_completed }
    }
    editions(limit: 5) { isbn_13 isbn_10 language { code } publisher { name } release_date pages }
  }
}
```
> Hardcover advierte de duplicados y ediciones parciales/compilaciones: para listar “los libros de la serie como en la web” recomienda filtrar `canonical_id IS NULL`, `is_partial_book=false`, `compilation=false` y quedarse con el libro más popular por posición (`distinct_on: position` ordenando por `users_count desc`). Úsalo tal cual en tu resolver de series.

---

## 5. Construcción de la consulta de búsqueda

Orden de intentos por libro (para en cuanto haya un match ≥ umbral):

1. **ISBN-13 / ISBN-10** si el archivo/EPUB lo trae (también convertidos ISBN-10↔13).
2. **Título + autor** del EPUB si existen y son decentes.
3. **Nombre de archivo limpio** (ver parseo abajo) como título, y autor si se puede extraer (“Autor - Título (año).epub”).
4. Título sin subtítulo; título sin artículo inicial; título traducido ≈ buscar también en el idioma del archivo.

**Limpieza del nombre de archivo (heurística fase 0, antes de tener metadatos)**
```
"Patrick Rothfuss - El Nombre del Viento (1 de 3).epub"
  → autor_guess = "Patrick Rothfuss"
  → titulo_guess = "El Nombre del Viento"
  → pista_serie = { nombre: null, posicion: 1, total: 3 }   // solo como pista, NO como verdad
```
Quita: extensión, corchetes de [Calibre]/[z-library], “(…)” con año/idioma/formato, sufijos `-.epub`, guiones bajos. No borres números romanos del título (“El Señor…”, “Crimen y castigo” no; pero “Libro II” puede ser posición).

---

## 6. Matching: elegir el candidato correcto (el algoritmo que hace bueno al sistema)

### 6.1 Normalización previa (siempre, para comparar)
- Minúsculas, sin acentos (NFD), sin signos, artículos iniciales fuera (“el/la/los…”, “the/a/an”) guardando también la variante con artículo.
- Títulos: separar título/subtítulo (“:”). Comparar ambas variantes.
- Autores: “Apellido, Nombre” → “nombre apellido”; quitar iniciales con punto; expandir alias frecuentes si existe tabla local.
- Fechas: quedarse con el año. Idioma: normalizar a ISO (`es`, `en`).

### 6.2 Puntuación (score 0–100) — propuesta inicial ajustable
| Señal | Peso | Regla |
|---|---|---|
| ISBN exacto (13 o 10 convertido) | **match directo = 100** | Si coincide, no hace falta puntuar el resto |
| Título normalizado | 0–40 | Exacto 40 · sin subtítulo 30 · similitud (token-set / Levenshtein normalizado) proporcional |
| Autor normalizado | 0–30 | Coincide apellido(s) 30 · uno de varios autores 20 · inicial coincide 10 |
| Idioma | 0–10 | Coincide 10 · desconocido 4 · distinto −15 |
| Año de publicación | 0–10 | ±1 año 10 · ±3 años 5 · >10 años 0 |
| Editorial/páginas (si las tienes del EPUB) | 0–10 | editorial coincide 5, páginas ±5 % ⇒ 5 |
| Penalización edición equivocada | −20 | Misma obra pero edición en otro idioma si buscabas ES (salvo que aceptes inglés) |

**Umbrales**
- `≥ 95` → auto-aplicable en lote (con registro en informe).
- `70–94` → requiere revisión humana (flujo individual).
- `< 70` → “sin resultados fiables”: no aplicar, mostrar candidatos igualmente para búsqueda manual.

**Casos borde a contemplar desde el diseño**
- Mismo título, autor distinto (“Dune” vs otro) → autor manda.
- Mismo libro, título traducido → si tienes ISBN, manda el ISBN; si no, acepta score de autor+sinopsis/temas.
- Omnibus (“Saga completa”, 3-en-1) → marcar `es_omnibus=true`, no asignarle posición 1 sin más; posición `null` + nota.
- Ediciones con título “Libro 2” en portada pero título real distinto → la serie viene de la fuente (Hardcover), no del texto de portada.

### 6.3 Resolver de series (de la obra encontrada a “Libro 2 de 3”)

Entrada: obra/edición ya identificada en Hardcover (o ID de serie). Salida: lista de membresías `[{serie, posicion, tipo, confianza, fuente}]`.

1. **Fuente A — Hardcover `featured_series` / `book_series[position]`**: toma `position`, `series.books_count`, `primary_books_count`, `is_completed`. Si `books_count==3 && is_completed` ⇒ etiqueta derivada “Trilogía”. Si `==2` “Bilogía/Duología”, `==4` “Tetralogía”, `>4` “Saga”, `==1` “Libro único”. La etiqueta es **derivada para UI**, no se guarda como verdad: se guarda nº total y completada.
2. **Validación A+**: pide el listado completo de la serie con filtros anti-duplicados (canonical, no parcial, no compilación, más popular por posición) y comprueba que la posición pedida existe y qué total primario hay. Esto resuelve huecos (“tienes el 1 y el 3, te falta el 2”).
3. **Fuente B — patrones en título/subtítulo** (cuando no hay API de series, p. ej. solo Open Library):
   - Regex: `\b(libro|tomo|volumen|parte|book|volume|vol\.?|part)\s*(\d+|[ivxlcdm]+)\b`, `\b(\d+)\s*(de|of)\s*(\d+)\b`, `#(\d+)`, `:\s*(…)\s*(\d+)\s*$`.
   - Romanos: convertir `II→2`, `III→3`. Resolver rango para I–XX al menos.
   - Si solo hay “2” sin nombre de serie, busca el nombre en subtítulo (“Crónicas de X”) o en el título de la saga del proveedor.
4. **Fuente C — cadena propuesta por el proveedor** (p. ej. serie detectada en Open Library vía `series` si viene, o campo equivalente): úsala con confianza menor y márcala “inferida”.
5. **Posiciones especiales**: precuela `0`, novela corta intercalada `x.5` (en Hardcover puede venir como posición decimal o en `details`: “Interquel”, “Novella”). Guarda `position_label` libre (“0.5 · Novela corta”) además del número para no perder matiz. Nunca fuerces enteros.
6. **Universos con subseries** (Sanderson/Cosmere, Discworld…): una obra puede pertenecer a varias series. Modelo N:M con `is_primary`/`is_featured` y orden de lectura por subserie. La UI muestra la destacada y permite desplegar “también en: …”.

**Canonicalización de nombres de serie:** normalizar (minúsculas, sin acentos, sin “The”), y unir por (nombre normalizado + autor principal). Si el usuario renombra una serie, se crea alias y se re-aplica a sus obras. Evita “Harry Potter” y “Harry Potter Series” como dos sagas distintas mediante tabla de alias revisable.

---

## 7. Portadas: descarga y almacenamiento

1. Candidatas por fuente: Google `imageLinks.thumbnail` (sube zoom→`&zoom=0`/`edge=curl` fuera), Open Library `-L.jpg?default=false`, Hardcover imagen de edición/obra.
2. Descargar con: timeout 10 s, máx. 5 MB, solo dominios permitidos (allowlist por proveedor) — ojo **SSRF** si aceptas URLs del usuario.
3. Validar: Content-Type imagen real, dimensiones mínimas 200×300 (avisa si menor), no imagen en blanco/un color (comprobar varianza/muestrear píxeles o tamaño de archivo anómalo).
4. Guardar: `covers/{sha256[0:2]}/{sha256}.jpg` (original convertido a JPEG sRGB) + `covers/{sha256}.webp` miniatura 300×450. Deduplicar por hash: dos ediciones con la misma portada = 1 fichero.
5. En BD: `cover_files(hash, path, width, height, source_url, source_provider)` y relación obra/edición→portada preferida. El usuario puede **sustituir** (subir imagen) y **bloquear** para que no se re-descargue.
6. Fallback elegante: si no hay portada, generar portada tipográfica local (título+autor) en vez de icono roto.

---

## 8. Modelo de datos (SQL orientativo — adaptar a tu ORM)

```sql
-- Tu libro físico/digital en la app
CREATE TABLE books (
  id TEXT PRIMARY KEY,
  file_path TEXT UNIQUE NOT NULL,
  format TEXT NOT NULL,               -- epub, pdf, mobi, azw3, cbz...
  title TEXT, subtitle TEXT,
  author_display TEXT,                -- denormalizado para listados rápidos
  publisher TEXT, publish_year INT, language TEXT, pages INT,
  isbn13 TEXT, isbn10 TEXT,
  description TEXT,
  work_id TEXT REFERENCES works(id),  -- obra identificada (null = no identificado)
  edition_id TEXT REFERENCES editions(id),
  cover_hash TEXT REFERENCES cover_files(sha256),
  cover_source_url TEXT,
  metadata_status TEXT NOT NULL DEFAULT 'pending',  -- pending|matched|review|not_found|error
  metadata_confidence INT,
  locked_fields TEXT NOT NULL DEFAULT '[]',          -- JSON: ["title","series","cover"]
  created_at TIMESTAMP, updated_at TIMESTAMP
);

CREATE TABLE works (
  id TEXT PRIMARY KEY,                -- tu id interno
  canonical_title TEXT NOT NULL,
  subtitle TEXT,
  first_publish_year INT,
  language TEXT,
  slug TEXT UNIQUE
);

CREATE TABLE editions (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id),
  isbn13 TEXT, isbn10 TEXT,
  publisher TEXT, publish_year INT, language TEXT, pages INT,
  format TEXT                          -- paperback, ebook, audiobook...
);
CREATE INDEX idx_editions_isbn13 ON editions(isbn13);

CREATE TABLE authors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  sort_name TEXT
);
CREATE TABLE work_authors (
  work_id TEXT, author_id TEXT, role TEXT DEFAULT 'author', ord INT,
  PRIMARY KEY(work_id, author_id, role)
);

CREATE TABLE series (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,       -- para canonicalizar
  author_id TEXT,                      -- autor principal si se conoce
  books_count INT,                     -- total reportado por la fuente
  primary_books_count INT,
  is_completed BOOLEAN,
  slug TEXT
);
CREATE TABLE work_series (
  work_id TEXT, series_id TEXT,
  position REAL,                       -- 1, 2, 0.5, 0 permitidos
  position_label TEXT,                 -- "2", "0.5 · Novela corta"
  kind TEXT DEFAULT 'main',            -- main|prequel|novella|omnibus|compilation|spinoff
  is_primary BOOLEAN DEFAULT 0,
  is_featured BOOLEAN DEFAULT 0,
  confidence INT NOT NULL,             -- 0-100
  source TEXT NOT NULL,                -- hardcover|openlibrary|title_pattern|manual
  PRIMARY KEY(work_id, series_id)
);

CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT UNIQUE);
CREATE TABLE work_tags (work_id TEXT, tag_id TEXT, source TEXT, PRIMARY KEY(work_id, tag_id));

CREATE TABLE cover_files (
  sha256 TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  width INT, height INT,
  source_url TEXT, source_provider TEXT,
  created_at TIMESTAMP
);

-- Procedencia: quién dijo qué (auditoría + no sobrescribir)
CREATE TABLE field_sources (
  entity_type TEXT, entity_id TEXT, field TEXT,   -- book|work|series...
  value_json TEXT, source TEXT,                    -- provider o 'manual'
  confidence INT, fetched_at TIMESTAMP
);

-- IDs externos para no re-buscar y para enlazar
CREATE TABLE external_ids (
  entity_type TEXT, entity_id TEXT,
  provider TEXT, external_id TEXT,             -- openlibrary:OL...W, hardcover:123, google:...
  UNIQUE(provider, external_id)
);

-- Cola de trabajos + caché cruda de proveedores
CREATE TABLE metadata_jobs (
  id TEXT PRIMARY KEY,
  book_id TEXT REFERENCES books(id),
  status TEXT NOT NULL,               -- queued|running|done|review|failed|cancelled
  providers_tried TEXT,               -- JSON
  best_score INT, error TEXT,
  created_at TIMESTAMP, updated_at TIMESTAMP
);
CREATE TABLE provider_cache (
  provider TEXT, cache_key TEXT,       -- ej. isbn:978..., titleauthor:...
  response_json TEXT, fetched_at TIMESTAMP, expires_at TIMESTAMP,
  PRIMARY KEY(provider, cache_key)
);
```

**Notas**
- SQLite basta para app local mono-usuario (Calibre-like). Si habrá multi-usuario/sync, mismo esquema en PostgreSQL (solo cambian tipos y migraciones).
- `position REAL` es deliberado (0.5). No usar solo INT.
- Guarda respuesta cruda del proveedor en `provider_cache` (con TTL): depurar un match raro y re-puntuar sin red dependen de esto.

---

## 9. Arquitectura y módulos

```
┌──────────────────────── UI (app lector) ────────────────────────┐
│ Biblioteca │ Ficha libro │ Modal candidatos │ Panel lote │ Serie │
└──────────────┬──────────────────────────────────────────────────┘
               │  API interna (REST/tRPC/GraphQL — la de tu app)
┌──────────────▼─────────────── Backend / servicio local ─────────┐
│ MetadataService                                                 │
│  ├─ QueryBuilder        (ISBN/título/autor/nombre archivo)      │
│  ├─ Providers[]         (adaptadores, interfaz común)           │
│  │    ├─ OpenLibraryProvider                                    │
│  │    ├─ GoogleBooksProvider                                    │
│  │    └─ HardcoverProvider  (+ getSeriesWorks)                  │
│  ├─ Matcher             (normalizar + scoring + umbrales)       │
│  ├─ SeriesResolver      (posición/total/tipo + validación)      │
│  ├─ CoverFetcher        (descarga, validación, hash, thumbs)    │
│  ├─ Merger              (aplica respetando locked_fields)       │
│  └─ JobQueue            (lote, reintentos, cancelación)         │
└──────────────┬──────────────────────────────────────────────────┘
        ┌──────▼───────┐   ┌────────────────┐   ┌──────────────┐
        │  BD local    │   │ Cache + covers │   │  Internet    │
        │ works/ed/... │   │  (disco)       │   │  proveedores │
        └──────────────┘   └────────────────┘   └──────────────┘
```

### 9.1 Interfaz de proveedor (contrato único)
```ts
interface BookProvider {
  name: 'openlibrary' | 'google' | 'hardcover';
  searchByIsbn(isbn: string): Promise<CanonicalCandidate[]>;
  searchByTitleAuthor(title: string, author?: string): Promise<CanonicalCandidate[]>;
  getByExternalId(id: string): Promise<CanonicalCandidate | null>;
  getSeriesWorks(seriesExternalId: string): Promise<SeriesMembership[]>; // opcional
}
interface CanonicalCandidate {
  provider: string; externalId: string;
  title: string; subtitle?: string; authors: {name:string; role:string}[];
  isbn13?: string; isbn10?: string; publisher?: string;
  publishYear?: number; language?: string; pages?: number;
  description?: string; subjects?: string[];
  coverUrls: string[];                // ordenadas por preferencia
  series: { name: string; externalId?: string; position?: number;
            positionLabel?: string; total?: number; primaryTotal?: number;
            isCompleted?: boolean; kind?: string }[];
  raw: unknown;                       // JSON crudo (a caché)
}
```
Cada proveedor mapea su JSON → `CanonicalCandidate`. Si mañana añades ISBNdb, es un adaptador nuevo, cero cambios en UI/matcher.

### 9.2 Endpoints internos sugeridos
```
POST /books/{id}/metadata/search          → candidatos puntuados (individual)
POST /books/{id}/metadata/apply           → { candidate selections por campo } aplica + descarga portada
POST /books/metadata/batch  { bookIds[] } → crea jobs, devuelve jobBatchId
GET  /metadata/jobs/{batchId}             → progreso + resumen
POST /metadata/jobs/{batchId}/cancel
POST /books/{id}/cover/fetch | /books/{id}/cover/upload | /books/{id}/cover/lock
PATCH /books/{id}                          → edición manual (marca locked_fields)
GET  /series/{id}                          → membresías ordenadas + huecos
POST /series/merge { fromId, toId }        → canonicalización manual
```

### 9.3 Reglas de fusión campo a campo (cuándo dos fuentes discrepan)
| Campo | Prioridad | Motivo |
|---|---|---|
| ISBN/editorial/año/páginas de la edición | La edición del candidato elegido; si hay ISBN, manda la fuente que lo devuelve | Son datos de edición, no de obra |
| Título/autor canónicos | Candidato elegido (normalmente el de mayor score) | Coherencia paquete |
| Sinopsis | La más larga no vacía (Google suele ganar) | Open Library a veces vacía |
| Serie/posición/total | **Hardcover > patrón de título > resto**; manual bloquea a todos | Es su especialidad |
| Portada | Descargar la del candidato; preferir mayor resolución válida | Google/OpenLibrary -L/Hardcover |
| Temas | Unión deduplicada normalizada | Ninguna fuente es completa |

### 9.4 Cola, red y errores
- Concurrencia: 2–4 peticiones simultáneas por proveedor (configurable). Jobs persistentes en BD (sobreviven reinicio).
- Reintentos: backoff exponencial con jitter (1s,2s,4s,8s) ante 429/5xx/timeout; no reintentar 404 de ISBN.
- Circuit breaker básico por proveedor: si 5 errores seguidos, pausar ese proveedor y seguir con los demás, avisando en UI.
- Timeouts: 8 s por petición de metadatos, 10 s portada. Todo error queda en `metadata_jobs.error` visible en el panel de lote.

---

## 10. Roadmap por fases (con criterios de salida)

> Estimaciones para **1 desarrollador con asistente de IA** y una app ya existente (no desde cero). Si partes de cero, suma la base de la app.

### Fase 0 — Preparación (2–3 días)
- [ ] Alta en Google Books (proyecto + API key restringida) y Hardcover (token). Guardar en `.env`/secretos locales.
- [ ] Grabar **fixtures** JSON reales de cada proveedor (ISBN conocido, título ES, saga conocida) en `tests/fixtures/` — los tests nunca llamarán a la red en CI.
- [ ] Definir esquema BD (§8) + migraciones. Crear dataset de oro (§11).

### Fase 1 — MVP metadatos + portada (1–2 semanas) ⭐ entregable mínimo útil
- [ ] `OpenLibraryProvider` + `GoogleBooksProvider` (searchByIsbn, searchByTitleAuthor).
- [ ] Normalización + Matcher con scoring §6 y umbrales.
- [ ] Modal de candidatos (§3.1) + aplicar con `CoverFetcher` y procedencia.
- [ ] Parseo de nombre de archivo como consulta de rescate.
- **Salida:** buscas un libro por ISBN/título, eliges candidato, se guardan metadatos y portada. En libro único (“Libro único”) no inventa serie.

### Fase 2 — Series automáticas (3–5 días) ⭐ la feature estrella
- [ ] `HardcoverProvider.getSeriesWorks` con filtros anti-duplicados (§4.1).
- [ ] `SeriesResolver`: posición/total/completada/tipo, decimales, N:M, canonicalización por autor+nombre normalizado.
- [ ] Detector por patrones de título como fallback (confianza menor).
- [ ] UI: badge “Libro 2 de 3”, editor inline de serie, vista de serie con huecos.
- **Salida:** “El nombre del viento” → serie detectada con posición; trilogía completada se etiqueta sola; correcciones manuales persisten.

### Fase 3 — Lote industrial (3–5 días)
- [ ] JobQueue persistente, panel de progreso, auto-aplicar ≥95, cola de revisión 70–94, reintentar fallos, cancelar.
- [ ] Caché de proveedores con TTL + respeto de rate limits.
- [ ] Informe final por lote (aplicados/revisar/sin resultados/errores) exportable (CSV/JSON).
- **Salida:** carpeta de 200 libros identificada sin bloquear la UI y reanudable tras cerrar la app.

### Fase 4 — Calidad y casos raros (1 semana)
- [ ] Omnibus/compilaciones, precuelas 0.5, universos con subseries, títulos traducidos, manga básico (posición por tomo si viene en título).
- [ ] Fusión de series duplicadas (UI merge), alias de autor, lock por campo.
- [ ] Portada: subir imagen propia, bloquear, regenerar miniaturas, fallback tipográfico.
- [ ] (Opcional) Incrustar metadatos en el EPUB al exportar (como Calibre: escribir OPF/DC).

### Fase 5 — Pulido (continua)
- Métricas locales (tasa auto-match, % con portada, % con serie), página de “diagnóstico de proveedores” (test de conexión/claves), i18n de etiquetas de serie (“Libro 2 de 3” ya en ES por defecto).

---

## 11. Testing (sin esto, el matcher se rompe en silencio)

**Dataset de oro:** 60–100 libros con resultado esperado fijado a mano. Mínimo estos casos:
1. Saga clásica ES con ISBN español (Harry Potter 1–7: posición, total 7, completada).
2. Trilogía terminada y otra **en publicación** (total ≠ completada → no decir aún “Trilogía” con seguridad; mostrar “3 publicados”).
3. Autor con varias series / universo con subseries (Sanderson).
4. Mismo título, autores distintos (desempate por autor).
5. Título traducido ES↔EN con y sin ISBN.
6. Libro único muy popular (falso positivo de serie más común).
7. Precuelas/novelas cortas (0 / 0.5), omnibus 3-en-1, compilación de relatos.
8. Sin portada en ninguna fuente; portada diminuta (<200px); Open Library devuelve imagen en blanco si no hay (debe dar 404 con `?default=false`).
9. Archivo con nombre feo: `libro_final_v2_REAL.epub`.

**Tipos de test**
- Unitarios: mappers de proveedor (JSON fixture → candidato), normalización ES, scoring, regex de serie (incl. romanos), ISBN-10↔13.
- Contrato: cada proveedor contra su fixture grabada (si la API cambia un campo, salta el test).
- Integración: aplicar candidato con red *mockeada* (servidor fake) verificando transacción: o entra todo (metadatos+portada+serie) o no entra nada.
- Regresión del dataset de oro en cada cambio de pesos del matcher: si baja algún caso, el cambio de pesos no se fusiona.

---

## 12. Riesgos y decisiones a vigilar

| Riesgo | Mitigación en el diseño |
|---|---|
| Cuotas (Google) / rate-limit (Open Library) | Caché TTL, cola con concurrencia limitada, claves propias por usuario/proyecto, degradar a otros proveedores |
| Datos de serie erróneos/duplicados (Hardcover) | Filtros anti-duplicados + confianza por fuente + edición manual bloqueable |
| Scraping ilegal/frágil | Solo APIs oficiales en MVP; cualquier scraping futuro = decisión legal explícita |
| Confundir edición con obra | Modelo §2 + ISBN manda en edición, serie vive en obra |
| Portada en blanco o minúscula | `?default=false`, validación de imagen, fallback generado |
| SSRF al descargar portadas | Allowlist de dominios por proveedor, límite de tamaño/tipo, sin seguir redirects a IPs privadas |
| Claves filtradas en la app | Claves solo en backend/entorno local; en desktop usar keychain del SO |
| Sobrescribir correcciones del usuario | `locked_fields` + `field_sources` consultados antes de aplicar |

---

## 13. Prompt maestro (copiar y pegar en tu asistente de código)

> Sustituye `STACK` por tu caso: p. ej. `React + TypeScript en frontend, Node.js (Fastify/Express) o Python (FastAPI) en backend, SQLite local`. Si tu app ya tiene stack/BD/ORM, díselo y que lo respete.

```text
Actúa como arquitecto senior y desarrollador full-stack. Vas a implementar
en mi app lectora de libros electrónicos (similar a Calibre) la sección de
"Buscar metadatos en Internet": buscar metadatos de un libro en proveedores
externos, detectar automáticamente si pertenece a una serie/saga/trilogía
y su orden, descargar la portada y guardarlo todo.

STACK: [p. ej. React+TS / Node+Fastify / SQLite con Prisma — adáptalo a este stack,
respeta mi estructura de carpetas, mi ORM y mi sistema de migraciones.]

REQUISITOS FUNCIONALES
1. Proveedores como adaptadores intercambiables tras una interfaz común
   (searchByIsbn, searchByTitleAuthor, getByExternalId, getSeriesWorks):
   - OpenLibraryProvider: /search.json y /isbn/{isbn}.json; portada con
     covers.openlibrary.org/b/id/{cover_i}-L.jpg?default=false.
   - GoogleBooksProvider: /v1/volumes?q=isbn:… / intitle:…+inauthor:… con
     API key desde variable de entorno GOOGLE_BOOKS_API_KEY (nunca en frontend).
   - HardcoverProvider (GraphQL, token HARDCOVER_TOKEN): obtener del libro
     cached_featured_series y book_series { position, details, series {
     id,name,slug,books_count,primary_books_count,is_completed } }.
     Para listar los libros de una serie filtra canonical_id IS NULL,
     is_partial_book=false, compilation=false y quédate con el más popular
     por posición (distinct_on: position, order_by position asc, users_count desc).
   Cada proveedor mapea su JSON a un tipo CanonicalCandidate común y guarda
   el JSON crudo en caché (tabla provider_cache, TTL 30 días).

2. MODELO DE DATOS: separa Obra (works), Edición (editions, con ISBN),
   Archivo local (books, apunta a work_id/edition_id), Autores y roles,
   Series (series + work_series N:M con position REAL —acepta 0 y 0.5—,
   position_label, kind main/prequel/novella/omnibus/compilation,
   is_primary, confidence, source), tags, cover_files (sha256, path,
   width, height, source_url), external_ids (provider+external_id únicos),
   field_sources (procedencia por campo), metadata_jobs (cola persistente).
   Incluye índices por ISBN, nombre normalizado de serie y status de job.
   Crea las migraciones.

3. QUERYBUILDER: por libro construye la consulta en este orden:
   ISBN-13/10 (con conversión 10↔13) → título+autor del EPUB →
   nombre de archivo limpio (quita extensión, corchetes, año entre paréntesis,
   sufijos) → título sin subtítulo.

4. MATCHER: normaliza (minúsculas, sin acentos, sin artículos iniciales,
   autor "Apellido, Nombre" → "Nombre Apellido", título/subtítulo separados).
   Puntúa 0-100: ISBN exacto = match directo 100; título 0-40, autor 0-30,
   idioma 0-10 (penaliza -15 si distinto), año 0-10, editorial/páginas 0-10.
   Umbrales: >=95 auto-aplicable, 70-94 revisión humana, <70 no aplicar.
   Devuelve candidatos ordenados con su score y desglose por señal.

5. SERIESRESOLVER: prioridad Hardcover > patrón de título
   (regex libro|tomo|volumen|book|vol + número/romanos I-XX, "2 de 3", "#2")
   > resto de proveedores. Valida con el listado completo de la serie:
   total primario y si está completada. Etiqueta UI derivada:
   2 "Bilogía", 3 "Trilogía", 4 "Tetralogía", >4 "Saga", 1 "Libro único",
   pero guarda en BD posición, total y is_completed (no la etiqueta).
   Soporta 0 (precuela), 0.5 (novela corta intercalada), omnibus sin posición,
   y una obra en varias series (subseries de un universo) marcando la destacada.
   Canonicaliza series por (nombre normalizado + autor principal) con tabla de alias.

6. COVERFETCHER: descarga la portada del candidato elegido (prueba en orden
   las coverUrls): timeout 10s, máx 5MB, valida MIME/tamaño real y dimensiones
   >=200x300, rechaza imagen en blanco, convierte a JPEG, genera miniatura
   WebP 300x450, guarda como covers/{sha256}.jpg deduplicando por hash.
   Allowlist de dominios por proveedor para evitar SSRF. Si no hay portada
   válida, deja cover vacío y la UI genera una portada tipográfica.

7. APLICAR (transacción única): crea/actualiza work+edition+autores+tags+
   series (vía SeriesResolver)+portada+external_ids+field_sources.
   RespetaSIEMPRE los campos en books.locked_fields (edición manual del
   usuario): nunca los sobrescribas desde un proveedor. Si algo falla
   (red/portada), rollback completo y el job queda en error con mensaje.

8. API INTERNA:
   POST /books/:id/metadata/search       -> candidatos puntuados
   POST /books/:id/metadata/apply        -> aplica selección, descarga portada
   POST /books/metadata/batch {bookIds}  -> crea jobs (persistentes)
   GET  /metadata/jobs/:batchId          -> progreso/resumen por estado
   POST /metadata/jobs/:batchId/cancel
   POST /books/:id/cover/fetch|upload, PATCH /books/:id (marca locked_fields)
   GET  /series/:id                      -> membresías ordenadas + huecos

9. JOBQUEUE: concurrencia 2-4 por proveedor, reintentos con backoff
   exponencial+jitter ante 429/5xx (máx 4), timeouts 8s metadatos / 10s portada,
   cancelación, estados queued|running|done|review|failed|cancelled.
   En lote: auto-aplica >=95, deja 70-94 en 'review', <70 'not_found'.

10. UI:
    - Botón "Buscar metadatos en Internet" en la ficha del libro.
    - Modal de candidatos: tarjeta por candidato con miniatura, título, autor,
      editorial/año/idioma, serie+posición si la fuente la da, % coincidencia
      con desglose, radio de selección y botón "Aplicar".
    - Tabla de campos a aplicar con su fuente (título según X, serie según Y).
    - Editor inline de serie (nombre, posición, total, completada) que bloquea el campo.
    - Panel de lote con progreso X/Y, contadores por estado, reintentar fallos.
    - Badge en biblioteca: "Libro 2" / "2 de 3" solo con total fiable;
      vista de serie ordenada por posición con huecos marcados.
    - Atribución visible: "Datos: Open Library · Google Books · Hardcover".

11. TESTS: unitarios de mappers (fixtures JSON grabadas, sin red en CI),
    normalización ES, scoring, regex de series con romanos, conversión
    ISBN-10/13; integración de aplicar con proveedores mockeados verificando
    rollback ante fallo de portada. Dataset de oro de ~20 libros con
    resultado esperado (saga ES, trilogía en curso, mismo título distinto
    autor, precuela 0.5, omnibus, sin portada).

ENTREGABLES EN ESTA SESIÓN (en orden, uno por mensaje, sin mezclar):
A) Esquema BD + migraciones.  B) Tipos CanonicalCandidate + interfaz de
proveedor + OpenLibraryProvider.  C) GoogleBooksProvider.  D) Matcher.
E) CoverFetcher.  F) Endpoint search/apply + modal de candidatos.
G) HardcoverProvider + SeriesResolver + badge/vista de serie.
H) JobQueue + panel de lote.  I) Tests del dataset de oro.
Para cada entrega: código completo, dónde va cada archivo, y cómo probarlo
con un ejemplo real (un ISBN de una saga en español).
Si algo de las APIs no devuelve el campo esperado, no inventes el dato:
devuélvelo vacío/null y regístralo en el log de job.
```

---

## 14. Prompts atómicos (para ir módulo a módulo si prefieres sesiones cortas)

**P1 — Esquema de datos**
```text
Con [tu stack/ORM]. Crea el esquema de BD de la sección de metadatos de un
lector Calibre-like separando Obra, Edición y Archivo local (books.file_path
único, work_id, edition_id). Incluye authors/work_authors con rol, series y
work_series N:M con position REAL (debe admitir 0 y 0.5), position_label,
kind (main/prequel/novella/omnibus/compilation), is_primary, confidence y
source; tags; cover_files por sha256; external_ids únicos por proveedor;
field_sources para procedencia por campo; metadata_jobs persistente;
provider_cache con expiración. Añade índices por isbn13, normalized_name de
serie y status de job. Entrega migraciones y los modelos, sin UI.
```

**P2 — Open Library**
```text
Implementa OpenLibraryProvider tras la interfaz BookProvider
(searchByIsbn, searchByTitleAuthor, getByExternalId) mapeando
/search.json, /isbn/{isbn}.json y /api/books a CanonicalCandidate:
título, autores[{name,role}], isbn10/13, editorial, año, idioma, páginas,
sinopsis, subjects, coverUrls con covers.openlibrary.org/b/id/{cover_i}-L.jpg?default=false
y series si el campo viene. Cachea el JSON crudo. Sin clave. Maneja
respuesta vacía de /isbn (200 sin title) como no-encontrado. Tests con
fixtures grabadas (sin llamadas reales en CI).
```

**P3 — Google Books**
```text
Implementa GoogleBooksProvider: GET /v1/volumes con q=isbn:{isbn} y
q=intitle:{title}+inauthor:{author}&langRestrict=es, API key solo desde
env GOOGLE_BOOKS_API_KEY. Mapea volumeInfo (title, subtitle, authors,
publisher, publishedDate→año, industryIdentifiers→isbn10/13, pageCount,
categories, description, imageLinks) a CanonicalCandidate. Convierte la
miniatura en URL grande (zoom=0). Cachea crudo con TTL. Trata 429 como
error reintentable Tipado (RateLimitError), no como "sin resultados".
```

**P4 — Hardcover y series**
```text
Implementa HardcoverProvider (GraphQL https://api.hardcover.app/v1/graphql,
header Authorization: Bearer $HARDCOVER_TOKEN) con:
1) búsqueda por título/autor e ISBN en editions, trayendo
   cached_featured_series y book_series{position,details,series{
   id,name,slug,books_count,primary_books_count,is_completed}}.
2) getSeriesWorks(seriesId) FILTRANDO canonical_id IS NULL,
   is_partial_book=false, compilation=false y distinct_on position
   ordenando por users_count desc (como recomienda la guía oficial de
   Hardcover) para devolver la serie limpia y ordenada.
Mapea a SeriesMembership[] con position (decimal), kind deducido de
details (novella/prequel/compilation/omnibus/main) y total primario.
Tests con fixtures: un libro de trilogía completada y una precuela 0.5.
```

**P5 — Matcher**
```text
Implementa el Matcher: normaliza títulos (sin acentos, sin artículo inicial,
separando subtítulo) y autores ("Apellido, Nombre"→"Nombre Apellido").
Puntúa candidatos 0-100 con: ISBN exacto = 100 directo; título 40 (exacto/
sin subtítulo/similitud token-set), autor 30, idioma 10 (-15 si distinto),
año 10 (±1=10, ±3=5), editorial/páginas 10. Devuelve score total + desglose
por señal y clasifica: >=95 auto, 70-94 revisión, <70 descartar.
Tests: mismo título distinto autor (<70 por autor), ISBN-10 convertido a 13
debe dar 100, título ES vs EN con ISBN debe dar 100.
```

**P6 — Detector de series por título (fallback)**
```text
Implementa detectSeriesFromTitle(title, subtitle) que devuelva
{seriesNombre?, position?, total?, confianza} o null. Casos: "Libro II",
"Tomo 3", "Vol. 2", "(1 de 3)", "#2", "Book 2 of The X Series", romanos
I-XX. Posición decimal permitida (0.5). Si solo hay número sin nombre de
serie, position con confianza baja y nombre null. Tabla de tests en
español e inglés; nunca inventes un total que no esté en el título/fuente.
```

**P7 — Portadas**
```text
Implementa CoverFetcher.download(urls[]): prueba URLs en orden, timeout 10s,
máx 5MB, allowlist de dominios (covers.openlibrary.org, books.google.com,
hardcover...), valida que sea imagen real (MIME + magic bytes) y >=200x300,
rechaza imágenes en blanco/uniformes, convierte a JPEG sRGB, genera
miniatura WebP 300x450, guarda en covers/{sha256}.jpg deduplicado por
hash y devuelve {sha256,width,height,sourceUrl}. Errores tipados por causa.
```

**P8 — UI de candidatos + lote**
```text
Construye: (1) modal de candidatos de metadatos que recibe la lista
puntuada del backend y muestra por candidato miniatura, título, autor,
editorial/año/idioma, serie+posición si existe, % de coincidencia con
desglose desplegable, selección por radio y botón Aplicar; tabla de campos
con su fuente; (2) editor inline de serie con campos bloqueables;
(3) panel de lote con progreso, contadores (aplicados/revisar/sin
resultados/errores), cancelar y reintentar. Respeta la guía visual de mi
app. No llames a proveedores externos desde el frontend: solo a mi API.
```

**P9 — Tests del dataset de oro**
```text
Crea el dataset de oro (fixture por libro: consulta esperada → work,
serie, posición, total) con: Harry Potter 1 y 7 (ES), una trilogía en
curso, "El nombre del viento", un mismo-título-distinto-autor, una
precuela/novela 0.5, un omnibus, un libro sin portada en ninguna fuente.
Escribe tests que ejecuten el pipeline completo (proveedores mockeados
con fixtures → matcher → series → apply) y fallen si cambia una posición,
un total o se aplica un match <95 en modo lote.
```

---

## 15. Orden de trabajo recomendado (checklist para ir marcando)

1. ☐ Dataset de oro definido en papel (qué debe salir para 20 libros) — *antes de programar*
2. ☐ Claves Google Books + Hardcover creadas y guardadas en `.env`
3. ☐ Fixtures JSON grabadas de los 3 proveedores
4. ☐ Esquema BD + migraciones (§8)
5. ☐ `CanonicalCandidate` + interfaz + OpenLibrary (§9.1)
6. ☐ Google Books + portadas utilizables
7. ☐ Matcher + umbrales probados contra el dataset de oro
8. ☐ CoverFetcher con validación y dedupe
9. ☐ Search/apply transaccional respetando `locked_fields`
10. ☐ Modal de candidatos (individual) — primera entrega visible
11. ☐ Hardcover series + SeriesResolver + badge/vista de serie
12. ☐ JobQueue lote + panel de progreso/informe
13. ☐ Casos raros: omnibus, 0.5, subseries, merge de series
14. ☐ Medir: % auto-match, % portada, % serie correcta sobre el dataset de oro; ajustar pesos solo con datos

---

## 16. Enlaces de referencia para el desarrollador
- Open Library — Docs API y Covers API: https://openlibrary.org/dev/docs/api/covers
- Google Books API — https://developers.google.com/books/docs/v1/using (clave y cuota por proyecto)
- Hardcover — Guía oficial “Getting all books in a series” (filtros anti-duplicados): https://docs.hardcover.app/api/guides/gettingbooksinseries/
- Hardcover — Esquema Series (`books_count`, `primary_books_count`, `is_completed`): https://docs.hardcover.app/api/graphql/schemas/series/
- Hardcover — Esquema Books (`book_series`, `featured_book_series`): https://docs.hardcover.app/api/graphql/schemas/books/
