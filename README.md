# Folio

**Biblioteca digital personal, lector y traducción de libros.** Una PWA instalable, en español, con identidad visual propia: portadas protagonistas, tipografía editorial (Literata + Inter), tres temas de lectura y una interfaz tranquila pensada para leer.

> Estado: **Fase 1 de 15** — proyecto base, arquitectura, sistema de diseño, almacenamiento local y pantallas iniciales. Todo lo que aún no está implementado aparece marcado como **pendiente** y explica en qué fase llegará; ningún botón simula una función.

---

## 1. Decisión tecnológica

| Pieza | Elección | Motivo |
| --- | --- | --- |
| Interfaz | **React 19 + TypeScript 5.9 (estricto)** | Componentes reutilizables, tipado fuerte de modelos y servicios, ecosistema maduro. |
| Empaquetado | **Vite 8** | Arranque y compilación casi instantáneos, rutas con alias `@/`, salida estática lista para cualquier CDN. |
| Enrutado | **React Router 7 con `HashRouter`** | Las rutas viven tras `#`, así que la app funciona en GitHub Pages bajo el subpath `/Oraculo/` sin reescrituras de servidor ni `404.html`. |
| PWA | **vite-plugin-pwa (Workbox)** | Service worker con precaché de la aplicación, `manifest.webmanifest`, iconos, instalación y aviso de actualización. |
| Datos | **IndexedDB**, sin librerías | La biblioteca, el progreso, las colecciones y los ajustes se guardan en el dispositivo. Cero dependencias extra. |
| Iconos | **lucide-react** | Trazo fino y coherente con la interfaz. |
| Pruebas | **Vitest + Testing Library + fake-indexeddb**, y un **smoke E2E con Playwright (Python)** | Lógica y almacenamiento probados sin navegador; recorrido real de la app compilada en Chromium. |
| Estilos | **CSS propio con variables de diseño** (`src/styles`) | Sin framework de UI: control total del detalle, temas claro/oscuro/sepia y movimiento reducido. |

Dependencias de ejecución: `react`, `react-dom`, `react-router-dom`, `lucide-react`. Nada más.

### Identidad visual

- **Paleta**: papel cálido (`#F4EFE6`), tinta verde profunda (`#1E5B54`), latón (`#D9B373`) y un sepia de pergamino. El tema oscuro usa verde noche (`#111413`) y el sepia papel envejecido (`#EFE2CB`).
- **Tipografía**: *Literata* para títulos y texto de lectura; *Inter* para la interfaz. Ambas se sirven desde el propio dominio (`public/fonts`).
- **Marca**: un libro abierto con un punto de luz (latón) sobre un pliegue; iconos PWA generados con `scripts/generate-icons.py`.
- **Movimiento**: transiciones suaves (140–420 ms) que respetan `prefers-reduced-motion` y el interruptor «Reducir animaciones» de Ajustes.

---

## 2. Qué se puede hacer ya (Fase 1)

- **Biblioteca** (`#/`):
  - Estado vacío cuidado («Tu biblioteca te espera») con tres caminos: añadir libros (pendiente, Fase 2), cargar la demostración o explorar fuentes.
  - Con libros: estantería «Continuar leyendo», «Añadidos recientemente», «Favoritos» y «Todos los libros» con filtros (Todos, Leyendo, Sin leer, Terminados, Favoritos), orden (recientes, título, autor, progreso), vista de cuadrícula o lista y búsqueda.
  - **Biblioteca de demostración** claramente identificada: 12 obras reales de dominio público (Cervantes, Clarín, Galdós, Bécquer, Zorrilla, Unamuno, Valera, Pardo Bazán…), 12 autores, 11 etiquetas, 3 colecciones y progreso de ejemplo. Cada libro lleva la marca «Demostración» y un aviso superior permite retirarla con un clic sin tocar el resto.
- **Ficha del libro** (`#/book/:id`): portada generada o real, título, autoría, formato, sinopsis, detalles (editorial, año, idioma, ISBN, añadido), etiquetas, colecciones, estado de lectura editable, favorito, progreso con anillo y accesos a Leer (Fase 4), Descargar (Fase 7), Traducir (Fase 10) y Editar metadatos (Fase 3), señalados como pendientes.
- **Colecciones** (`#/collections` y `#/collections/:id`): crear, renombrar, borrar y ver los libros de cada colección; quitar libros de una colección. Los libros se añaden desde la ficha.
- **Búsqueda** (`#/search`): título, autoría, editorial, ISBN, etiquetas y colecciones, sin distinguir mayúsculas ni tildes, con resultados ordenados por relevancia.
- **Fuentes** (`#/sources`): biblioteca de este dispositivo (activa) y próximos conectores (Google Drive, Box, catálogos OPDS y Calibre), cada uno con su fase.
- **Ajustes** (`#/settings/:section`) con nueve secciones:
  1. **Apariencia** — tema claro / oscuro / sepia, animaciones reducidas.
  2. **Lectura** — tipografía (Literata o Inter), tamaño, interlineado, márgenes, justificar y vista previa en vivo.
  3. **Biblioteca** — vista, orden y visibilidad del progreso.
  4. **Fuentes** — estado de los conectores.
  5. **Sincronización** — pendiente (Fase 13).
  6. **Traducción** — idioma de destino y apartado **OpenRouter** preparado: clave API (sin configurar), modelo, estado de la conexión, punto de acceso previsto y acciones deshabilitadas hasta la Fase 10.
  7. **Seguridad** — qué se guarda en el dispositivo y qué no.
  8. **Almacenamiento** — uso real de la base local (libros, autores, colecciones, progreso…), borrar solo la demostración o borrar todo.
  9. **Información** — versión, fecha de compilación, instalación de la PWA y créditos.
- **PWA instalable**: manifest, iconos 192/512/maskable/apple-touch, service worker con precaché, aviso «Folio ya está listo para funcionar sin conexión» y botón «Actualizar» cuando hay versión nueva. En la cabecera móvil y en Ajustes › Información se ofrece la instalación cuando el navegador la permite.
- **Temas**: claro, oscuro y sepia aplicados a toda la interfaz (también al color de la barra del sistema), guardados al instante y sin parpadeo al recargar.
- **Persistencia**: todo lo anterior sobrevive a recargas y cierres; no se pierde nada al navegar.

---

## 3. Qué queda pendiente (y dónde está preparado)

| Fase | Función | Estado en el código |
| --- | --- | --- |
| 2 | Importar archivos locales (EPUB, PDF, TXT, MD, FB2) | `services/library/importFormats.ts` (formatos y reglas), diálogo de importación pendiente. |
| 3 | Edición de metadatos | `models/book.ts`, `libraryService.saveBook`. |
| 4 | Lector EPUB | `reader/types.ts`, `reader/registry.ts` (contrato del lector). |
| 5 | PDF y otros formatos | mismo contrato `ReaderAdapter`. |
| 6 | Notas y marcadores | `models/annotation.ts`, `annotationsRepository`. |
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
├─ components/     ui/ (botones, campos, diálogos, avisos, progreso…), feedback/ (diálogos),
│                  layout/ (cabecera de página, selector de tema), book/ (portada, tarjeta, estante vacío)
├─ library/        LibraryContext (estado), selectors.ts (lógica pura), demo/ (biblioteca de demostración)
├─ models/         Book, Author, Collection, Tag, LibrarySource, ReadingProgress, Annotation, Translation, Preferences
├─ settings/       PreferencesContext, preferencias por defecto y normalización
├─ storage/        db.ts (IndexedDB), repositories.ts, settingsStorage.ts
├─ services/       library/ (escritura y demostración), security/, sources/, translations/
├─ reader/         Contrato de adaptadores de lectura (Fase 4+)
├─ translations/   Textos de la interfaz y fichas de funciones pendientes
├─ cloud/          Contratos Google Drive y Box
├─ opds/           Cliente OPDS (contrato)
├─ pwa/            Registro del service worker, instalación y actualización
├─ utils/          Texto, fechas, identificadores, entorno
└─ styles/         tokens.css, base.css, fonts.css, components.css, screens.css
```

Regla de oro: **las pantallas no tocan IndexedDB**. Hablan con `LibraryContext` / `PreferencesContext`, que usan servicios, que usan repositorios tipados. Sustituir o añadir un backend (por ejemplo, una API en Python/FastAPI para sincronización o traducción) consiste en implementar los mismos contratos en `services/` sin cambiar una sola pantalla.

### Modelos de datos

- **Book** — título, subtítulo, sinopsis, idioma, formato, ISBN, editorial, fecha, autores, etiquetas, colecciones, portada (`coverRef`), archivo (`fileRef`), origen, estado de lectura, favorito, `isDemo`.
- **Author**, **Tag**, **Collection** — entidades propias con identificadores estables.
- **LibrarySource** — biblioteca local, Google Drive, Box, OPDS, Calibre (con tipo, estado y fase).
- **ReadingProgress** — porcentaje (0–100), capítulo, posición (`locator`), última apertura, dispositivo.
- **Annotation** — tipo (marcador, resaltado, nota), posición, texto, color (Fase 6).
- **Translation** — idioma origen/destino, modelo, estado, contenido (Fases 10–12).
- **Preferences** — tema, animaciones, vista y orden de la biblioteca, progreso visible, tipografía de lectura e idioma de traducción.

### Almacenamiento (IndexedDB `folio`, versión 1)

Tablas: `books`, `authors`, `collections`, `tags`, `sources`, `progress` (clave `bookId`), `annotations`, `translations`, `settings`. Si el navegador bloquea IndexedDB, la app muestra un error recuperable en lugar de romperse. Los datos viven solo en este dispositivo: no hay cuentas, ni servidores, ni telemetría.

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
npm test            # 47 pruebas unitarias (Vitest + jsdom + fake-indexeddb)
npm run test:e2e    # recorrido real en Chromium con Playwright (Python)
```

- **Unitarias**: selectores de la biblioteca (filtros, orden, búsqueda, estadísticas), integridad de la biblioteca de demostración (referencias, ids únicos, fechas), normalización de preferencias, almacenamiento IndexedDB (altas, bajas, reinicio), servicio de biblioteca (cargar/retirar demostración, favoritos, borrar libro, borrar todo).
- **E2E** (`tests/e2e/smoke.py`): recorre Biblioteca, Ficha, Colecciones, Fuentes, Búsqueda, Ajustes (9 secciones) y 404; carga la demostración; recarga y comprueba la persistencia; alterna los tres temas; abre los diálogos de funciones pendientes; verifica que no hay errores de consola; y genera las capturas de `capturas/`. Necesita `playwright` de Python y un Chromium (en este entorno, `/usr/bin/chromium`; se puede cambiar con la variable `FOLIO_CHROMIUM`).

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
- **No se ha publicado nada en GitHub** ni se ha hecho push: el flujo de trabajo está listo en el repositorio para cuando el dueño suba el código a `Alefthau/Oraculo`.
- La **vista previa pública temporal** se sirve mediante el reenvío HTTPS del puerto 4173 del entorno; es directa (no requiere reclamación) y deja de existir cuando el entorno se apaga. La publicación permanente es GitHub Pages.
- Limitaciones conocidas de esta fase: sin importación de archivos ni lector (Fases 2–5); la biblioteca se llena con la demostración; la instalación PWA depende de que el navegador ofrezca el diálogo (Chromium lo permite; en iOS se usa «Añadir a pantalla de inicio» desde el menú Compartir).

---

## 8. Hoja de ruta (15 fases)

| # | Fase | Resultado |
| --- | --- | --- |
| 1 | Contexto maestro + diseño | **Hecho**: estructura, navegación, sistema visual, modelos, almacenamiento, PWA, pantallas iniciales. |
| 2 | Biblioteca local | Importar, catalogar, buscar y abrir archivos. |
| 3 | Ficha y metadatos | Edición de detalles, etiquetas y colecciones. |
| 4 | Lector EPUB | Capítulos, paginación, temas y progreso. |
| 5 | PDF y formatos | PDF, TXT, CBZ/CBR y conversiones. |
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

Folio no tiene servidor propio ni recoge datos. La biblioteca, el progreso y los ajustes se guardan en IndexedDB en este dispositivo. Las claves de servicios externos (OpenRouter, Drive, Box) se guardarán en la bóveda local (`services/security/secretVault.ts`) y nunca se incluirán en el código ni en el repositorio.

---

## 10. Capturas

En `capturas/` (generadas por `npm run test:e2e` sobre la compilación de producción; 33 comprobaciones, 0 errores de consola):

- **Escritorio 1440×900** — `01-biblioteca-vacia`, `02-biblioteca-con-libros`, `03-ficha-libro`, `04-colecciones`, `05-fuentes`, `06-busqueda`, `07-pagina-no-encontrada`, `08-ajustes-apariencia-claro`, `09-ajustes-apariencia-oscuro`, `10-ajustes-apariencia-sepia`, `11-ajustes-lectura`, `12-ajustes-traduccion-openrouter`, `13-ajustes-almacenamiento`, `14-dialogo-funcion-pendiente`, `15-ajustes-informacion`.
- **Móvil 390×844** — `20-movil-biblioteca-vacia`, `21-movil-biblioteca`, `22-movil-ficha`, `23-movil-fuentes`, `24-movil-ajustes-claro`, `25-movil-ajustes-oscuro`.
