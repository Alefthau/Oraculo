# Adaptación Android + Web: injertar «Buscar metadatos» en tu app casi terminada

> Este documento adapta `01_Hoja_de_ruta_metadatos_series_portadas.md` a tu caso real: **app ya casi terminada, en español, en Android y en web**.
>
> Idea central: **no rehaces nada**. Añades (1) un módulo nuevo de metadatos en el cliente, (2) tablas nuevas en tu BD local sin tocar las existentes, y (3) un pequeño servicio de metadatos en servidor que guarda las claves API y habla con Open Library, Google Books y Hardcover.

---

## 0. Lo único que falta concretar (y cómo este plan lo cubre)

No has dicho el framework. Las tres posibilidades habituales para «Android + web» son:

| Si tu app es… | Cliente | BD local típica | Carpeta del módulo nuevo |
|---|---|---|---|
| **Flutter/Dart** | Un código para Android y web | Drift (SQLite) / sqflite / Isar | `lib/features/metadata/` |
| **React Native / Expo** | RN + Expo Web | expo-sqlite / WatermelonDB | `src/features/metadata/` |
| **React/Vue + Capacitor** | Web empaquetada como APK Android | SQLite (plugin Capacitor) / Dexie (IndexedDB) | `src/features/metadata/` |

El diseño de este documento es **válido para los tres**: solo cambian la carpeta, la librería de BD local y cómo se lanzan tareas en segundo plano (§5). Al final (§11) tienes un prompt maestro agnóstico y tres variantes cortas por framework. Cuando me digas cuál es el tuyo, te lo dejo cerrado en una sola versión.

---

## 1. Arquitectura recomendada Android + Web

```
┌──────────────────────────── CLIENTES (sin claves API) ─────────────────────────────┐
│  Android (APK)                                        Web (navegador / PWA)          │
│  ├─ Biblioteca + lector EPUB (ya lo tienes)           ├─ Biblioteca + lector (ya)    │
│  ├─ feature/metadata:                                 ├─ feature/metadata:           │
│  │    · Modal «Buscar metadatos»                      │    · Modal «Buscar metadatos»│
│  │    · Cola local (WorkManager)                      │    · Cola local (Web Worker) │
│  │    · BD local (Room/Drift/SQLite)                  │    · BD local (IndexedDB/SQL)│
│  │    · Portadas en almacenamiento interno            │    · Portadas en IndexedDB   │
└──────────────┬──────────────────────────────────────────────────────┬───────────────┘
               │  HTTPS, solo a TU servidor                           │
               ▼                                                      ▼
        ┌──────────────────────────────────────────────────────────────────┐
        │  TU BACKEND (el que ya tienes, o uno mini: Cloudflare Worker,   │
        │  Supabase Edge Function, tu VPS, Node/Python/FastAPI…)          │
        │                                                                  │
        │  MetadataService ── guarda GOOGLE_BOOKS_API_KEY + HARDCOVER_TOKEN│
        │    ├─ OpenLibraryProvider      (sin clave)                       │
        │    ├─ GoogleBooksProvider      (con clave, cuota por proyecto)   │
        │    ├─ HardcoverProvider        (token; series y posiciones)      │
        │    ├─ Matcher + SeriesResolver (la lógica de la §6 del doc 01)   │
        │    ├─ JobQueue en servidor (si hay cuentas) / síncrono si no     │
        │    └─ Caché de respuestas (Redis/SQLite) con TTL 30 días         │
        └───────────────┬──────────────────┬──────────────────┬────────────┘
                        ▼                  ▼                  ▼
                   Open Library      Google Books         Hardcover
```

### Por qué hace falta ese mini-servidor (aunque tu app sea «local»)
1. **Las claves dentro de un APK o de un JS de web se extraen en minutos.** Si Hardcover/Google las ven en claro, además de filtrarse, Google limita la cuota al proyecto: abusaría cualquiera.
2. **CORS en web:** algunos endpoints (Hardcover GraphQL) no están pensados para llamarse desde el navegador.
3. **Caché compartida:** si el mismo libro se busca en Android y en web, se paga una sola petición.
4. **Portadas:** el servidor puede descargarlas, validarlas y servir miniaturas; el cliente solo guarda el hash y la URL de origen para re-descargarlas en el otro dispositivo.

**Alternativa solo si la app es 100 % personal y sin backend:** modo «trae tu propia clave» — el usuario pega su token de Hardcover y su clave de Google en Ajustes; se guardan con Android Keystore (en Android) y… en web no hay almacenamiento seguro real: hay que asumir que es borrable/de lectura por scripts de la propia app. Úsalo solo como modo avanzado, nunca con *tus* claves incrustadas en el binario.

**Si tu web ya tiene backend** (muy probable si hay cuentas/sync): no crees otro servidor. Añades el módulo `metadata/` *dentro* de tu backend existente y reutilizas su auth, su ORM y su despliegue.

---

## 2. Regla de oro para una app «casi terminada»: solo aditivo

Tu lector, tu progreso de lectura y tus IDs de libro **no se tocan**:

- ✅ **Nuevas tablas** (§3): `works, editions, authors, work_authors, series, work_series, tags, work_tags, cover_files, external_ids, field_sources, metadata_jobs, provider_cache_local` (la caché «gorda» vive en el servidor; en cliente basta caché corta de respuestas por libro).
- ✅ **En tu tabla de libros solo AÑADES columnas** con migración no destructiva: `work_id, edition_id, cover_hash, cover_source_url, metadata_status, metadata_confidence, locked_fields (JSON)`, y las de plataforma `file_ref` (ver §4).
- ❌ Nunca recrees la tabla `books`, nunca cambies sus PKs (romperías progreso/sync), nunca renombres campos que ya usa tu lector.
- ✅ Todo lo nuevo va en una carpeta/feature `metadata` aislada (§4). Si algo falla, desactivas la feature y la app sigue igual que hoy.

> En Room (Android) = migraciones versionadas con `fallbackToDestructiveMigration` **prohibido** en producción. En Drift/sqmflite/Expo SQLite/Dexie = migración `onUpgrade` que solo hace `ALTER TABLE ADD COLUMN` + `CREATE TABLE IF NOT EXISTS`.

---

## 3. Esquema de datos adaptado (solo los añadidos)

Usa el esquema completo del documento 01 (§8). Cambios Android+Web:

```sql
-- AÑADIR a tu tabla books existente (no recrearla):
ALTER TABLE books ADD COLUMN work_id TEXT;
ALTER TABLE books ADD COLUMN edition_id TEXT;
ALTER TABLE books ADD COLUMN cover_hash TEXT;
ALTER TABLE books ADD COLUMN cover_source_url TEXT;
ALTER TABLE books ADD COLUMN metadata_status TEXT NOT NULL DEFAULT 'pending';
-- pending | matched | review | not_found | error
ALTER TABLE books ADD COLUMN metadata_confidence INTEGER;
ALTER TABLE books ADD COLUMN locked_fields TEXT NOT NULL DEFAULT '[]';
-- JSON con campos bloqueados por el usuario: ["title","series","cover"]
ALTER TABLE books ADD COLUMN file_ref TEXT;
-- Plataforma: {"type":"android_uri","value":"content://..."} |
--             {"type":"web_blob","value":"<id en IndexedDB>"} |
--             {"type":"server","value":"https://…/files/{bookId}.epub"}
```

- **`file_ref` separado por plataforma** es obligatorio en Android+Web: en Android el libro importado se referencia por URI del *Storage Access Framework* (SAF) o por copia en almacenamiento interno; en web el EPUB vive como `Blob` en IndexedDB (o en OPFS en Chrome). La misma obra sincronizada en otro dispositivo nunca debe asumir que la ruta del otro vale.
- **`cover_hash` + `cover_source_url`**: la portada descargada se guarda en local (Android: `filesDir/metadata/covers/{hash}.jpg`; web: Blob en IndexedDB / Cache Storage), pero guardando la URL de origen el otro dispositivo puede re-descargarla sin servidor de imágenes.
- **UUIDs como PK en las tablas nuevas** (`works.id`, etc.): sin autoincrementales de un solo dispositivo, para que Android y web puedan crear la misma obra sin colisionar si luego añades sync.
- `work_series.position` sigue siendo `REAL` (0, 0.5, 1.5…) — en Room/Drift/IndexedDB también: nunca `INT`.

---

## 4. Dónde va cada pieza nueva (sin tocar tu arquitectura)

### 4.1 En el cliente (Android + Web), carpeta `features/metadata/`
```
features/metadata/
  ├─ ui/
  │   ├─ MetadataCandidatesSheet.*        # modal inferior en móvil / diálogo en web
  │   ├─ SeriesEditor.*                    # nombre, posición, total, completada (bloqueable)
  │   ├─ MetadataBatchPanel.*             # progreso del lote, reintentar, cancelar
  │   └─ SeriesBadge.*                     # «Libro 2 de 3», «Trilogía»…
  ├─ data/
  │   ├─ MetadataRepository.*              # habla SOLO con tu backend /metadata/*
  │   ├─ MetadataLocalDao.*                # tu BD local: works/series/covers/jobs
  │   └─ CoverStore.*                      # guarda portada (interno Android / IndexedDB web)
  ├─ domain/
  │   ├─ models.*                          # CanonicalCandidate, SeriesMembership…
  │   └─ apply_metadata.*                  # lógica de aplicar respetando locked_fields
  └─ jobs/
      ├─ MetadataBatchJob.*                # Android: WorkManager · Web: Web Worker
      └─ (en web sin Worker: cola simple con setTimeout + persistencia en BD local)
```
Reutiliza **tu** gestor de estado (Riverpod/Bloc si Flutter · Redux/Zustand/Context si RN/React · Pinia si Vue), **tu** cliente HTTP (Dio/`fetch`/OkHttp…), **tu** sistema de navegación y **tu** design system. El prompt de la §11 se lo ordena explícitamente a la IA.

### 4.2 En el servidor (tu backend actual o un servicio mini aparte)
```
backend/metadata/            (o servicio aparte metadata-service/)
  ├─ providers/OpenLibraryProvider.*    # /search.json, /isbn/{isbn}.json, covers ?default=false
  ├─ providers/GoogleBooksProvider.*    # v1/volumes, clave desde env, trata 429 como reintentable
  ├─ providers/HardcoverProvider.*      # GraphQL: cached_featured_series + book_series
  │                                     #   + getSeriesWorks con filtros anti-duplicados
  ├─ matcher.*                          # normalización ES + scoring 0-100 (§6 doc 01)
  ├─ series_resolver.*                  # posición/total/completada/tipo, decimales, N:M
  ├─ cover_fetcher.*                    # descarga+validación+hash (en servidor: S3/disco)
  └─ routes.*                           # POST /metadata/search, /apply, /batch …
```
Si no tienes backend y no quieres montar VPS: la ruta rápida es un **Cloudflare Worker** o una **Supabase Edge Function** con esas tres rutas y las claves en sus *secrets*. Es un solo fichero por proveedor.

### 4.3 Contrato API (el mismo para Android y web)
```http
POST /metadata/search
Body: { "isbn13": "9788408172176", "title": "El nombre del viento",
        "author": "Patrick Rothfuss", "filenameHint": "Rothfuss - El Nombre del Viento",
        "language": "es", "acceptLanguage": "es" }
200 → { "candidates": [ { "score": 98, "scoreBreakdown": {"title":40,"author":30,…},
        "provider": "hardcover", "externalId": "…",
        "title": "El nombre del viento", "authors": [{"name":"Patrick Rothfuss","role":"author"}],
        "isbn13": "…", "publisher": "Plaza & Janés", "year": 2007, "language": "es",
        "coverUrl": "https://…-L.jpg", "series": [
          { "name": "Crónica del asesino de reyes", "position": 1,
            "total": 3, "primaryTotal": 3, "isCompleted": true } ],
        "description": "…" } ] }

POST /metadata/apply          # el SERVIDOR guarda obra/edición/serie y descarga la portada,
Body: { "bookId": "…", "candidate": {…}, "lockedFields": ["title"] }
                              # el cliente recibe los ids resultantes y su copia local
POST /metadata/batch  { "bookIds": ["…","…"] }  → { "batchId": "…" }
GET  /metadata/batch/{id}                     → progreso por estado (para el panel)
POST /metadata/batch/{id}/cancel
PATCH /books/{id}             # edición manual en cliente → marca locked_fields (solo local)
GET  /series/{id}             → membresías ordenadas + huecos («te falta el 2»)
```

> Si tu app es **local-first sin cuentas**, simplifica: `/search` y `/apply` síncronos desde el cliente, y la cola vive en el cliente (WorkManager/Worker). El contrato JSON no cambia; solo cambia dónde corre el Matcher. El resumen «series/postadas guardadas» se escribe en la BD local (y en la del servidor si existe).

---

## 5. Plataforma: Android y Web, las diferencias que te van a doler

### Android
- **Permiso** `INTERNET` en el manifest (si las llamadas van al servidor basta HTTPS normal).
- **Importar EPUBs**: usa el *Storage Access Framework* (`ACTION_OPEN_DOCUMENT`) y persiste el permiso (`takePersistableUriPermission`). Copia el archivo a `filesDir/books/{bookId}.epub` **o** el usuario perderá el acceso al reinstalar/actualizar. Guarda en `file_ref` la URI *o* la ruta interna resultante.
- **Lote en segundo plano**: `WorkManager` con trabajo único por tanda (`enqueueUniqueWork`), constraints `NetworkType.CONNECTED`, `setBackoffCriteria(EXPONENTIAL…)`. Sin esto, Android mata el proceso a mitad de la importación masiva.
- **Portadas**: `filesDir/metadata/covers/` (no `cacheDir`: el sistema puede borrarla). Miniaturas generadas con tu librería de imágenes (Coil/Glide) o al descargar.
- **Claves**: jamás en el APK. Si usas modo BYO-key, guárdalas con Keystore (`EncryptedSharedPreferences` / `flutter_secure_storage`).

### Web
- **Importar**: `<input type=file accept=".epub,.pdf" multiple>` + arrastrar y soltar. El *File System Access API* solo existe en Chromium: úsalo como mejora progresiva, nunca como única vía.
- **Guardar el archivo**: como `Blob` en IndexedDB. Ojo a la cuota y a que Safari puede desalojar IndexedDB inactivo: si el archivo es grande y hay sync, súbelo a tu servidor y guarda solo la URL (`file_ref.type=server`).
- **Lote**: Web Worker con la cola, o cola en la pestaña con estado persistido en IndexedDB (al recargar, se reanuda: `metadata_jobs` con `status='queued'`). Asume que al cerrar la pestaña el lote **se pausa**, no sigue en segundo plano.
- **CORS/claves**: por eso las llamadas van a tu servidor `https://tuapp.com/metadata/…`, nunca directas a Hardcover/Google desde el navegador.
- **PWA**: si la web se instala como app Android (TWA/PWABuilder), el mismo código web vale; WorkManager no aplica — la cola es la de pestaña.

### Lo que SÍ es igual en ambas
Mismo modal de candidatos (bottom-sheet en móvil, diálogo centrado en web), mismo editor de serie en español, mismos textos: «Buscar metadatos en Internet», «Libro 2 de 3», «Trilogía completada», «Saga en publicación», «Sin datos de serie», «Aplicar», «Revisar», «Ignorar», estados del lote: «Buscando… / Aplicado / Por revisar / Sin resultados / Error».

---

## 6. Orden de integración sobre tu app terminada (sprint de ~1–2 semanas)

| Día | Qué haces | Qué NO tocas |
|---|---|---|
| 1 | Crea las claves (Google Cloud restringida a Books API + token Hardcover), métele mano al mini-servidor o módulo backend con Open Library (sin clave ya funciona) | Tu lector ni tu biblioteca actual |
| 2 | Migración aditiva en BD local + tablas nuevas (§3), con test de que tu biblioteca/progreso actuales sobreviven a la migración | PKs ni campos existentes |
| 3 | `MetadataRepository` contra tu backend + modal de candidatos (individual) reutilizando tu design system | Navegación global |
| 4 | CoverStore + aplicar (transacción local; si falla la portada, los metadatos igual se guardan y la portada queda `pending` reintentable) | Tu lector EPUB |
| 5 | Hardcover en servidor + SeriesResolver + badge «Libro 2 de 3» + editor de serie bloqueable | — |
| 6 | Lote: WorkManager (Android) + Worker/cola (web) + panel de progreso con «Por revisar» | — |
| 7 | Dataset de oro en español (§7), ajustes de pesos del Matcher, pulido de textos | — |

**Criterio de salida v1:** en Android y en web, un libro importado muestra botón «Buscar metadatos», eliges candidato, se guardan título/autor/portada/serie+orden, y al volver a buscar no se pisa lo que editaste a mano. Sin errores en el lector ni pérdida de progreso al migrar la BD.

---

## 7. Dataset de oro en español (reutiliza el del doc 01, §11)

Igual que en el documento 01, pero **resultados esperados en ES**: Harry Potter 1 y 7 en edición española (posición y total 7), una trilogía en curso (total conocido pero *no* completada → la UI debe decir «3 publicados», no «Trilogía»), «El nombre del viento» (1 de Crónica del asesino de reyes), mismo título/distinto autor, precuela 0.5, ómnibus, libro sin portada. Los fixtures se graban del servidor (los proveedores se mockean en CI, nunca red real en tests de Android/web).

---

## 8. Riesgos específicos Android+Web

| Riesgo | Mitigación |
|---|---|
| Clave filtrada en APK/JS | Claves solo en servidor; si BYO-key personal, Keystore en Android y aviso en web |
| Migración de BD que borra la biblioteca | Solo `ADD COLUMN`/`CREATE TABLE`; test de migración con una BD «de producción» de ejemplo |
| URI de SAF caduca tras reinstalar | Copiar EPUB a almacenamiento interno al importar + `takePersistableUriPermission` |
| Safari/web borra IndexedDB | Archivos grandes a servidor; portadas re-descargables por `cover_source_url` |
| Lote cancelado por el SO al bloquear el móvil | WorkManager con constraints y trabajo único reanudable desde `metadata_jobs` |
| Duplicar trabajo Android vs web | Toda la lógica pesada (proveedores/matcher/series) UNA vez en el servidor; clientes finos |

---

## 9. Prompt maestro v2 — para pegar en TU proyecto (Android + Web, ya casi terminado)

```text
Contexto: mi app lectora (tipo Calibre) ya está casi terminada, en español,
para Android y web. Ya funcionan: biblioteca, importación de EPUB/PDF,
lector y progreso de lectura. NO reescribas ni refactorices nada de eso.
Vas a AÑADIR la sección «Buscar metadatos en Internet» como módulo nuevo
y aislado `features/metadata` (cliente) + `backend/metadata` (si mi repo
tiene backend; si no, créalo como servicio mini separado).

STACK: [Flutter(Dart)/Drift/Riverpod | React Native+Expo+TS+expo-sqlite+Zustand |
React+TS+Vite+Capacitor+Dexie — BORRA los que no sean y deja el tuyo,
o dime «detecta el stack leyendo el repo y respétalo»].
BD actual: [Room/Drift/expo-sqlite/IndexedDB…]. Backend actual: [Node/Python/ninguno].

ANTES DE CODIFICAR: inspecciona el repo y dime: (1) dónde vive el modelo
de libro actual y su PK, (2) cómo se importan/guardan los archivos,
(3) mi cliente HTTP y gestor de estado, (4) mi sistema de migraciones.
Respeta todo eso. Prohibido: cambiar PKs, recrear tablas, tocar el lector,
usar fallback destructivo de migraciones, o incrustar claves API en el
cliente (APK/JS).

OBJETIVO: por libro o por lote, buscar metadatos en Open Library, Google
Books y Hardcover; detectar serie/saga/trilogía y posición (decimales:
0, 0.5 permitidos); descargar portada; guardarlo todo con procedencia.

1. SERVIDOR (guarda los secretos; el cliente nunca llama directo a los
   proveedores). Claves solo en variables de entorno del servidor:
   GOOGLE_BOOKS_API_KEY, HARDCOVER_TOKEN.
   - OpenLibraryProvider: /search.json, /isbn/{isbn}.json; portada
     covers.openlibrary.org/b/id/{cover_i}-L.jpg?default=false.
   - GoogleBooksProvider: /v1/volumes?q=isbn:… / intitle:…+inauthor:…&langRestrict=es;
     429 = error reintentable tipado, no «sin resultados».
   - HardcoverProvider (GraphQL): cached_featured_series y
     book_series{position,details,series{id,name,slug,books_count,
     primary_books_count,is_completed}}; getSeriesWorks filtrando
     canonical_id IS NULL, is_partial_book=false, compilation=false y
     quedándose con el más popular por posición.
   Cada proveedor mapea a CanonicalCandidate (título, autores con rol,
   isbn10/13, editorial, año, idioma, páginas, sinopsis, temas, coverUrls,
   series[]) y cachea el JSON crudo 30 días.

2. MATCHER en servidor: normaliza en español (sin acentos, sin artículo
   inicial, título/subtítulo separados, «Apellido, Nombre»→«Nombre Apellido»).
   Score 0-100: ISBN exacto=100; título 40, autor 30, idioma 10 (−15 si
   distinto), año 10, editorial/páginas 10. ≥95 auto, 70-94 revisión,
   <70 no aplicar. Responde con scoreBreakdown por candidato.

3. SERIESRESOLVER en servidor: Hardcover > patrón de título (libro|tomo|
   volumen|book + nº/romanos I-XX, «2 de 3», «#2») > resto. Valida con la
   lista completa de la serie: total primario y is_completed. Guarda en BD
   posición/total/completada; la etiqueta («Bilogía», «Trilogía», «Saga»,
   «Libro único») se deriva en UI. Soporta 0, 0.5, omnibus sin posición y
   obra en varias series con una destacada. Canonicaliza por nombre
   normalizado + autor principal.

4. COVERFETCHER en servidor: prueba coverUrls en orden (timeout 10s,
   máx 5 MB, allowlist anti-SSRF), valida imagen real ≥200x300 y no en
   blanco, JPEG + miniatura WebP 300x450, sha256 como nombre. Devuelve
   coverUrl/miniatura; el cliente guarda además cover_source_url/hash.

5. BD LOCAL — migración ADITIVA sobre mi tabla de libros existente:
   nuevas tablas works, editions, authors, work_authors, series,
   work_series(position REAL, position_label, kind, is_primary,
   confidence, source), tags, work_tags, cover_files(sha256, path/blob,
   width, height, source_url), external_ids, field_sources, metadata_jobs;
   y columnas nuevas en books: work_id, edition_id, cover_hash,
   cover_source_url, metadata_status, metadata_confidence, locked_fields
   (JSON, def. '[]'), file_ref (JSON de plataforma: android_uri |
   web_blob | server). PKs nuevas con UUID. Incluye test de migración:
   una BD antigua con libros y progreso debe sobrevivir intacta.

6. CLIENTE (Android y web, mismo código de features/metadata):
   - MetadataRepository: solo llama a MI servidor: POST /metadata/search,
     POST /metadata/apply, POST /metadata/batch, GET /metadata/batch/{id},
     POST /metadata/batch/{id}/cancel, GET /series/{id}. Reutiliza mi
     cliente HTTP y mi estado. Textos de UI en español.
   - UI: botón «Buscar metadatos en Internet» en la ficha; bottom-sheet en
     móvil / modal en web con candidatos (miniatura, título, autor,
     editorial/año/idioma, serie+posición si la fuente la da, % con
     desglose, radio + «Aplicar»); tabla campo→valor→fuente; editor inline
     de serie (nombre/posición/total/completada) que al guardar marca el
     campo en locked_fields; badge en biblioteca «Libro 2 de 3» solo con
     total fiable; vista de serie ordenada con huecos («Te falta el 2»);
     panel de lote con progreso y contadores: Aplicados / Por revisar /
     Sin resultados / Errores, con reintentar y cancelar.
   - CoverStore: Android → filesDir/metadata/covers/{hash}.jpg;
     web → Blob en IndexedDB. Si no hay portada, placeholder tipográfico.
   - Jobs: Android → WorkManager, trabajo único por lote, constraint de
     red CONECTED y backoff exponencial; web → Web Worker o cola con
     estado en metadata_jobs para reanudar tras recargar la página.
     Importación Android por SAF copiando a almacenamiento interno;
     web por input múltiple + drag&drop (Blob a IndexedDB).

7. APLICAR (transacción local): crea/actualiza obra+edición+autores+tags+
   series+cover+external_ids+field_sources respetando SIEMPRE
   locked_fields. Si falla la red a mitad, rollback y job en error
   visible en el panel. Nunca sobrescribas mi progreso de lectura.

8. TESTS: fixtures JSON (mock de proveedores, sin red en CI) para
   mappers/matcher/series; test de migración de BD antigua; test del
   dataset de oro en español: Harry Potter 1 y 7 (ES), trilogía en curso
   (no decir «Trilogía» si no está completada), El nombre del viento,
   mismo título distinto autor, precuela 0.5, ómnibus, sin portada.

ENTREGA en este orden, un mensaje por bloque, sin mezclar:
A) servidor: proveedores+matcher+SeriesResolver+CoverFetcher (con rutas)
B) migración BD local + DAO (con test de supervivencia de datos)
C) Repository + modal de candidatos + aplicar (individual)
D) badge/editor de serie en español
E) lote Android (WorkManager) y web (Worker/cola) + panel
F) tests del dataset de oro
En cada bloque: archivos exactos (ruta), código completo y cómo probarlo
en Android y en web con un ISBN de saga en español. Si tu framework es
Flutter usa paquetes idiomáticos (Dio, drift, cached_network_image solo si
ya lo uso); si es RN/Expo, expo-sqlite/fetch; si es web+Capacitor,
Dexie/fetch + plugin de filesystem solo donde ya lo use.
Si un campo no viene de la API, null + log: no inventes datos.
```

---

## 10. Prompts cortos por framework (elige el tuyo)

**Flutter (Dart)**
```text
En mi app Flutter (Android+web, Drift como BD local, [Riverpod/Bloc]),
añade SOLO el módulo lib/features/metadata/ siguiendo el plan: el cliente
habla únicamente con mi servidor POST /metadata/search|apply|batch
(nunca claves en el cliente; Dio sin interceptores a proveedores externos).
Migración Drift aditiva: nuevas tablas works/editions/series/work_series
(position REAL)/cover_files/external_ids/field_sources/metadata_jobs y
columnas nuevas en mi tabla de libros (work_id, cover_hash,
metadata_status, locked_fields JSON, file_ref JSON). Respeta mi PK actual
de libros y mi progreso. UI en español: bottom-sheet de candidatos en
móvil, diálogo en web; badge «Libro 2 de 3». Portadas: en Android a
filesDir vía path_provider, en web como Blob en Drift/IndexedDB según mi
setup actual. Lote: WorkManager en Android; en web, cola persistida en
metadata_jobs reanudable. Tests:unit de modelos + widget del modal con
fixtures, y test de migración drift antigua→nueva.
```

**React Native / Expo (TypeScript)**
```text
En mi app Expo RN+web (expo-sqlite, [Zustand/Redux], fetch), añade el
módulo src/features/metadata/: Repository que solo llama a mi servidor
/metadata/search|apply|batch (cero claves en la app ni en el bundle web).
Migración expo-sqlite aditiva (misma lista de tablas/columnas del plan,
position REAL, locked_fields JSON, file_ref por plataforma). UI español:
modal/bottom-sheet de candidatos puntuados con desglose; editor de serie
bloqueable; badge «Libro 2 de 3»; panel de lote reutilizando mi navegación.
Portadas con expo-file-system en nativo y Blob/IndexedDB en web según
Platform.OS. Lote: job persistido en SQLite y reanudado al abrir la app
(en nativo con BackgroundFetch/TaskManager solo si ya lo uso; en web con
cola en pestaña). Importación: DocumentPicker en nativo, input file en web.
Tests Jest con fixtures mockeando fetch a mi servidor.
```

**Web React/Vue + Capacitor (TypeScript)**
```text
En mi app web+Capacitor ([React/Vue], Dexie/IndexedDB como BD local),
añade src/features/metadata/ con Repository hacia mi servidor
/metadata/* (HTTPS; sin claves ni llamadas directas a Hardcover/Google
desde el navegador por CORS). Guarda en Dexie las tablas nuevas del plan
y en mi tabla de libros solo campos nuevos (work_id, cover_hash,
metadata_status, locked_fields, file_ref). Portadas como Blob en Dexie.
UI español reutilizando mi design system/modal: candidatos con % y
desglose, serie+posición, editor bloqueable, badge «Libro 2 de 3», panel
de lote con Worker o cola reanudable tras recargar. En Android (Capacitor)
la importación usa el plugin/selector que ya use la app si existe; si no,
<input type=file multiple> que funciona igual en el WebView. Tests Vitest
con fixtures y Playwright smoke del flujo buscar→aplicar.
```

---

## 11. Para cerrarlo en una sola versión, dime esto (copia y rellena)

```text
Framework: Flutter / React Native-Expo / React+Capacitor / Vue+Capacitor / otro: ___
Cliente HTTP y estado: ___
BD local y cómo migras: ___
¿Tienes backend propio? Sí (Node/Python/…) / No → mini-servidor recomendado
¿Cuentas/sync entre Android y web? Sí / No (local-first)
Gestor de archivos ya usado en Android (SAF/document picker): ___
```

Con eso te devuelvo el prompt maestro **sin alternativas**, con rutas de archivo exactas para tu repo y el orden de pegado en tu asistente.

## 12. Referencias
- Diseño base (fuentes, matcher, series, esquema): `01_Hoja_de_ruta_metadatos_series_portadas.md`
- Hardcover — guía oficial de listar series sin duplicados: https://docs.hardcover.app/api/guides/gettingbooksinseries/
- Hardcover — esquema Series/Books: https://docs.hardcover.app/api/graphql/schemas/series/ · https://docs.hardcover.app/api/graphql/schemas/books/
- Open Library — Covers API (`?default=false` para no guardar la imagen en blanco): https://openlibrary.org/dev/docs/api/covers
- Google Books API (clave y cuota por proyecto): https://developers.google.com/books/docs/v1/using
