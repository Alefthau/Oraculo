# Pliego

**Biblioteca digital personal, lector y traducción de libros.** Una PWA instalable, en español, con identidad visual propia: portadas protagonistas, tipografía editorial (Literata + Inter), tres temas de lectura y una interfaz tranquila pensada para leer.

> Estado: **Fase 10 de 15** — sobre la base de la Fase 1 (arquitectura, diseño, almacenamiento, PWA) ya funcionan la **importación real de EPUB y PDF**, los **lectores EPUB (EPUB.js) y PDF (PDF.js)** con índice, búsqueda, marcadores, ajustes, temas, progreso persistente y miniaturas, las **anotaciones** (resaltados, subrayados y notas de texto en ambos lectores, panel «Notas y anotaciones» y exportación a Markdown desde la ficha) y la **conexión con OpenRouter**: clave API cifrada en el dispositivo con Web Crypto (AES-GCM + PBKDF2), modelo elegible por ID o desde el catálogo real de OpenRouter, parámetros de traducción guardados y **prueba de conexión real** con errores explicados uno a uno. La **traducción de texto y de libros** todavía no está implementada (Fases 11 y 12) y aparece marcada como **pendiente** con la fase en la que llegará; ningún botón simula una función.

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
| Pruebas | **Vitest + Testing Library + fake-indexeddb**, y **E2E con Playwright (Python)** (`smoke.py`, `reader.py`, `pdf_reader.py`, `annotations.py` y `openrouter.py`) | Lógica y almacenamiento probados sin navegador; recorrido real de la app compilada en Chromium, con EPUB y PDF reales y OpenRouter interceptado en la red. |
| Estilos | **CSS propio con variables de diseño** (`src/styles`) | Sin framework de UI: control total del detalle, temas claro/oscuro/sepia y movimiento reducido. |

Dependencias de ejecución: `react`, `react-dom`, `react-router-dom`, `lucide-react`, `epubjs` y `pdfjs-dist`. Nada más. El *worker*, los mapas de caracteres, las fuentes estándar y los módulos WASM de PDF.js se copian de `node_modules` a `public/pdfjs/` con `scripts/copy-pdfjs-assets.mjs` (se ejecuta solo con `predev` y `prebuild`) y el service worker los precachea para leer sin conexión.

### Identidad visual

- **Paleta**: papel cálido (`#F4EFE6`), tinta verde profunda (`#1E5B54`), latón (`#D9B373`) y un sepia de pergamino. El tema oscuro usa verde noche (`#111413`) y el sepia papel envejecido (`#EFE2CB`).
- **Tipografía**: *Literata* para títulos y texto de lectura; *Inter* para la interfaz; *Atkinson Hyperlegible* (OFL) y una monoespaciada del sistema como opciones adicionales del lector. Las fuentes se sirven desde el propio dominio (`public/fonts`).
- **Marca**: un libro abierto con un punto de luz (latón) sobre un pliegue; iconos PWA generados con `scripts/generate-icons.py`.
- **Movimiento**: transiciones suaves (140–420 ms) que respetan `prefers-reduced-motion` y el interruptor «Reducir animaciones» de Ajustes.

---

## 2. Qué se puede hacer ya (Fases 1–6 y 10)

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

### Anotaciones: resaltados, subrayados y notas (Fase 6)

- **En el lector EPUB**: al seleccionar texto aparece un **menú flotante** junto a la selección con cuatro colores para **resaltar** (amarillo, verde, azul, rosa), **subrayar**, **añadir una nota** de texto libre y **copiar** el texto. Los resaltados y subrayados se dibujan por encima del texto con SVG (sin modificar el EPUB) y las notas marcan la cita con un contorno punteado del color elegido. Cada anotación guarda su **CFI**, la **cita**, el **tipo**, el **color**, el **capítulo**, el **porcentaje** de lectura y las fechas; se guardan en IndexedDB y se repintan al reabrir o recargar.
- **En el lector PDF**: la capa de texto de PDF.js permite seleccionar con el ratón o el dedo y obtener el **texto citado**, la **página** y los **rectángulos** en coordenadas del PDF (con la matriz de la vista), que es lo que se guarda para repintar el resaltado o subrayado al volver a abrir, aunque cambie el zoom o la rotación. Además se pueden crear **notas de página** desde el panel aunque no haya selección; se muestran como un distintivo numerado en la esquina de la página.
- **Tocar una anotación** existente (marca en el texto del EPUB o del PDF) abre su editor: cambiar la **nota** y el **color**, **copiar** la cita y **eliminarla**. En el PDF, las marcas son botones reales con etiqueta accesible; en el EPUB, el clic lo capta el motor de marcas de EPUB.js.
- **Panel «Notas y anotaciones»** en la barra superior de ambos lectores: lista agrupada por **capítulo** (EPUB) o por **página** (PDF), con búsqueda interna, **filtros por tipo** (Todas, Resaltados, Subrayados, Notas, con contadores) y **por color**, y acciones por anotación: **Ir** (cierra el panel y salta a la posición), **editar** la nota y el color en línea, **copiar** y **eliminar**. Los **marcadores** de lectura siguen en su propio panel, se guardan como `Annotation` de tipo `bookmark` y no aparecen duplicados entre las anotaciones ni se exportan con ellas.
- **Ficha del libro**: sección «Notas y anotaciones» con el contador, la lista de anotaciones (tipo, color, cita, nota, dónde está y fecha relativa) y un enlace **Abrir en el lector** que salta a la posición de la anotación (`#/read/<id>?ann=<id>`). El botón **Exportar a Markdown** descarga un `.md` (`notas-<título>.md`) con el título del libro, la fecha de exportación, las anotaciones agrupadas por capítulo o página y, en cada una, su tipo, color, cita, nota y localización con fecha. La línea de marcadores se muestra aparte. Al **eliminar un libro** se borran también sus anotaciones.
- **Móvil y accesibilidad**: en pantallas de hasta 640 px el menú de selección se ancla a la parte inferior (para usarlo con una sola mano) y el editor es una hoja inferior; todos los botones del menú miden al menos 44 × 44 px. Con teclado, el foco entra en el menú al abrirse, `Tab` recorre las acciones, `Intro` las activa y `Esc` cierra el menú o el editor sin ocultar las barras del lector. Los colores de resaltado y subrayado se adaptan a los temas claro, sepia y oscuro.
- **Limitaciones reales**: si una selección de PDF cruza de una página a otra se guarda solo la parte de la página donde empieza; los **PDF escaneados** no tienen capa de texto y, por tanto, no admiten resaltados ni subrayados (sí notas de página desde el panel); en el EPUB las notas nacen siempre de una selección; el enlace `?ann=` lleva al lector a la posición de la anotación, pero no abre su editor; el Markdown exporta las anotaciones de texto (resaltados, subrayados y notas), no los marcadores.

### OpenRouter: clave cifrada, modelo y prueba de conexión (Fase 10)

- **Clave API de OpenRouter** en **Ajustes › Traducción** (también enlazada desde Ajustes › Seguridad): campo de tipo `password` con botón para **mostrar u ocultar** mientras se escribe y botón **Guardar clave**. Tras guardarla, la clave completa **no se vuelve a mostrar nunca**: solo el estado «Clave guardada» con los botones **Reemplazar**, **Bloquear** y **Eliminar clave** (con confirmación). El formulario de reemplazo siempre abre vacío.
- **Bóveda real con Web Crypto** (`src/services/security/secretVault.ts`): la clave se cifra con **AES-GCM de 256 bits** y la clave de cifrado se deriva de una **contraseña de desbloqueo** con **PBKDF2-SHA256 (310.000 iteraciones)** y una sal aleatoria de 16 bytes; cada cifrado usa un IV nuevo de 12 bytes. La clave derivada es **no exportable** y solo vive en memoria mientras la sesión está desbloqueada; la contraseña **no se guarda en ningún sitio**. Al recargar, la bóveda queda **bloqueada** y pide la contraseña; una contraseña incorrecta se rechaza sin abrir nada y sin borrar la clave. El secreto cifrado (IV + texto cifrado, nunca la clave) se guarda en la tabla `secrets` de IndexedDB; un verificador cifrado en el registro `__vault__` permite distinguir «contraseña incorrecta» de «datos dañados». Al eliminar el último secreto se borra también el verificador y la contraseña deja de existir.
- **«No recordar en este dispositivo»**: si se desactiva el interruptor, la clave **solo vive en memoria** hasta recargar o cerrar; no se escribe nada en IndexedDB y al recargar el estado vuelve a «No configurada». Se avisa de ello en la propia interfaz.
- **Modelo elegible**: se puede escribir el **ID exacto** (p. ej. `meta-llama/llama-3.1-8b-instruct:free`) y pulsar **Usar este ID**, o **cargar el catálogo real** con `GET https://openrouter.ai/api/v1/models` (cabecera `Authorization: Bearer`). El catálogo se puede **buscar** por nombre o ID y **filtrar por «Solo gratuitos»** (contador incluido); cada modelo muestra contexto y precio orientativo por millón de tokens, y el modelo elegido se puede **quitar**. Cuando el catálogo trae el **router gratuito** `openrouter/free`, se muestra destacado con el aviso de que reparte cada petición entre los modelos gratuitos disponibles en ese momento: es la opción más estable si no quieres depender de un modelo concreto que pueda desaparecer. El modelo no queda fijado para siempre: se cambia cuando se quiera y, si desaparece del catálogo, la interfaz lo avisa.
- **Prueba de conexión real** (sin simular nada): con clave desbloqueada **y** modelo elegido se habilita **Probar conexión**, que envía una petición mínima a `POST https://openrouter.ai/api/v1/chat/completions` con la frase fija «Responde únicamente con la palabra: pong», `max_tokens: 64` y `temperature: 0`. Si aún no hay modelo, el botón queda deshabilitado y se indica que la comprobación de la clave se hace con **Cargar modelos**. La respuesta correcta muestra el modelo que respondió de verdad (importante con el router), los tokens usados y el tiempo; los errores se explican uno a uno: **clave inválida (401)**, **saldo insuficiente (402)**, **límite alcanzado (429**, con los segundos de `Retry-After` que informe OpenRouter**)**, **modelo no disponible (400/404)**, **petición rechazada (400)**, **error del servidor (5xx)**, **fallo de red**, **tiempo de espera agotado**, **respuesta vacía** y **respuesta no válida**, cada uno con su código, su estado HTTP y el mensaje de OpenRouter cuando lo hay.
- **Aviso de privacidad** visible en el bloque de OpenRouter y en Seguridad: al traducir o al usar la prueba de conexión, Pliego envía a **OpenRouter y al proveedor del modelo elegido** el texto o los fragmentos que pidas, junto con la clave como token `Authorization: Bearer` hacia `openrouter.ai`. La prueba de conexión **solo envía una frase fija**, nunca texto de tus libros, y Pliego **no enviará un libro entero sin pedirte confirmación** antes (consentimiento que llegará con la traducción, Fases 11–12). No hay ningún servidor de Pliego de por medio.
- **Parámetros de traducción guardados** (se usan cuando lleguen las Fases 11 y 12, pero ya se guardan en tus preferencias): **idioma de destino**, **estilo** (fiel, natural y fluida, literario o sencillo para aprender), **tamaño de bloque** (800, 1.500, 2.500 o 4.000 caracteres, o el valor que se necesite entre 400 y 6.000), **contexto anterior** y **contexto siguiente** como contexto, **glosario** (se guarda al salir del campo, hasta 4.000 caracteres), **preservar etiquetas y marcas** del original y **reintentos** (0 a 5).
- **CSP en producción**: `index.html` incluye una `Content-Security-Policy` (`default-src 'self'`, scripts solo propios, `connect-src` limitado a `'self'`, `blob:`, `data:` y `https://openrouter.ai`, `object-src 'none'`, `form-action 'none'`…). El script en línea que aplicaba el tema antes de pintar se movió a `public/theme-init.js` para no necesitar `'unsafe-inline'` en scripts; el plugin de desarrollo de Vite retira la CSP solo en `npm run dev` (donde Vite inyecta scripts en línea) y la compilación de producción la lleva puesta. Las pruebas E2E se ejecutan con la CSP activa.
- **Seguridad**: la clave solo viaja como cabecera `Authorization: Bearer` hacia `openrouter.ai` (nunca en la URL ni en el cuerpo, nunca se registra en consola, no hay claves en el código ni en variables de build). `openRouterService.ts` es el único cliente: listar modelos, probar conexión y un `chat()` reutilizable con errores tipados (`OpenRouterError` con código, estado HTTP, mensaje del proveedor y `Retry-After`). `translateText()` existe como contrato y lanza `TranslationNotAvailableError` (Fase 11): no hay ninguna traducción simulada.
- **Limitaciones reales de esta fase**: la traducción de texto y de libros todavía no existe (Fases 11 y 12); la prueba de conexión gasta una petición mínima al modelo elegido (y puede consumir cuota o saldo, especialmente si el modelo no es gratuito); la contraseña de la bóveda no se puede recuperar (si se olvida, hay que eliminar la clave y volver a introducirla); la bóveda depende de **Web Crypto** (`crypto.subtle`), disponible en `localhost` y HTTPS —sin él la interfaz lo dice y no guarda nada—; el catálogo de OpenRouter cambia a menudo y los precios mostrados son los que devuelve su API en ese momento; la protección de la clave es local (si alguien con acceso al dispositivo conoce la contraseña, puede desbloquearla).

### Biblioteca, ficha, colecciones, búsqueda, fuentes y ajustes (Fase 1)

- **Biblioteca** (`#/`): estado vacío cuidado («Tu biblioteca te espera») con los tres caminos (añadir libros, cargar la demostración, explorar fuentes); con libros, estanterías «Continuar leyendo», «Añadidos recientemente», «Favoritos» y «Todos los libros» con filtros (Todos, Leyendo, Sin leer, Terminados, Favoritos), orden (recientes, título, autor, progreso), vista de cuadrícula o lista y búsqueda. Cada tarjeta muestra el progreso cuando lo hay.
- **Biblioteca de demostración** claramente identificada: 12 obras reales de dominio público (Cervantes, Clarín, Galdós, Bécquer, Zorrilla, Unamuno, Valera, Pardo Bazán…), 12 autores, 11 etiquetas, 3 colecciones y progreso de ejemplo. Cada libro lleva la marca «Demostración» y un aviso superior permite retirarla con un clic sin tocar el resto. Los libros de demostración no tienen archivo EPUB: su botón «Leer» explica que son fichas de ejemplo.
- **Ficha del libro** (`#/book/:id`): portada generada o real (con la nota «Portada tomada del archivo»), título, autoría, formato (EPUB o PDF), sinopsis, detalles (con el número de páginas en los PDF), etiquetas, colecciones, estado de lectura editable, favorito, progreso con anillo, **Leer** (funciona con EPUB y PDF importados), **Notas y anotaciones** con contador, lista, salto al lector y exportación a Markdown, Descargar (Fase 7), Traducir (Fases 11–12) y Editar metadatos (Fase 3) señalados como pendientes.
- **Colecciones** (`#/collections` y `#/collections/:id`): crear, renombrar, borrar y ver los libros de cada colección; quitar libros de una colección. Los libros se añaden desde la ficha.
- **Búsqueda** (`#/search`): título, autoría, editorial, ISBN, etiquetas y colecciones, sin distinguir mayúsculas ni tildes, con resultados ordenados por relevancia.
- **Fuentes** (`#/sources`): biblioteca de este dispositivo (activa) y próximos conectores (Google Drive, Box, catálogos OPDS y Calibre), cada uno con su fase.
- **Ajustes** (`#/settings/:section`) con nueve secciones: Apariencia (tema y animaciones), Lectura (tipografía, tamaño, interlineado, márgenes, justificar), Biblioteca (vista, orden, progreso), Fuentes, Sincronización (Fase 13), **Traducción** (OpenRouter: clave cifrada, modelo y prueba de conexión, más los parámetros de traducción), **Seguridad** (con el estado real de la bóveda y el enlace a Traducción), Almacenamiento (uso real de la base local; borrar la demostración o todo, incluida la clave cifrada) e Información (versión, compilación, instalación PWA y créditos).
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
| 6 | Notas y marcadores | **Hecho**: marcadores, resaltados, subrayados y notas de texto en EPUB y PDF (`models/annotation.ts`, `services/reading/annotationQueries.ts`, `annotationExport.ts`, `reader/annotations/`, `reader/pdf/pdfAnnotations.ts`, `pdfSelection.ts`, `screens/reader/ReaderAnnotationsPanel.tsx`, `ReaderSelectionMenu.tsx`, `ReaderAnnotationEditor.tsx`, `AnnotationColorPicker.tsx`), panel «Notas y anotaciones» y exportación a Markdown desde la ficha. |
| 7 | Google Drive | `cloud/googleDriveProvider.ts` (contrato y fase). |
| 8 | Box | `cloud/boxProvider.ts`. |
| 9 | OPDS | `opds/opdsClient.ts`, `opds/types.ts`. |
| 10 | OpenRouter | **Hecho**: bóveda cifrada con Web Crypto (`services/security/secretVault.ts`), cliente real (`services/translations/openRouterService.ts`), sección Ajustes › Traducción (`screens/settings/openrouter/`, `TraduccionSection.tsx`), Seguridad actualizada y CSP. |
| 11–12 | Traducción breve y completa | `models/translation.ts`, `translationsRepository`; `translateText()` ya existe como contrato y lanza `TranslationNotAvailableError`. |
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
│                  y reader/ (pantalla del lector y paneles: índice, búsqueda, marcadores, anotaciones, ajustes)
├─ components/     ui/ (botones, campos, diálogos, avisos, progreso…), feedback/ (diálogos, incluido el
│                  importador «Añadir libros»), layout/ (cabecera, selector de tema), book/ (portada, tarjeta…)
├─ library/        LibraryContext (estado), selectors.ts (lógica pura), demo/ (biblioteca de demostración)
├─ models/         Book, BookFile, Author, Collection, Tag, LibrarySource, ReadingProgress, Annotation, Translation, Preferences
├─ settings/       PreferencesContext, preferencias por defecto y normalización
├─ storage/        db.ts (IndexedDB v3, con la tabla secrets), repositories.ts (incluye filesRepository), settingsStorage.ts
├─ services/       library/ (escritura y demostración), import/ (importadores EPUB y PDF), reading/ (progreso, espejo local y anotaciones),
│                  security/ (secretVault: bóveda AES-GCM + PBKDF2), sources/, translations/ (openRouterService)
├─ reader/         Contrato de adaptadores (registry.ts), reader/epub/ (motor EPUB.js, índice, búsqueda, temas, errores)
│                  y reader/pdf/ (motor PDF.js, índice, búsqueda, enlaces, ajustes de vista, anotaciones, errores)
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
- **Annotation** — tipo (`bookmark`, `highlight`, `underline` o `note`), posición (CFI en EPUB, `page:N` en PDF), cita, nota, color, capítulo o página, porcentaje, rectángulos del PDF (`rects`) y fechas. Se usa para los marcadores y para las anotaciones de texto.
- **Translation** — idioma origen/destino, modelo, estado, contenido (Fases 11–12).
- **Preferences** — tema, animaciones, vista y orden de la biblioteca, progreso visible, tipografía de lectura y `translation` (idioma de destino, modelo, estilo, tamaño de bloque, contexto anterior/siguiente, glosario, preservar etiquetas y reintentos).
- **SecretRecord** (tabla `secrets`) — `id`, `kind` (`meta` para el verificador de la bóveda o `secret` para un secreto), `iv` y `data` en base64; el `meta` guarda además la sal y las iteraciones de PBKDF2. Nunca guarda la contraseña ni la clave en claro.

### Almacenamiento (IndexedDB `folio`, versión 3)

Tablas: `books`, `files` (binarios EPUB y PDF), `authors`, `collections`, `tags`, `sources`, `progress` (clave `bookId`), `annotations`, `translations`, `settings` y `secrets` (bóveda cifrada de la Fase 10). La versión 2 añadió `files` y la huella SHA-256 del archivo (`Book.checksum`) para detectar duplicados; la versión 3 añade `secrets` para la clave de OpenRouter cifrada con AES-GCM (clave derivada con PBKDF2-SHA256 de una contraseña de desbloqueo que no se guarda). Si el navegador bloquea IndexedDB, la app muestra un error recuperable en lugar de romperse. Los datos viven solo en este dispositivo: no hay cuentas, ni servidores propios, ni telemetría; la única conexión externa posible es `openrouter.ai` y solo cuando se carga el catálogo o se prueba la conexión.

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
npm test            # 155 pruebas unitarias (Vitest + jsdom + fake-indexeddb)
npm run test:e2e    # humo de Fases 1–6 (tests/e2e/smoke.py, 33 comprobaciones)
FOLIO_CHROMIUM=/usr/bin/chromium python3 tests/e2e/reader.py     # lector EPUB (113 comprobaciones)
FOLIO_CHROMIUM=/usr/bin/chromium python3 tests/e2e/pdf_reader.py # lector PDF (133 comprobaciones)
FOLIO_CHROMIUM=/usr/bin/chromium python3 tests/e2e/annotations.py # anotaciones EPUB y PDF (98 comprobaciones)
FOLIO_CHROMIUM=/usr/bin/chromium python3 tests/e2e/openrouter.py  # OpenRouter (140 comprobaciones)
```

Las pruebas E2E se ejecutan contra la compilación de producción servida en `http://localhost:4173/Oraculo/` (arrancan ellas mismas `scripts/preview-server.mjs` si hace falta). Necesitan `playwright` de Python y un Chromium; en este entorno es `/usr/bin/chromium` y se puede cambiar con la variable `FOLIO_CHROMIUM`.

- **Unitarias** (155): selectores de la biblioteca (filtros, orden, búsqueda, estadísticas), integridad de la biblioteca de demostración (referencias, ids únicos, fechas), preferencias (normalización y límites de los ajustes de lectura, y de los parámetros de traducción: idioma, estilo, tamaño de bloque, reintentos, glosario y migración del idioma antiguo), almacenamiento IndexedDB (altas, bajas, reinicio), servicio de biblioteca (cargar/retirar demostración, favoritos, borrar libro, borrar todo, progreso PDF con página y total, anotaciones con página y rectángulos, actualizar color y nota, borrado de anotaciones y marcadores con el libro y con la demostración), lógica pura del lector PDF (escala y zoom, porcentaje, rotación, posiciones `page:N`, índice interno, extracción de coincidencias de búsqueda, geometría de las anotaciones: inversión de la matriz de página, rectángulos normalizados y saneado), consultas de anotaciones (marcadores excluidos, filtros por tipo y color, búsqueda, orden, agrupación por capítulo o página y extracto), exportación a Markdown (título, capítulos, citas, notas, fechas y nombre `notas-<libro>.md`), colores de anotación, **bóveda de secretos** (guardar en memoria, contraseña corta, que el texto cifrado no contenga la clave, bloqueo y recarga, contraseña incorrecta, reemplazo con IV nuevo, sal distinta entre bóvedas, borrado del verificador al eliminar el último secreto, datos manipulados, `clear`, base64) y **servicio de OpenRouter** (cabeceras Bearer/HTTP-Referer/X-Title, lectura del catálogo, 401/402/429 con `Retry-After`/400 de modelo/404/400 genérico/5xx, fallo de red, cancelación, tiempo de espera con temporizadores simulados, respuesta vacía o no válida, `testConnection` con y sin modelo, textos de error, `translateText` pendiente y que no se llama a `console`). Los motores se verifican de extremo a extremo con EPUB y PDF reales, porque su comportamiento depende del motor y del navegador.
- **E2E de humo** (`tests/e2e/smoke.py`, 33 comprobaciones): recorre Biblioteca, Ficha, Colecciones, Fuentes, Búsqueda, Ajustes (9 secciones) y 404; carga la demostración; recarga y comprueba la persistencia; alterna los tres temas; abre los diálogos de funciones pendientes; verifica que no hay errores de consola; y genera las capturas 01–15 y 20–25.
- **E2E del lector PDF** (`tests/e2e/pdf_reader.py`, 133 comprobaciones, 0 errores de consola): usa los PDF de `tests/fixtures/` (generados con `python3 tests/fixtures/make_pdfs.py`: un manual de 6 páginas con índice anidado, enlaces interno y externo y texto buscable; uno escaneado solo con imágenes; uno protegido con contraseña; y uno dañado); comprueba la importación y sus errores, la ficha con portada y páginas, la apertura en el lector, navegación por botones, campo de página, deslizador, teclado, toques laterales y rueda; zoom por botones, ajustes y rotación; página individual y continuo; enlaces internos; índice interno y miniaturas; búsqueda con resaltado y salto entre coincidencias; marcadores (crear, ir, renombrar, eliminar); progreso persistente tras recargar y su reflejo en ficha y biblioteca; aviso honesto en el PDF escaneado; diálogo de borrado; que el EPUB sigue abriéndose con su lector; la ventana móvil 390×844; y genera las capturas 40–51.
- **E2E del lector EPUB** (`tests/e2e/reader.py`, 113 comprobaciones, 0 errores de consola): importa los EPUB reales de `tests/fixtures/` (generados con `python3 tests/fixtures/make_epubs.py`: un EPUB 3 con cuatro capítulos y subcapítulo, uno con NCX, uno sin índice, uno sin contenido y uno dañado); comprueba importación, duplicados y errores; abre el libro desde la ficha y desde la biblioteca; lee el texto real renderizado; pasa de página con botones y teclado; navega por el índice; busca y salta a coincidencias; crea, abre y borra marcadores; cambia tipografía, tamaño, interlineado, márgenes, justificado, tema, paginado/vertical; recarga y verifica que se recuperan ajustes, progreso y posición; prueba la ventana móvil 390×844 (hoja inferior, barras ocultables, zonas de toque) y los estados de error; genera las capturas 30–41 y 50–54.
- **E2E de anotaciones** (`tests/e2e/annotations.py`, 98 comprobaciones, 0 errores de consola): sobre el EPUB y el PDF reales, en escritorio 1440×900 y móvil 390×844. Selecciona texto en el lector EPUB y comprueba el menú flotante (cuatro colores, Subrayar, Añadir nota, Copiar texto), la creación con teclado, la nota con su editor, el subrayado, la copia, que el marcador sigue aparte, el repintado tras recargar, el panel «Notas y anotaciones» (grupos, filtros por tipo y color, búsqueda, «Ir», editar, eliminar), el clic sobre una marca, la ficha con contador, lista y exportación a Markdown descargada y leída, y el enlace `?ann=`; repite selección, resaltado, nota de página, recarga, edición, borrado, clic en marca, ficha, exportación y `?ann=` en el PDF; y en móvil comprueba que el menú cabe en 390×844 con botones de al menos 44 px, el editor como hoja inferior, el panel sin desbordamiento y el lector PDF. Genera las capturas 70–80.
- **E2E de OpenRouter** (`tests/e2e/openrouter.py`, 140 comprobaciones, 0 errores de consola): intercepta `https://openrouter.ai/**` con `page.route` (incluido el preflight CORS, con cabeceras `Access-Control-Expose-Headers: Retry-After`) para simular el servidor en la red, nunca dentro de la app. Comprueba la CSP de producción (sin scripts en línea), el estado vacío y los botones deshabilitados sin clave, mostrar/ocultar, la contraseña corta rechazada, «Clave guardada» y que la clave no está en el DOM, en ningún campo, en `localStorage` ni en IndexedDB (volcado completo), el registro cifrado de `secrets` (IV, texto cifrado, sal y 310.000 iteraciones), el bloqueo al recargar, la contraseña incorrecta y la correcta, la carga del catálogo con `Authorization: Bearer`, `HTTP-Referer` y `X-Title`, el router gratuito, la búsqueda y el filtro «Solo gratuitos», la elección de modelo, la prueba correcta (cuerpo mínimo con la frase fija, `temperature: 0`, `stream: false`, modelo real y tokens), los errores 401, 402, 429 (con «30 s» de `Retry-After`), 400 de modelo y fallo de red, que tras un error la prueba vuelve a funcionar, reemplazar (texto cifrado e IV distintos, clave nueva en las peticiones), bloquear y eliminar con confirmación (sin borrar el modelo elegido); que la única conexión externa de la sesión es `openrouter.ai`; y en móvil 390×844 el modo «no recordar» (clave en memoria, nada en IndexedDB, se pierde al recargar), catálogo, prueba y ausencia de desbordamiento horizontal. Genera las capturas 90–95.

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
- Limitaciones reales de esta fase: se pueden importar y leer **EPUB y PDF** (TXT, MD, FB2, cómics y otros formatos del selector siguen como «Próximamente»); los **PDF con contraseña** se detectan al importar y se explican, pero no se abren (hay que quitarla o guardarlos sin contraseña); los **PDF escaneados** se ven y se navegan, pero no tienen texto seleccionable: la búsqueda lo avisa sin hacer OCR y no admiten resaltados ni subrayados (sí notas de página desde el panel); la **traducción** de texto y de libros todavía no está implementada (Fases 11 y 12): la Fase 10 deja la clave, el modelo, los parámetros y la prueba de conexión; no hay sincronización; los libros de demostración no tienen archivo y abren la ficha, no el lector. La instalación PWA depende de que el navegador ofrezca el diálogo (Chromium lo permite; en iOS se usa «Añadir a pantalla de inicio» desde el menú Compartir).
- Limitaciones reales de las anotaciones: en el **PDF**, una selección que cruza de una página a otra se guarda solo con la parte de la página donde empieza; si el PDF no tiene capa de texto fiable no hay resaltados ni subrayados, aunque sí notas de página. En el **EPUB**, las notas nacen siempre de un texto seleccionado (no se pueden crear «al vuelo» sin selección). El enlace «Abrir en el lector» de la ficha (`?ann=<id>`) salta a la posición y marca la anotación, pero no abre su editor. La exportación a Markdown incluye resaltados, subrayados y notas, no los marcadores. Las notas de página del PDF se anclan a la página y se señalan con un distintivo en su margen, sin rectángulos de texto.
- Limitaciones reales de OpenRouter (Fase 10): la clave de OpenRouter se guarda cifrada en el dispositivo, pero la protección depende de la contraseña de desbloqueo: si se olvida, no se puede recuperar (hay que eliminar la clave y volver a introducirla); la bóveda necesita **Web Crypto** (`crypto.subtle`), que el navegador solo ofrece en `localhost` y HTTPS (sin él la interfaz lo dice y no guarda nada); con «no recordar» la clave se pierde al recargar; la **prueba de conexión** envía una petición real mínima al modelo elegido y puede consumir cuota o saldo si el modelo no es gratuito; el catálogo y los precios son los que devuelve OpenRouter en ese momento y cambian a menudo; no hay traducción todavía y ningún botón la simula.

---

## 8. Hoja de ruta (15 fases)

| # | Fase | Resultado |
| --- | --- | --- |
| 1 | Contexto maestro + diseño | **Hecho**: estructura, navegación, sistema visual, modelos, almacenamiento, PWA, pantallas iniciales. |
| 2 | Biblioteca local | **Hecho para EPUB**: importación real con detección de duplicados y errores claros; catalogar, buscar y abrir archivos. Otros formatos, en la Fase 5. |
| 3 | Ficha y metadatos | Edición de detalles, etiquetas y colecciones. |
| 4 | Lector EPUB | **Hecho**: lector EPUB.js real con capítulos, paginación y vertical, temas, tipografías, índice, búsqueda, marcadores, progreso persistente y ajustes. |
| 5 | PDF y formatos | **Hecho el PDF**: lector PDF.js con zoom, rotación, continuo/página, miniaturas, índice, enlaces, búsqueda, marcadores y progreso. TXT, CBZ/CBR y conversiones, pendientes. |
| 6 | Notas y marcadores | **Hecho**: resaltados, subrayados y notas de texto en EPUB y PDF, panel «Notas y anotaciones», anotaciones en la ficha, exportación a Markdown y borrado con el libro. |
| 7 | Google Drive | OAuth, carpeta, listado y descarga. |
| 8 | Box | OAuth, carpeta y sincronización. |
| 9 | OPDS | Catálogo remoto, búsqueda y descarga. |
| 10 | OpenRouter | **Hecho**: clave cifrada con Web Crypto (AES-GCM + PBKDF2) o solo en memoria, modelo por ID o desde el catálogo real con router gratuito, parámetros de traducción guardados, prueba de conexión real con errores tipados, aviso de privacidad, CSP y pruebas. |
| 11 | Traducción breve | Selección o párrafo, glosario, vista bilingüe. |
| 12 | Traducción completa | Cola reanudable y EPUB traducido. |
| 13 | Sincronización | Progreso, notas y copias de seguridad. |
| 14 | PWA / Android | Instalación, uso sin conexión, adaptación móvil. |
| 15 | Pruebas y publicación | QA, seguridad, rendimiento y publicación. |

La especificación completa está en `docs/Plan_Maestro.txt` y `docs/Prompt_1.txt`.

---

## 9. Privacidad

Pliego no tiene servidor propio ni recoge datos. La biblioteca, el progreso y los ajustes se guardan en IndexedDB en este dispositivo.

- **Clave de OpenRouter (Fase 10)**: se guarda **cifrada** en la tabla `secrets` de IndexedDB con **AES-GCM de 256 bits**; la clave de cifrado se deriva con **PBKDF2-SHA256 (310.000 iteraciones)** de una contraseña de desbloqueo y una sal aleatoria de 16 bytes que **no se guarda en ningún sitio**. Cada cifrado usa un IV nuevo. La clave derivada es no exportable y solo vive en memoria mientras la sesión está desbloqueada; al recargar la bóveda queda bloqueada. La clave nunca se guarda en claro en `localStorage`, ni en el código, ni en el repositorio, ni en los registros de consola, y una vez guardada **no se vuelve a mostrar completa**. Con «no recordar» solo vive en memoria hasta recargar. La contraseña de la bóveda no se almacena y no se puede recuperar. Las claves de Drive y Box llegarán a la misma bóveda en sus fases.
- **Única conexión externa**: `https://openrouter.ai` (catálogo y prueba de conexión), siempre con la clave como cabecera `Authorization: Bearer` (nunca en la URL ni en el cuerpo). No se carga ninguna fuente, tipografía, script ni analítica de terceros. La **CSP** de producción lo refuerza: `default-src 'self'`, `connect-src 'self' blob: data: https://openrouter.ai`, `object-src 'none'`, `form-action 'none'` y ningún script en línea.
- **Qué sale del dispositivo**: al traducir (Fases 11–12) o al probar la conexión, se envía a OpenRouter y al proveedor del modelo elegido el texto o los fragmentos que se pidan, junto con la clave como token. La prueba de conexión solo envía una frase fija y nunca texto de los libros. Pliego no enviará un libro entero sin pedir confirmación antes.

---

## 10. Capturas

En `capturas/` (generadas por las pruebas E2E sobre la compilación de producción; `smoke.py` 33 comprobaciones, `reader.py` 113, `pdf_reader.py` 133, `annotations.py` 98 y `openrouter.py` 140, 0 errores de consola):

- **Escritorio 1440×900** — `01-biblioteca-vacia`, `02-biblioteca-con-libros`, `03-ficha-libro`, `04-colecciones`, `05-fuentes`, `06-busqueda`, `07-pagina-no-encontrada`, `08-ajustes-apariencia-claro`, `09-ajustes-apariencia-oscuro`, `10-ajustes-apariencia-sepia`, `11-ajustes-lectura`, `12-ajustes-traduccion-openrouter`, `13-ajustes-almacenamiento`, `14-dialogo-funcion-pendiente`, `15-ajustes-informacion`.
- **Móvil 390×844** — `20-movil-biblioteca-vacia`, `21-movil-biblioteca`, `22-movil-ficha`, `23-movil-fuentes`, `24-movil-ajustes-claro`, `25-movil-ajustes-oscuro`.
- **Lector EPUB, escritorio 1440×900** — `30-importar-epub`, `31-importar-duplicados-errores`, `32-lector-escritorio`, `33-lector-indice`, `34-lector-ajustes-sepia`, `35-lector-ajustes-oscuro`, `36-lector-vertical`, `37-lector-marcadores`, `38-lector-busqueda`, `39-lector-busqueda-resaltada`, `40-lector-error-libro`, `41-lector-error-archivo`.
- **Lector EPUB, móvil 390×844** — `50-movil-importar`, `51-movil-lector`, `52-movil-lector-indice`, `53-movil-lector-ajustes`, `54-movil-lector-sin-barras`.
- **Lector PDF** — `40-importar-pdf`, `41-ficha-pdf`, `42-lector-pdf-escritorio`, `43-indice-pdf`, `44-miniaturas-pdf`, `45-busqueda-pdf`, `46-ajustes-pdf`, `47-marcadores-pdf`, `48-escaneado-pdf`, `49-ajustes-pdf-movil`, `50-busqueda-pdf-movil`, `51-miniaturas-pdf-movil`.
- **Anotaciones, escritorio 1440×900** — `70-lector-seleccion`, `71-lector-resaltado`, `72-lector-nota-editor`, `73-lector-panel-anotaciones`, `74-ficha-anotaciones`, `75-pdf-seleccion`, `76-pdf-panel-anotaciones`, `77-pdf-anotaciones`.
- **Anotaciones, móvil 390×844** — `78-movil-seleccion`, `79-movil-nota-editor`, `80-movil-panel-anotaciones`.
- **OpenRouter (Fase 10), escritorio 1440×900** — `90-openrouter-vacio` (apartado vacío, sin clave ni modelo), `91-openrouter-clave-guardada` («Clave guardada», aviso de privacidad y acciones), `92-openrouter-modelos` (catálogo con el router gratuito elegido), `93-openrouter-prueba-correcta` (prueba real correcta con el modelo que respondió), `94-openrouter-prueba-error` (error 429 con el tiempo de `Retry-After`).
- **OpenRouter (Fase 10), móvil 390×844** — `95-movil-openrouter` (clave solo en memoria, catálogo y prueba correcta).
