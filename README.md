# Pliego

**Biblioteca digital personal, lector y traducción de libros.** Una PWA instalable, en español, con identidad visual propia: portadas protagonistas, tipografía editorial (Literata + Inter), tres temas de lectura y una interfaz tranquila pensada para leer.

> Estado: **Fase 5 de 15** — sobre la base de la Fase 1 (arquitectura, diseño, almacenamiento, PWA) ya funcionan la **importación real de EPUB y PDF** y los **lectores EPUB (EPUB.js) y PDF (PDF.js)**: índice, búsqueda, marcadores, ajustes de lectura o de vista, temas, progreso persistente y miniaturas. Lo que aún no está implementado aparece marcado como **pendiente** y explica en qué fase llegará; ningún botón simula una función.

---

## 1. Decisión tecnológica

| Pieza | Elección | Motivo |
| --- | --- | --- |
| Interfaz | **React 19 + TypeScript 5.9 (estricto)** | Componentes reutilizables, tipado fuerte de modelos y servicios, ecosistema maduro. |
| Empaquetado | **Vite 8** | Arranque y compilación casi instantáneos, rutas con alias `@/`, salida estática lista para cualquier CDN. |
| Enrutado | **React Router 7 con `HashRouter`** | Las rutas viven tras `#`, así que la app funciona en GitHub Pages bajo el subpath `/Oraculo/` sin reescrituras de servidor ni `404.html`. |
| PWA | **vite-plugin-pwa (Workbox)** | Service worker con precaché de la aplicación, `manifest.webmanifest`, iconos, instalación y aviso de actualización. |
| Datos | **IndexedDB**, sin librerías | La biblioteca, el progreso, las colecciones y los ajustes se guardan en el dispositivo. Cero dependencias extra. |
| Motor de lectura | **epub.js 0.3.93** (BSD-2-Clause) y **PDF.js (`pdfjs-dist` 6.5.438, Apache-2.0)** | EPUB.js renderiza el EPUB real (XHTML, CSS e imágenes del archivo) en un iframe aislado; PDF.js abre el binario PDF original en un lienzo con capa de texto seleccionable, índice, enlaces y búsqueda. Cada motor se carga solo al abrir su lector. |
| Iconos | **lucide-react** | Trazo fino y coherente con la interfaz. |
| Pruebas | **Vitest + Testing Library + fake-indexeddb**, y **E2E con Playwright (Python)** (`smoke.py`, `reader.py` y `pdf_reader.py`) | Lógica y almacenamiento probados sin navegador; recorrido real de la app compilada en Chromium, con EPUB y PDF reales. |
| Estilos | **CSS propio con variables de diseño** (`src/styles`) | Sin framework de UI: control total del detalle, temas claro/oscuro/sepia y movimiento reducido. |

Dependencias de ejecución: `react`, `react-dom`, `react-router-dom`, `lucide-react`, `epubjs` y `pdfjs-dist`. Nada más. El *worker*, los mapas de caracteres, las fuentes estándar y los módulos WASM de PDF.js se copian de `node_modules` a `public/pdfjs/` con `scripts/copy-pdfjs-assets.mjs` (se ejecuta solo con `predev` y `prebuild`) y el service worker los precachea para leer sin conexión.

### Identidad visual

- **Paleta**: papel cálido (`#F4EFE6`), tinta verde profunda (`#1E5B54`), latón (`#D9B373`) y un sepia de pergamino. El tema oscuro usa verde noche (`#111413`) y el sepia papel envejecido (`#EFE2CB`).
- **Tipografía**: *Literata* para títulos y texto de lectura; *Inter* para la interfaz; *Atkinson Hyperlegible* (OFL) y una monoespaciada del sistema como opciones adicionales del lector. Las fuentes se sirven desde el propio dominio (`public/fonts`).
- **Marca**: un libro abierto con un punto de luz (latón) sobre un pliegue; iconos PWA generados con `scripts/generate-icons.py`.
- **Movimiento**: transiciones suaves (140–420 ms) que respetan `prefers-reduced-motion` y el interruptor «Reducir animaciones» de Ajustes.

---

## 2. Qué se puede hacer ya (Fases 1–5)

### Importar libros (Fase 2, EPUB en la Fase 4 y PDF en la Fase 5)

- **«Añadir libros»** (cabecera en escritorio, botón «+» en móvil, y el botón del estado vacío) abre el importador real: se eligen uno o varios `.epub` o `.pdf` o se arrastran a la zona de soltar.
- Cada archivo pasa por una **cola visible** con su estado (en cola, importando, añadido, duplicado, error) y un **resumen** al terminar («3 libros añadidos · 2 duplicados omitidos · 1 archivo con error»).
- El EPUB se **valida con el motor de lectura** (EPUB.js): si está dañado o no tiene capítulos legibles se rechaza con un mensaje claro, sin dejar nada a medias.
- El PDF se **valida con PDF.js**: si está dañado se rechaza («El archivo está dañado o no es un PDF válido») y si está **protegido con contraseña** se explica que hay que quitarla o guardarlo sin contraseña antes de importarlo. Si es válido se guarda el binario original, se toman los metadatos (título, autoría, asunto, número de páginas) y la **portada de la primera página** (JPEG de hasta 480 px).
- Se leen **metadatos reales** (título, autoría, sinopsis, editorial, idioma, ISBN, fecha) y la **portada del archivo** si la trae; si no, se usa la portada generada. El **binario original** se guarda en IndexedDB (`files`) y `Book.fileRef` apunta a él; la biblioteca no carga los archivos en memoria.
- **Duplicados por huella SHA-256** del archivo: un libro ya importado no se vuelve a añadir (y se avisa). Los archivos con error se explican uno a uno.
- Los demás formatos (TXT, Markdown, FB2, cómics, DOCX/RTF, MOBI/AZW3) aparecen listados como **próximamente**; no se aceptan todavía.

### Lector EPUB (Fase 4)

- Se abre desde la ficha del libro (**Leer**) o desde la tarjeta (**Seguir leyendo**), en `#/read/<id>`. Carga el binario real desde IndexedDB, muestra el contenido con **EPUB.js** en un iframe aislado (sin scripts del libro) y recupera la posición anterior.
- **Barra superior** discreta y ocultable: volver a la ficha, título y capítulo actual, índice, buscar en el libro, marcadores y opciones de lectura.
- **Barra inferior** discreta y ocultable: barra de progreso con porcentaje, capítulo actual, página (p. ej. «Página 2 de 7»), capítulo anterior/siguiente y página anterior/siguiente. Se puede saltar al principio o al final del libro.
- **Índice real** del EPUB (nav XHTML o `toc.ncx` en EPUB 2), con subapartados, marca de «Estás aquí» y salto directo. Si el EPUB no trae índice, se numera el contenido por secciones sin inventar títulos.
- **Ajustes de lectura** (se guardan al instante en las preferencias):
  - tema **Claro / Oscuro / Sepia** (el tema del lector es el mismo que el de la app, así que todo el conjunto queda coherente);
  - tipografía **Serif (Literata) / Sans (Inter) / Mono / Hyperlegible (Atkinson)**;
  - **tamaño de letra** de 15 a 28 px con botones A− / A+ y deslizante;
  - **interlineado** Compacto / Normal / Amplio; **márgenes** Estrechos / Medios / Amplios; **espaciado entre párrafos** Mínimo / Normal / Amplio;
  - **texto justificado** o alineado a la izquierda;
  - **disposición** Paginado (páginas que pasan de una en una) o Vertical (desplazamiento continuo);
  - botón **Restablecer ajustes de lectura**.
  - En escritorio la columna de lectura queda centrada con una medida cómoda; en móvil y tableta ocupa el ancho disponible.
- **Búsqueda** de una palabra o frase en todo el libro: número de coincidencias, lista con capítulo y contexto, salto a la coincidencia y **resaltado temporal** (unos 6 segundos) dibujado por encima del texto, sin tocar el contenido del EPUB.
- **Marcadores** persistentes: añadir en la posición actual (con título opcional), verlos con capítulo, porcentaje y fecha, **ir**, renombrar y eliminar.
- **Progreso real y automático**: posición (CFI), capítulo, porcentaje y fecha; se guarda con escritura diferida (1,2 s) para no castigar IndexedDB, con espejo en `localStorage` para no perder el punto si la app se cierra de golpe. Al reabrir se retoma la posición; la biblioteca, la ficha y la tarjeta muestran el porcentaje y el estado «Leyendo».
- **Teclado**: `→`, `←`, `Av Pág`, `Re Pág`, `Espacio`, `Inicio`, `Fin` y `Esc` (oculta o muestra las barras). En móvil: toque en el centro oculta/muestra las barras y toques en los laterales pasan de página.
- **Errores claros** con vuelta a la biblioteca: libro que ya no está en la biblioteca, archivo EPUB ausente en este dispositivo, EPUB dañado, EPUB sin contenido, error de carga (con **Reintentar**) y aviso si no se puede guardar el progreso. Si se cambia el tamaño de ventana o se gira el móvil, el libro se repagina sin perder la posición.

### Lector PDF (Fase 5)

- Se abre desde la ficha del libro (**Leer** / **Seguir leyendo**) o desde la tarjeta, en la misma ruta `#/read/<id>` que el EPUB; la app elige el lector según el formato del libro. El binario se lee **directamente de IndexedDB** (sin copiarlo ni recomprimirlo) y PDF.js lo dibuja página a página en un lienzo de alta densidad con su **capa de texto** encima, así que el texto se puede seleccionar y copiar.
- **Barra superior** ocultable: volver a la ficha, título y «Página X de N», navegación (índice interno o miniaturas), buscar en el PDF, marcadores y ajustes de vista.
- **Barra inferior** ocultable: deslizador de progreso con porcentaje, primera/anterior/siguiente/última página, campo para escribir un número de página (si se escribe uno mayor que el total se ajusta a la última), zoom con − / + y botón de **modo inmersivo** (pantalla completa dentro de la app, ocultando barras).
- **Ajustes de vista** (se recuerdan entre sesiones): disposición **Continuo** (todas las páginas seguidas) o **Página** (una cada vez); zoom **Ancho**, **Página**, **100 %** (tamaño original a 96 ppp, el convenio de PDF.js) o **Manual** con deslizador y botones ±10 % (de 25 % a 400 %); **rotación** de 90° en 90°; **Restablecer ajustes de vista**.
- **Navegación**: miniaturas reales de todas las páginas, **índice interno** del PDF (con subniveles, sangría y marca «Estás aquí») y **enlaces internos** del documento (saltan a su página; los externos se muestran con su dirección y se abren en una pestaña nueva). En documentos largos solo se dibujan las páginas cercanas a la ventana visible y las miniaturas se generan de forma perezosa.
- **Búsqueda real** de palabras o frases en todo el PDF, sin distinguir mayúsculas ni tildes: número de coincidencias, lista con página y contexto, salto a la coincidencia y **resaltado** dibujado sobre la página (la coincidencia activa en otro color), con una píldora para ir a la anterior/siguiente o quitar el resaltado. No modifica el archivo. En un **PDF escaneado** (sin texto seleccionable) se avisa con claridad de que la búsqueda no encontrará nada porque la app no hace OCR ni inventa coincidencias, y el campo queda desactivado.
- **Progreso persistente**: página actual, total de páginas, porcentaje, posición (`page:N`) y fecha; escritura diferida con espejo en `localStorage` y volcado inmediato al salir o recargar. Al reabrir vuelve a la última página; la ficha, la tarjeta y la biblioteca muestran «Página X de N» y el porcentaje.
- **Marcadores** persistentes en cualquier página: título opcional, lista con página, porcentaje y fecha, **ir**, renombrar y eliminar. Se guardan en IndexedDB y se borran con el libro.
- **Teclado y táctil**: `→`, `←`, `Av Pág`, `Re Pág`, `Espacio`, `Inicio`, `Fin`, `+`/`−`, `0` (ajustar al ancho), `R` (girar) y `Esc`; rueda o pinza para el zoom (con `Ctrl` o pinza) y, en página individual, toques en los laterales para pasar de página y en el centro para ocultar las barras; en continuo cualquier toque las oculta o muestra.

### Biblioteca, ficha, colecciones, búsqueda, fuentes y ajustes (Fase 1)

- **Biblioteca** (`#/`): estado vacío cuidado («Tu biblioteca te espera») con los tres caminos (añadir libros, cargar la demostración, explorar fuentes); con libros, estanterías «Continuar leyendo», «Añadidos recientemente», «Favoritos» y «Todos los libros» con filtros (Todos, Leyendo, Sin leer, Terminados, Favoritos), orden (recientes, título, autor, progreso), vista de cuadrícula o lista y búsqueda. Cada tarjeta muestra el progreso cuando lo hay.
- **Biblioteca de demostración** claramente identificada: 12 obras reales de dominio público (Cervantes, Clarín, Galdós, Bécquer, Zorrilla, Unamuno, Valera, Pardo Bazán…), 12 autores, 11 etiquetas, 3 colecciones y progreso de ejemplo. Cada libro lleva la marca «Demostración» y un aviso superior permite retirarla con un clic sin tocar el resto. Los libros de demostración no tienen archivo EPUB: su botón «Leer» explica que son fichas de ejemplo.
- **Ficha del libro** (`#/book/:id`): portada generada o real (con la nota «Portada tomada del archivo»), título, autoría, formato (EPUB o PDF), sinopsis, detalles (con el número de páginas en los PDF), etiquetas, colecciones, estado de lectura editable, favorito, progreso con anillo, **Leer** (funciona con EPUB y PDF importados), Descargar (Fase 7), Traducir (Fase 10) y Editar metadatos (Fase 3) señalados como pendientes.
- **Colecciones** (`#/collections` y `#/collections/:id`): crear, renombrar, borrar y ver los libros de cada colección; quitar libros de una colección. Los libros se añaden desde la ficha.
- **Búsqueda** (`#/search`): título, autoría, editorial, ISBN, etiquetas y colecciones, sin distinguir mayúsculas ni tildes, con resultados ordenados por relevancia.
- **Fuentes** (`#/sources`): biblioteca de este dispositivo (activa) y próximos conectores (Google Drive, Box, catálogos OPDS y Calibre), cada uno con su fase.
- **Ajustes** (`#/settings/:section`) con nueve secciones: Apariencia (tema y animaciones), Lectura (tipografía, tamaño, interlineado, márgenes, justificar), Biblioteca (vista, orden, progreso), Fuentes, Sincronización (Fase 13), Traducción (idioma y OpenRouter, deshabilitado hasta la Fase 10), Seguridad, Almacenamiento (uso real de la base local; borrar la demostración o todo) e Información (versión, compilación, instalación PWA y créditos).
- **PWA instalable**: manifest, iconos 192/512/maskable/apple-touch, service worker con precaché, aviso «Pliego ya está listo para funcionar sin conexión» y botón «Actualizar» cuando hay versión nueva. En la cabecera móvil y en Ajustes › Información se ofrece la instalación cuando el navegador la permite.
- **Temas**: claro, oscuro y sepia aplicados a toda la interfaz (también al color de la barra del sistema y al área de lectura), guardados al instante y sin parpadeo al recargar.
- **Persistencia**: todo lo anterior sobrevive a recargas y cierres; no se pierde nada al navegar.

## 3. Qué queda pendiente (y dónde está preparado)


| Fase | Función | Estado en el código |
| --- | --- | --- |
| 2 | Importar archivos locales | **Hecho para EPUB y PDF**: importadores reales en `services/import/` (`epubImporter.ts`, `pdfImporter.ts`, `localImporter.ts`) y `components/feedback/AddBooksDialog.tsx`. TXT, MD, FB2 y cómics siguen listados como próximamente (`services/library/importFormats.ts`). |
| 3 | Edición de metadatos | `models/book.ts`, `libraryService.saveBook`. |
| 4 | Lector EPUB | **Hecho**: `reader/epub/` (motor EPUB.js, índice, búsqueda, temas) y `screens/reader/` (pantalla y paneles). |
| 5 | PDF y otros formatos | **Hecho el lector PDF**: `reader/pdf/` (motor PDF.js, índice, búsqueda, enlaces, ajustes de vista) y `screens/reader/Pdf*.tsx`; registro por formato en `reader/registry.ts`. TXT, MD, FB2, cómics y conversiones siguen pendientes. |
| 6 | Notas y marcadores | **Marcadores hechos** en el lector (se guardan como `Annotation` de tipo `bookmark`). Resaltados y notas de texto, en la Fase 6 (`models/annotation.ts`, `annotationsRepository`). |
| 7 | Google Drive | `cloud/googleDriveProvider.ts` (contrato y fase). |
| 8 | Box | `cloud/boxProvider.ts`. |
| 9 | OPDS | `opds/opdsClient.ts`, `opds/types.ts`. |
| 10 | OpenRouter | `services/translations/openRouterService.ts`, `services/security/secretVault.ts` (bóveda para la clave, nunca en el código), sección Ajustes › Traducción. |
| 11–12 | Traducción breve y completa | `models/translation.ts`, `translationsRepository`. |
| 13 | Sincronización y copias | `models/source.ts`, `sourcesRepository`, sección Sincronización. |
| 14 | PWA / Android | Base PWA ya incluida (manifest, service worker, instalación). |
| 15 | Pruebas y publicación | Pruebas unitarias + E2E ya presentes; flujo de publicación en `.github/workflows/pages.yml`. |

Cada botón pendiente abre una ficha (`PendingFeatureDialog`) con el nombre de la función, la fase en la que llegará y lo que permitirá. No hay botones decorativos ni resultados simulados.

---

## 4. Arquitectura

```
src/
├─ app/            App, límite de errores
├─ navigation/     AppShell (barra lateral, cabecera, navegación inferior), router y rutas
├─ screens/        Biblioteca, Ficha, Colecciones, Fuentes, Búsqueda, Ajustes (9 secciones), 404
│                  y reader/ (pantalla del lector y paneles: índice, búsqueda, marcadores, ajustes)
├─ components/     ui/ (botones, campos, diálogos, avisos, progreso…), feedback/ (diálogos, incluido el
│                  importador «Añadir libros»), layout/ (cabecera, selector de tema), book/ (portada, tarjeta…)
├─ library/        LibraryContext (estado), selectors.ts (lógica pura), demo/ (biblioteca de demostración)
├─ models/         Book, BookFile, Author, Collection, Tag, LibrarySource, ReadingProgress, Annotation, Translation, Preferences
├─ settings/       PreferencesContext, preferencias por defecto y normalización
├─ storage/        db.ts (IndexedDB v2), repositories.ts (incluye filesRepository), settingsStorage.ts
├─ services/       library/ (escritura y demostración), import/ (importador EPUB), reading/ (progreso y espejo local),
│                  security/, sources/, translations/
├─ reader/         Contrato de adaptadores (registry.ts), reader/epub/ (motor EPUB.js, índice, búsqueda, temas, errores)
│                  y reader/pdf/ (motor PDF.js, índice, búsqueda, enlaces, ajustes de vista, errores)
├─ translations/   Textos de la interfaz y fichas de funciones pendientes
├─ cloud/          Contratos Google Drive y Box
├─ opds/           Cliente OPDS (contrato)
├─ pwa/            Registro del service worker, instalación y actualización
├─ utils/          Texto, fechas, identificadores, entorno
└─ styles/         tokens.css, base.css, fonts.css, components.css, screens.css, reader.css
```

Regla de oro: **las pantallas no tocan IndexedDB**. Hablan con `LibraryContext` / `PreferencesContext`, que usan servicios, que usan repositorios tipados. Sustituir o añadir un backend (por ejemplo, una API en Python/FastAPI para sincronización o traducción) consiste en implementar los mismos contratos en `services/` sin cambiar una sola pantalla.

### Modelos de datos

- **Book** — título, subtítulo, sinopsis, idioma, formato, ISBN, editorial, fecha, autores, etiquetas, colecciones, portada (`coverRef`), archivo (`fileRef`), huella del archivo, origen, estado de lectura, favorito, `isDemo`.
- **BookFile** — el binario original importado (nombre, tipo MIME, tamaño y `blob`), en su propia tabla para no cargar los archivos al leer la biblioteca.
- **Author**, **Tag**, **Collection** — entidades propias con identificadores estables.
- **LibrarySource** — biblioteca local, Google Drive, Box, OPDS, Calibre (con tipo, estado y fase).
- **ReadingProgress** — porcentaje (0–100), capítulo, posición (`locator`: CFI en EPUB, `page:N` en PDF), página y total de páginas en PDF, última apertura, dispositivo. Se guarda con escritura diferida y espejo en `localStorage`.
- **Annotation** — tipo (marcador, resaltado, nota), posición, texto, color. Ya se usan los **marcadores** del lector; resaltados y notas de texto llegan en la Fase 6.
- **Translation** — idioma origen/destino, modelo, estado, contenido (Fases 10–12).
- **Preferences** — tema, animaciones, vista y orden de la biblioteca, progreso visible, tipografía de lectura e idioma de traducción.

### Almacenamiento (IndexedDB `folio`, versión 2)

Tablas: `books`, `files` (binarios EPUB y PDF), `authors`, `collections`, `tags`, `sources`, `progress` (clave `bookId`), `annotations`, `translations`, `settings`. La versión 2 añade `files` y la huella SHA-256 del archivo (`Book.checksum`) para detectar duplicados. Si el navegador bloquea IndexedDB, la app muestra un error recuperable en lugar de romperse. Los datos viven solo en este dispositivo: no hay cuentas, ni servidores, ni telemetría.

---

## 5. Cómo ejecutar

Requisitos: **Node 20 o superior** (probado con Node 24 y npm 11).

```bash
npm ci            # instalar dependencias
npm run dev       # desarrollo en http://localhost:5173/Oraculo/
npm run build     # comprobar tipos + compilar en dist/
npm run preview   # servir dist/ con Vite
npm run preview:public   # servidor propio en http://localhost:4173/Oraculo/ (útil para el service worker)
```

En desarrollo la ruta es `http://localhost:5173/Oraculo/` porque la base de compilación es `/Oraculo/`. Para trabajar en la raíz se puede lanzar `VITE_BASE=/ npm run dev`.

### Pruebas

```bash
npm run typecheck   # TypeScript estricto, sin errores
npm test            # 84 pruebas unitarias (Vitest + jsdom + fake-indexeddb)
npm run test:e2e    # humo de Fases 1–5 (tests/e2e/smoke.py, 33 comprobaciones)
FOLIO_CHROMIUM=/usr/bin/chromium python3 tests/e2e/reader.py     # lector EPUB (113 comprobaciones)
FOLIO_CHROMIUM=/usr/bin/chromium python3 tests/e2e/pdf_reader.py # lector PDF (133 comprobaciones)
```

Las pruebas E2E se ejecutan contra la compilación de producción servida en `http://localhost:4173/Oraculo/` (arrancan ellas mismas `scripts/preview-server.mjs` si hace falta). Necesitan `playwright` de Python y un Chromium; en este entorno es `/usr/bin/chromium` y se puede cambiar con la variable `FOLIO_CHROMIUM`.

- **Unitarias** (84): selectores de la biblioteca (filtros, orden, búsqueda, estadísticas), integridad de la biblioteca de demostración (referencias, ids únicos, fechas), preferencias (normalización y límites de los ajustes de lectura), almacenamiento IndexedDB (altas, bajas, reinicio), servicio de biblioteca (cargar/retirar demostración, favoritos, borrar libro, borrar todo, progreso PDF con página y total, borrado de marcadores con el libro), y lógica pura del lector PDF (escala y zoom, porcentaje, rotación, posiciones `page:N`, índice interno, extracción de coincidencias de búsqueda). Los motores se verifican de extremo a extremo con EPUB y PDF reales, porque su comportamiento depende del motor y del navegador.
- **E2E de humo** (`tests/e2e/smoke.py`, 33 comprobaciones): recorre Biblioteca, Ficha, Colecciones, Fuentes, Búsqueda, Ajustes (9 secciones) y 404; carga la demostración; recarga y comprueba la persistencia; alterna los tres temas; abre los diálogos de funciones pendientes; verifica que no hay errores de consola; y genera las capturas 01–15 y 20–25.
- **E2E del lector PDF** (`tests/e2e/pdf_reader.py`, 133 comprobaciones, 0 errores de consola): usa los PDF de `tests/fixtures/` (generados con `python3 tests/fixtures/make_pdfs.py`: un manual de 6 páginas con índice anidado, enlaces interno y externo y texto buscable; uno escaneado solo con imágenes; uno protegido con contraseña; y uno dañado); comprueba la importación y sus errores, la ficha con portada y páginas, la apertura en el lector, navegación por botones, campo de página, deslizador, teclado, toques laterales y rueda; zoom por botones, ajustes y rotación; página individual y continuo; enlaces internos; índice interno y miniaturas; búsqueda con resaltado y salto entre coincidencias; marcadores (crear, ir, renombrar, eliminar); progreso persistente tras recargar y su reflejo en ficha y biblioteca; aviso honesto en el PDF escaneado; diálogo de borrado; que el EPUB sigue abriéndose con su lector; la ventana móvil 390×844; y genera las capturas 40–51.
- **E2E del lector EPUB** (`tests/e2e/reader.py`, 113 comprobaciones, 0 errores de consola): importa los EPUB reales de `tests/fixtures/` (generados con `python3 tests/fixtures/make_epubs.py`: un EPUB 3 con cuatro capítulos y subcapítulo, uno con NCX, uno sin índice, uno sin contenido y uno dañado); comprueba importación, duplicados y errores; abre el libro desde la ficha y desde la biblioteca; lee el texto real renderizado; pasa de página con botones y teclado; navega por el índice; busca y salta a coincidencias; crea, abre y borra marcadores; cambia tipografía, tamaño, interlineado, márgenes, justificado, tema, paginado/vertical; recarga y verifica que se recuperan ajustes, progreso y posición; prueba la ventana móvil 390×844 (hoja inferior, barras ocultables, zonas de toque) y los estados de error; genera las capturas 30–41 y 50–54.

---

## 6. Publicación en GitHub Pages (`Alefthau/Oraculo`)

La app está preparada para publicarse en **https://alefthau.github.io/Oraculo/**:

- `vite.config.ts` usa `base: '/Oraculo/'` (configurable con `VITE_BASE`), y el manifest PWA apunta a `start_url` y `scope` `/Oraculo/`.
- El enrutado es por hash (`HashRouter`), de modo que todas las pantallas funcionan bajo el subpath sin configuración del servidor.
- `.github/workflows/pages.yml` se ejecuta al subir cambios a `main` (o a mano con «Run workflow»):
  1. `actions/checkout@v4`, `actions/setup-node@v4` (Node 22, caché de npm), `npm ci`.
  2. `npm run typecheck` y `npm test`.
  3. `npm run build`.
  4. `actions/configure-pages@v5` con `enablement: true`, `actions/upload-pages-artifact@v3` con `path: dist`.
  5. `actions/deploy-pages@v4` en el entorno `github-pages`.
- Permisos del flujo: `contents: read`, `pages: write`, `id-token: write`; concurrencia `pages` sin cancelar despliegues en curso.

Pasos únicos en GitHub: subir el proyecto a `main` del repositorio público `Alefthau/Oraculo` y, en *Settings › Pages › Build and deployment*, elegir **GitHub Actions** como origen (el propio flujo intenta habilitar Pages con `enablement: true`; si el token no lo permite, se selecciona a mano).

**Carpeta de compilación**: `dist/` (se genera con `npm run build`; no se versiona).

### Vista previa local y pública

`scripts/preview-server.mjs` (Node sin dependencias) sirve `dist/` **bajo `/Oraculo/`**, redirige `/` a `/Oraculo/`, aplica los tipos MIME correctos, evita la caché de `sw.js`, `manifest.webmanifest` y el HTML, y responde 404 a recursos inexistentes. Escucha en `0.0.0.0:4173` para que el puerto pueda reenviarse al exterior:

```bash
npm run build && npm run preview:public
# local:  http://localhost:4173/Oraculo/
```

---

## 7. Capacidades reales del entorno de desarrollo

- **Node 24.22.1 / npm 11.19.1**, **Python 3.12**, **Chromium** (vía Playwright 1.66) y **PIL**. Se compiló y probó todo aquí mismo; no se usó ninguna plataforma externa de generación de apps.
- El **service worker y la instalación PWA** requieren HTTPS o `localhost`: ambos disponibles (localhost y el reenvío HTTPS del puerto 4173). En la vista previa pública el service worker se registra correctamente.
- El proyecto se publica en **GitHub Pages** (`Alefthau/Oraculo`) con el flujo `.github/workflows/pages.yml` en cada subida a `main`.
- La **vista previa pública temporal** se sirve mediante el reenvío HTTPS del puerto 4173 del entorno; es directa (no requiere reclamación) y deja de existir cuando el entorno se apaga. La publicación permanente es GitHub Pages.
- Limitaciones reales de esta fase: se pueden importar y leer **EPUB y PDF** (TXT, MD, FB2, cómics y otros formatos del selector siguen como «Próximamente»); los **PDF con contraseña** se detectan al importar y se explican, pero no se abren (hay que quitarla o guardarlos sin contraseña); los **PDF escaneados** se ven y se navegan, pero no tienen texto seleccionable y la búsqueda lo avisa sin hacer OCR; no hay traducción ni sincronización; los resaltados y notas de texto están pendientes (Fase 6), ambos lectores ya guardan marcadores; los libros de demostración no tienen archivo y abren la ficha, no el lector. La instalación PWA depende de que el navegador ofrezca el diálogo (Chromium lo permite; en iOS se usa «Añadir a pantalla de inicio» desde el menú Compartir).

---

## 8. Hoja de ruta (15 fases)

| # | Fase | Resultado |
| --- | --- | --- |
| 1 | Contexto maestro + diseño | **Hecho**: estructura, navegación, sistema visual, modelos, almacenamiento, PWA, pantallas iniciales. |
| 2 | Biblioteca local | **Hecho para EPUB**: importación real con detección de duplicados y errores claros; catalogar, buscar y abrir archivos. Otros formatos, en la Fase 5. |
| 3 | Ficha y metadatos | Edición de detalles, etiquetas y colecciones. |
| 4 | Lector EPUB | **Hecho**: lector EPUB.js real con capítulos, paginación y vertical, temas, tipografías, índice, búsqueda, marcadores, progreso persistente y ajustes. |
| 5 | PDF y formatos | **Hecho el PDF**: lector PDF.js con zoom, rotación, continuo/página, miniaturas, índice, enlaces, búsqueda, marcadores y progreso. TXT, CBZ/CBR y conversiones, pendientes. |
| 6 | Notas y marcadores | Selección, resaltado y anotaciones. |
| 7 | Google Drive | OAuth, carpeta, listado y descarga. |
| 8 | Box | OAuth, carpeta y sincronización. |
| 9 | OPDS | Catálogo remoto, búsqueda y descarga. |
| 10 | OpenRouter | Clave segura, modelo y prueba de conexión. |
| 11 | Traducción breve | Selección o párrafo, glosario, vista bilingüe. |
| 12 | Traducción completa | Cola reanudable y EPUB traducido. |
| 13 | Sincronización | Progreso, notas y copias de seguridad. |
| 14 | PWA / Android | Instalación, uso sin conexión, adaptación móvil. |
| 15 | Pruebas y publicación | QA, seguridad, rendimiento y publicación. |

La especificación completa está en `docs/Plan_Maestro.txt` y `docs/Prompt_1.txt`.

---

## 9. Privacidad

Pliego no tiene servidor propio ni recoge datos. La biblioteca, el progreso y los ajustes se guardan en IndexedDB en este dispositivo. Las claves de servicios externos (OpenRouter, Drive, Box) se guardarán en la bóveda local (`services/security/secretVault.ts`) y nunca se incluirán en el código ni en el repositorio.

---

## 10. Capturas

En `capturas/` (generadas por las pruebas E2E sobre la compilación de producción; `smoke.py` 33 comprobaciones y `reader.py` 113, 0 errores de consola):

- **Escritorio 1440×900** — `01-biblioteca-vacia`, `02-biblioteca-con-libros`, `03-ficha-libro`, `04-colecciones`, `05-fuentes`, `06-busqueda`, `07-pagina-no-encontrada`, `08-ajustes-apariencia-claro`, `09-ajustes-apariencia-oscuro`, `10-ajustes-apariencia-sepia`, `11-ajustes-lectura`, `12-ajustes-traduccion-openrouter`, `13-ajustes-almacenamiento`, `14-dialogo-funcion-pendiente`, `15-ajustes-informacion`.
- **Móvil 390×844** — `20-movil-biblioteca-vacia`, `21-movil-biblioteca`, `22-movil-ficha`, `23-movil-fuentes`, `24-movil-ajustes-claro`, `25-movil-ajustes-oscuro`.
- **Lector EPUB, escritorio 1440×900** — `30-importar-epub`, `31-importar-duplicados-errores`, `32-lector-escritorio`, `33-lector-indice`, `34-lector-ajustes-sepia`, `35-lector-ajustes-oscuro`, `36-lector-vertical`, `37-lector-marcadores`, `38-lector-busqueda`, `39-lector-busqueda-resaltada`, `40-lector-error-libro`, `41-lector-error-archivo`.
- **Lector EPUB, móvil 390×844** — `50-movil-importar`, `51-movil-lector`, `52-movil-lector-indice`, `53-movil-lector-ajustes`, `54-movil-lector-sin-barras`.
