# Pliego para Android (APK)

La app Android de Pliego es un **contenedor WebView** de la misma PWA que se publica en GitHub Pages: no reescribe la app ni duplica funciones, solo la empaqueta como aplicación nativa instalable. Se compila **sin Gradle**, con las herramientas del Android SDK (`aapt2` → `javac` → `d8` → `zipalign` → `apksigner`), y se genera automáticamente en GitHub Actions con cada cambio en `main`.

- **Descarga fija**: <https://github.com/Alefthau/Oraculo/releases/latest/download/Pliego.apk>
- **Aplicación**: `com.alefthau.pliego` · nombre visible «Pliego»
- **Requisitos**: Android 8.0 (API 26) o superior · `targetSdk` 35
- **Versión**: `versionName` y `versionCode` salen de `package.json` (`0.18.0` → código `1800`; fórmula `mayor×10000 + menor×100 + parche`)

## Cómo instalar en el móvil

1. Abre la URL de descarga en el móvil y guarda `Pliego.apk`.
2. Ábrelo desde la notificación o desde Archivos. Android pedirá permiso para instalar apps de esa fuente (Ajustes › Apps › Acceso especial › Instalar apps desconocidas); se concede solo para el navegador o el gestor de archivos que uses.
3. Confirma la instalación. Si ya tenías una versión anterior de Pliego, se instala **encima** y conserva la biblioteca (los datos viven en el almacenamiento de la app y la firma es la misma).
4. Al abrirla por primera vez, Pliego pide permiso de red normal (ya declarado); no pide ninguna cuenta ni permiso de archivos: los libros se eligen con el selector del sistema.

## Qué hace el contenedor

Todo el código nativo está en `src/com/alefthau/pliego/`:

- **`MainActivity.java`**: WebView a pantalla completa que sirve la web compilada (`assets/www`) desde un **origen seguro propio**, `https://appassets.androidplatform.net/`, interceptando las peticiones en `shouldInterceptRequest` y leyendo los archivos de los assets. Ese origen HTTPS es lo que permite que funcionen IndexedDB, Web Crypto (`crypto.subtle`), `Blob`, `fetch` a OpenRouter y la CSP de producción sin tocar la app.
- **`AssetMap.java`**: mapa de tipos MIME y normalización de rutas de los assets.
- **Puente `window.PliegoAndroid`**:
  - `saveFile(nombre, mime, base64)` → guarda las exportaciones (notas en Markdown, glosario JSON/CSV) en **Descargas/Pliego** mediante `MediaStore` (API 29+). En Android 8 y 9 (API 26–28) se guardan en la carpeta de documentos de la app (`Android/data/com.alefthau.pliego/files/Documents`), porque ahí no hace falta permiso de almacenamiento.
  - `openExternal(url)` → abre enlaces `http(s)`, `mailto:` y `tel:` en el navegador o la app correspondiente.
  - `setTheme(tema)` → sincroniza las barras del sistema con el tema activo de la web (claro, sepia u oscuro).
  - `version()` → versión de la app.
  - `pickFolder()` → abre el selector de carpetas del sistema (`ACTION_OPEN_DOCUMENT_TREE`) para «Añadir una carpeta» y «Revisar una carpeta». El árbol se recorre con `DocumentsContract` en un hilo en segundo plano; el avance llega a la web por `window.__pliegoFolderProgress({folders, files, books, path, done})` y, al terminar, un JSON pequeño `{name, token, writable, total, books, folders}` vuelve por `window.__pliegoFolderResult`. La lista de archivos no viaja entera: la web la pide por páginas de 80 con `listFolderPage(token, offset, count)`, que devuelve `{ok, total, offset, entries:[{path, name, url, size, mime}]}` o `{ok:false, error}`. Desde la 0.18.0 la actividad es `singleTop` (antes `singleTask`), porque con `singleTask` `startActivityForResult` devolvía `RESULT_CANCELED` al instante y el selector de carpetas no entregaba nada.
  - `ttsSpeak(texto, idioma, velocidad)` y `ttsStop()` (0.15.0) → leen el libro en voz alta con el **`TextToSpeech` nativo de Android** (el WebView no siempre ofrece `speechSynthesis`). `ttsSpeak` devuelve `true` si se aceptó y los avisos `start`, `done` y `error` llegan a la web como `window.__pliegoTtsEvent({type, message})` desde un `UtteranceProgressListener`. El manifiesto declara `<queries>` para `android.intent.action.TTS_SERVICE` para encontrar el motor de voz en Android 11+; el idioma se toma del libro (o del dispositivo) y la voz es la del sistema, sin cuentas ni claves. La lectura se detiene en `onPause` y el motor se libera en `onDestroy`.
  - `setKeepScreenOn(activo)` (0.15.0) → `WebView.setKeepScreenOn` para mantener la pantalla encendida mientras se lee (opción «Mantener la pantalla encendida» de los ajustes de lectura, activada por defecto).
  - `updateWidgets(json)` (0.18.0) → guarda en `filesDir/widgets` la copia local que leen los widgets (JSON con versión 1, «Leyendo ahora», «Último diario», «Últimas notas» y «Mejor valorados», con portadas opcionales en `filesDir/widgets/covers`) y actualiza los widgets colocados. Lo llama la web sola, sin abrir nada, al arrancar y cuando cambian la biblioteca, el progreso de lectura, el diario, las notas o las valoraciones.
  - `pinWidget(tipo)` (0.18.0) → pide al sistema colocar uno de los cuatro widgets (`nowReading`, `diary`, `notes`, `topRated`) desde Ajustes › Información › «Widgets de la pantalla de inicio».
- **Widgets de la pantalla de inicio (0.18.0)**: `WidgetProvider.java` (base común: lee la copia local, resuelve portadas y abre la ruta profunda al tocar), `WidgetStore.java` (escritura atómica del JSON y de las portadas) y los cuatro proveedores `NowReadingWidget.java` («Leyendo ahora»: portada, título, autor y barra de progreso; al tocar abre el libro por donde se dejó), `LatestDiaryWidget.java` («Último diario»), `LatestNotesWidget.java` («Últimas notas») y `TopRatedWidget.java` («Mejor valorados»: estrellas). Se declaran en `AndroidManifest.xml` como `<receiver>` con `android.appwidget.action.APPWIDGET_UPDATE` y su `appwidget-provider` en `res/xml/widget_*_info.xml`; los diseños están en `res/layout/widget_*.xml` con los colores de Pliego (crema `#F4EFE6`, verde `#1E5B54`) y un estado vacío propio. Al tocar un widget se abre la app con `EXTRA_ROUTE` (`/read/<id>`, `/diario/<id>`, `/book/<id>`), que `MainActivity` entrega a la web; si la app ya estaba abierta, `onNewIntent` entrega la ruta nueva. Solo existen en el APK: la web y la app de Windows no tienen widgets.
- **Selector de archivos**: `onShowFileChooser` abre el selector del sistema (`ACTION_OPEN_DOCUMENT`) con los tipos que acepta cada campo (`accept`), admite varios archivos y devuelve los `Uri` a la página; se conserva el permiso persistente para releerlos. Es lo que usan «Añadir libros» (EPUB y PDF) e «Importar» del glosario.
- **Navegación**: los enlaces externos y las descargas `http(s)` salen al navegador; el botón **atrás** recorre el historial de la app (las rutas van tras `#`) y, si no hay a dónde volver, pide una segunda pulsación en 2 segundos para salir.
- **Apariencia**: sin barra de título; borde a borde con `WindowInsets` (barras del sistema, recorte de pantalla y teclado, que ajusta el diseño con `adjustResize`); zoom desactivado; user agent normal con el sufijo `PliegoAndroid/<versión>`; tema inicial claro u oscuro según el modo noche del sistema; pantalla de arranque con el color del papel.
- **Service worker desactivado**: en la app Android la web ya está dentro del APK, así que `registerServiceWorker.ts` no lo registra (un service worker sobre el origen virtual interceptaría peticiones que el WebView no sabría servir). Las actualizaciones llegan al instalar un APK nuevo; la web sigue detectando el entorno con `isAndroidApp()` en `src/utils/env.ts` para mostrar «App Android · GitHub Releases» y el modo sin conexión integrado en Ajustes › Información.

Ajustes mínimos en la web (ninguna función nueva): `src/utils/env.ts` (`isAndroidApp`, `androidBridge`, `isStandalone`/`supportsServiceWorker` adaptados), `src/utils/download.ts` (descargas por el puente o por enlace según el entorno), `src/pwa/registerServiceWorker.ts`, `src/services/reading/annotationExport.ts`, `src/screens/settings/translation/GlossaryManager.tsx` y `src/screens/settings/sections/InformacionSection.tsx`.

## Estructura

```
android/
├─ AndroidManifest.xml        manifiesto (permisos, actividad, tema, icono)
├─ build.sh                   compilación sin Gradle (aapt2 → javac → d8 → zipalign → apksigner)
├─ src/com/alefthau/pliego/   MainActivity.java, AssetMap.java, WidgetStore.java, WidgetProvider.java, NowReadingWidget.java, LatestDiaryWidget.java, LatestNotesWidget.java, TopRatedWidget.java
├─ res/
│  ├─ values/, values-night/             colores y tema claro/oscuro
│  ├─ values-v31/, values-night-v31/     pantalla de arranque (Android 12+)
│  ├─ mipmap-anydpi-v26/ic_launcher.xml  icono adaptativo (fondo + frente + monotema)
│  ├─ mipmap-{mdpi..xxxhdpi}/            ic_launcher, ic_launcher_foreground, ic_launcher_monochrome
│  ├─ layout/widget_*.xml                diseños de los cuatro widgets
│  ├─ xml/widget_*_info.xml              metadatos de cada widget (tamaño, actualización, vista previa)
│  ├─ drawable/widget_*.xml              fondos y formas de los widgets
│  └─ drawable-nodpi/ic_launcher_fondo.png
├─ keystore/                  pliego-release.p12 y keystore.properties (firma por defecto)
└─ assets/www/                copia de dist/ (se genera al compilar; no se versiona)
```

Los iconos de `res/mipmap-*`, `diseno/icono/pliego-icono-1024.png`, los iconos PWA de `public/icons/` y `public/favicon.svg` se generan todos con el mismo script: `python3 scripts/generate-icons.py`.

## Compilar en local

Requisitos: **JDK 11 o superior**, **Android SDK** con `platforms;android-35` y `build-tools;36.0.0` (vale 34 o 35), y `zip`. El SDK se busca en `$ANDROID_HOME`, `$ANDROID_SDK_ROOT` o `~/android-sdk`.

```bash
export ANDROID_HOME="$HOME/android-sdk"
sdkmanager "platforms;android-35" "build-tools;36.0.0"   # solo la primera vez
npm ci
VITE_BASE=/ npm run build        # la web del APK se compila con base '/', no '/Oraculo/'
./android/build.sh               # copia dist/ a android/assets/www y genera android/build/Pliego.apk
```

`build.sh` acepta `--no-sync` para no volver a copiar `dist/` y variables `PLATFORM` y `BT_VER` para forzar plataforma o build-tools. La versión (`versionName` y `versionCode`, 0.18.1 → `1801`) sale de `package.json`: `build.sh` quita `android:versionCode` y `android:versionName` de una copia del manifest antes de `aapt2 link`, porque si el manifest los trae `aapt2` no aplica `--version-code`/`--version-name` y el APK saldría con 0.5.0 (500). Al terminar verifica la firma (`apksigner verify`), muestra el `badging` (`aapt2 dump badging`), comprueba que `assets/www/index.html` está dentro del APK e imprime tamaño y SHA-256.

## Firma

Todas las versiones deben firmarse con **la misma clave** para que Android acepte las actualizaciones encima. Por defecto se usa la clave del repositorio:

- `android/keystore/pliego-release.p12` (PKCS12, RSA 2048, alias `pliego`, validez 10.000 días)
- `android/keystore/keystore.properties` (`storeFile`, `keyAlias`, `storePassword`)

Es una clave de proyecto personal guardada en un repositorio público: sirve para que cualquiera pueda compilar y para que las actualizaciones encajen, no para proteger nada. Si se prefiere no tenerla en el repo, basta con definir en GitHub › Settings › Secrets and variables › Actions:

| Secret | Contenido |
| --- | --- |
| `PLIEGO_KEYSTORE_BASE64` | el `.p12` en base64 (`base64 -w0 pliego-release.p12`) |
| `PLIEGO_KEYSTORE_PASSWORD` | la contraseña del almacén |
| `PLIEGO_KEY_ALIAS` | el alias de la clave (`pliego`) |

El flujo `android.yml` usa esos secrets si existen; si no, el keystore del repo. **Si se cambia de clave, hay que desinstalar la app antes de instalar la nueva versión** (Android rechaza una actualización firmada con otra clave). `build.sh` también lee `PLIEGO_KEYSTORE_FILE`, `PLIEGO_KEYSTORE_PASSWORD` y `PLIEGO_KEY_ALIAS`, y genera una clave nueva solo si no encuentra ninguna.

## Publicación automática

`.github/workflows/android.yml` se ejecuta con cada push a `main` y a mano («Run workflow»):

1. `npm ci`, `npm run typecheck`, `npm test` y `npm run build` con `VITE_BASE=/`.
2. Instala Android SDK (plataforma 35 y build-tools 36) y Java 17.
3. Prepara la firma (secrets o keystore del repo) y ejecuta `./android/build.sh`.
4. Sube `android/build/Pliego.apk` como artefacto `Pliego-apk` de la ejecución.
5. Publica la release **`apk-v<versión>`** (p. ej. `apk-v0.10.0`) con el asset `Pliego.apk`, la marca como *latest* y escribe en el resumen el SHA-256 y el tamaño. Si la release ya existe, sustituye el asset con `--clobber`.

La URL fija `https://github.com/Alefthau/Oraculo/releases/latest/download/Pliego.apk` apunta siempre al asset de la última release. Esa release es **compartida con la app de Windows** (`.github/workflows/windows.yml`), que añade `Pliego-Setup-<versión>.exe`, `Pliego-<versión>-portable.exe` y la copia fija `Pliego-Setup.exe`. Como los dos flujos pueden correr a la vez, la release se crea con reintentos si aún no existe, se reutiliza si ya está y las notas son conjuntas de Android y Windows. El flujo de GitHub Pages (`.github/workflows/pages.yml`) no cambia y sigue publicando la web.

Para sacar una versión nueva: subir `version` en `package.json` (por ejemplo `0.5.1` → código `501`), hacer push a `main` y esperar a que termine «App Android (APK)». El tag nuevo pasa a ser la release más reciente.

## Verificación y limitaciones reales

Comprobado en local con la compilación de este repositorio:

- `apksigner verify`: firma v2 y v3 correctas, un firmante.
- `aapt2 dump badging`: `com.alefthau.pliego`, `versionCode 1801`, `versionName 0.18.1`, `minSdkVersion 26`, `targetSdkVersion 35`, etiqueta «Pliego», icono adaptativo `mipmap-anydpi-v26/ic_launcher.xml`, actividad lanzable `MainActivity` y los cuatro receptores `android.appwidget.action.APPWIDGET_UPDATE` con `provides-component=app-widget`.
- `aapt2 dump xmltree AndroidManifest.xml`: `launchMode` `singleTop` en `MainActivity`, los cuatro `<receiver>` de widgets con su `meta-data` `android.appwidget.provider` y el filtro `APPWIDGET_UPDATE`.
- Contenido del APK: `classes.dex`, `resources.arsc`, `AndroidManifest.xml`, iconos de las cinco densidades, `res/layout/widget_*.xml` y `res/xml/widget_*_info.xml`, `assets/www/index.html` y todos los recursos de la web (unos 4 MB en total).
- La build web con base `/` se probó en Chromium con un puente `PliegoAndroid` simulado: carga sin errores, no registra service worker, muestra los textos de la app Android en Ajustes › Información, guarda por `saveFile` (probado también con pruebas unitarias) y el código inyectado avisa de los cambios de tema y desvía `window.open`.

Lo que **no** se ha podido probar aquí: la instalación y el uso en un móvil real ni en un emulador (el entorno de compilación no tiene KVM ni imágenes de sistema). Conviene un primer repaso en el móvil: abrir la app, importar un EPUB y un PDF, leer, exportar notas, traducir con OpenRouter y comprobar el botón atrás; añadir una carpeta con subcarpetas desde «Añadir libros» y desde Herramientas (y ver la barra de progreso y el recuento de libros); y colocar los cuatro widgets en la pantalla de inicio, comprobar que muestran los datos y que al tocarlos abren la app donde toca.

Limitaciones conocidas:
- **Búsqueda (0.18.1)**: el buscador ya no se traba con una biblioteca de 5000 libros. El campo escribe al instante y no toca la URL en cada tecla (la dirección `?q=` se actualiza 280 ms después de la última tecla o al pulsar Enter), no busca hasta la 4.ª letra (aviso «Escribe al menos 4 letras para buscar en tu biblioteca»), usa un índice de búsqueda precalculado al cargar la biblioteca y pinta 60 resultados con «Mostrar más». El índice se construye en el hilo principal la primera vez que se abre el buscador (≈120 ms con 5000 libros en un ordenador; en un móvil lento se notará más), así que la primera apertura puede tardar un poco más y luego el tecleo va fluido. Medido en Chromium de escritorio, no en un móvil real.

- **Sin service worker**: el modo sin conexión lo da el propio APK (la web va dentro); no hay aviso de «nueva versión» dentro de la app, se actualiza instalando el APK nuevo.
- **Widgets (0.18.0)**: son widgets nativos de Android (`AppWidgetProvider`) y solo existen en el APK; la web y la app de Windows no los tienen. Muestran la última copia local que la app guardó en `filesDir/widgets` (se actualiza sola al arrancar y al cambiar biblioteca, progreso, diario, notas o valoraciones), así que un cambio hecho mientras la app está cerrada no puede reflejarse hasta abrirla. Las portadas de los widgets se guardan como data URL con tope de 900 000 caracteres. El diseño y los datos están cubiertos por pruebas unitarias, de contrato con el manifiesto y por la prueba E2E con el puente simulado (`tests/e2e/widgets.py`), pero **no se ha podido ver ningún widget funcionando en un lanzador Android real** en este entorno (sin KVM ni móvil); conviene comprobarlo en el móvil.
- **Carpetas (0.18.0)**: se corrigió el fallo de la 0.17.0 por el que elegir una carpeta no añadía nada. La causa era `android:launchMode="singleTask"` en `MainActivity`: con `singleTask`, `startActivityForResult` devuelve `RESULT_CANCELED` al instante y Android no entrega el resultado del selector de árbol, así que la web recibía `null` y el diálogo se cerraba sin hacer nada. Ahora la actividad es `singleTop` (los `PendingIntent` de los widgets llevan `NEW_TASK | SINGLE_TOP | CLEAR_TOP` y `onNewIntent` entrega la ruta igual). Además, el recorrido del árbol se hace en un hilo en segundo plano (antes bloqueaba el hilo de la interfaz), avisa del avance por `window.__pliegoFolderProgress`, entrega un resultado pequeño y la lista de archivos se pide por páginas de 80 (`listFolderPage`), de modo que una carpeta con cientos o miles de archivos ya no rompe el puente. La corrección se ha comprobado con pruebas unitarias (paginación, progreso, error de página, carpeta vacía, contexto de recuentos) y E2E con el puente simulado (`tests/e2e/folder_import.py`), pero **no se ha podido probar el selector de carpetas en un móvil real** en este entorno; si el móvil se comporta de forma distinta, el primer sitio a mirar es el resultado de `onActivityResult`.
- **Voz (0.15.0)**: usa el motor de texto a voz del sistema; si el móvil no trae ninguna voz en el idioma del libro se usa la del dispositivo y, si no hay ninguna instalada, el panel lo dice y no reproduce nada. El selector de voces de la web no aparece en el APK (el WebView no expone la lista). El puente `ttsSpeak`/`ttsStop`/`__pliegoTtsEvent` está cubierto por pruebas unitarias de contrato y por la prueba E2E con el puente simulado, pero **no se ha podido probar en un móvil físico** ni en un emulador en este entorno; conviene comprobar en el móvil que la voz suena, que el resaltado avanza y que al salir de la app se calla.
- **Pantalla encendida (0.15.0)**: `WebView.setKeepScreenOn` solo actúa mientras la app está en primer plano; si se apaga la pantalla o se cambia de app, la lectura en voz alta se pausa.
- **Descargas**: las exportaciones se guardan con el puente nativo en `Descargas/Pliego` (API 29+) o en la carpeta de la app (API 26–28); no se abre el panel de descargas del navegador.
- **Enlaces**: los enlaces externos (y los de los PDF que usan `window.open`) se abren en el navegador del sistema, no dentro de Pliego.
- **Archivos**: los libros se eligen con el selector del sistema; las carpetas se añaden o se revisan con el selector de árbol (con permiso persistente mientras la app lo conserve), sin sincronización automática con el almacenamiento.
- **minSdk 26**: la bóveda de OpenRouter necesita Web Crypto (`crypto.subtle`), disponible en WebView con Android 8 o superior; en versiones anteriores la app no se instala.
- **Firma**: la clave del repositorio es pública; si se rota, hay que desinstalar antes de instalar.
- **Tamaño**: el APK incluye la web entera (PDF.js incluido), unos 4 MB; no se usa App Bundle ni Play Store.
