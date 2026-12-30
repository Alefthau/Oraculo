# Pliego para Windows (Electron)

App de escritorio de **Pliego** para Windows, la misma aplicación que la web y la de Android: biblioteca, lectores EPUB/PDF/cómic, anotaciones, traducción con OpenRouter, fuentes OPDS/Calibre, metadatos con Open Library, ajustes y copias. Se construye con **Electron** (no Tauri), así que para compilar en Windows solo hace falta **Node.js y npm**: ni Rust ni Visual Studio.

La interfaz es exactamente la web compilada (`../dist`), servida desde un origen propio y seguro (`app://pliego/`). No hay una segunda interfaz que mantener: los cambios de la web se ven en Windows al volver a empaquetar.

## Requisitos para compilar

- Windows 10/11 de 64 bits (x64).
- [Node.js 24](https://nodejs.org/) (incluye npm). En el repositorio se usa Node 24; con Node 22 o superior también debería funcionar.
- Conexión a internet la primera vez: `npm ci` descarga Electron y electron-builder, y `npm run dist` descarga las herramientas de NSIS.
- No hace falta cuenta de desarrollador, certificado de firma ni permisos de administrador.

## Compilar en Windows paso a paso

Abre PowerShell o la terminal en la carpeta del repositorio (la que contiene `package.json` y `windows/`):

```powershell
# 1. Dependencias de la web
npm ci

# 2. Compilar la web con la configuración de escritorio (base '/')
npm run build:desktop

# 3. Dependencias de Electron
cd windows
npm ci

# 4. Empaquetar el instalador y la versión portable (Windows x64)
npm run dist
```

Al terminar, en `windows\dist\` quedan:

| Archivo | Qué es |
| --- | --- |
| `Pliego-Setup-<versión>.exe` | Instalador NSIS en español. Instala por usuario (no pide administrador), crea accesos directos en el escritorio y el menú Inicio, permite elegir carpeta y abre Pliego al terminar. |
| `Pliego-<versión>-portable.exe` | Versión portable: un solo ejecutable que se abre sin instalar. |
| `win-unpacked\` | La app sin empaquetar en instalador, por si quieres probarla directamente (`Pliego.exe`). |

La versión sale de `package.json` de la raíz (0.10.0): `npm run dist` ejecuta antes `sync-version`, que copia esa versión a `windows/package.json` y a su `package-lock.json`. Los nombres de los ejecutables cambian solos al subir la versión.

`windows/dist/` y `windows/node_modules/` están en `.gitignore`: no se suben al repositorio.

### Comandos útiles

```powershell
cd windows
npm run dev        # desarrollo: arranca Vite (modo escritorio) y abre Electron con recarga en caliente
npm run pack       # empaqueta sin instalador (carpeta sin comprimir del sistema actual)
npm run sync-version  # copia la versión de la raíz a windows/package.json
npm start          # abre Electron con la última compilación de ../dist (sin empaquetar)
```

Para `npm start` y `npm run pack` hace falta haber ejecutado antes `npm run build:desktop` en la raíz. `npm run dev` ya arranca Vite por su cuenta (puerto 5173).

## Cómo se genera en GitHub

El flujo [`.github/workflows/windows.yml`](../.github/workflows/windows.yml) se ejecuta con cada push a `main` y a mano («Run workflow»):

1. `windows-latest` con Node 24.
2. `npm ci` en la raíz y `npm run build:desktop`.
3. `npm ci` en `windows/` y `npm run dist` (electron-builder: NSIS + portable, x64).
4. Sube los `.exe` como artefacto `Pliego-windows-exe` de la ejecución.
5. Publica en la release **`apk-v<versión>`**, la misma que usa el APK de Android, con estos assets:
   - `Pliego-Setup-<versión>.exe`
   - `Pliego-<versión>-portable.exe`
   - `Pliego-Setup.exe` (copia con nombre fijo para el enlace estable)

Enlaces fijos de descarga (siempre la última release):

- Instalador: <https://github.com/Alefthau/Oraculo/releases/latest/download/Pliego-Setup.exe>
- APK Android: <https://github.com/Alefthau/Oraculo/releases/latest/download/Pliego.apk>

`android.yml` y `windows.yml` pueden ejecutarse a la vez: los dos crean la release con reintentos si aún no existe, la reutilizan si ya está y suben sus assets con `--clobber`. Así ninguno pisa al otro ni rompe el enlace del APK. Las notas de la release son conjuntas (Android y Windows).

## Cómo funciona

### Origen `app://pliego/`

El proceso principal (`electron/main.cjs`) registra un esquema propio `app` con `protocol.registerSchemesAsPrivileged` (estándar, seguro, con `fetch`, `stream`, CORS y `supportFetchAPI`) y sirve `dist/` en `app://pliego/` con `protocol.handle`.

Se eligió este esquema, y no `file://`, porque `file://` no es un origen estándar ni seguro: ahí fallan `crypto.subtle` (necesario para el hash de los libros), IndexedDB con origen estable, los Web Workers de pdf.js y libarchive.js (wasm) y algunas peticiones `fetch`. Con `app://pliego/` todo funciona igual que en la web, con un origen estable que conserva la biblioteca entre arranques y actualizaciones.

- La web se compila con `npm run build:desktop` (`vite build --mode desktop`): `base` es `/` en lugar de `/Oraculo/`. GitHub Pages y el APK no cambian (siguen con `/Oraculo/` y `/` respectivamente).
- En Electron no se registra service worker: la app ya sirve todos sus archivos desde sus propios recursos. `registerServiceWorker.ts` lo omite si detecta el puente `PliegoDesktop`.
- En desarrollo (`npm run dev`) Electron carga el servidor de Vite con `PLIEGO_DEV_URL`; en producción carga `app://pliego/`.
- El servidor de `app://` solo lee dentro de `resources/web` (o `../dist` en desarrollo): rechaza rutas con `..`, hosts distintos de `pliego` y métodos que no sean GET/HEAD, y devuelve `index.html` para las rutas sin extensión (la app usa `HashRouter`, así que todas las pantallas viven tras `#`).

### Ventana y menú

- Título «Pliego» (no cambia al abrir un libro), ventana inicial de 1280×840, mínimo 960×640, icono de la app (`windows/build/icon.ico`, generado desde el icono maestro) y barra de título normal de Windows.
- Recuerda tamaño, posición y si estaba maximizada en `%APPDATA%\Pliego\window-state.json`; si la posición guardada ya no está en pantalla (por ejemplo, tras desconectar un monitor), vuelve a centrarla.
- Tema de la ventana acorde a la app: el preload observa `data-theme` y el proceso principal ajusta el color de fondo y `nativeTheme` (claro, sepia u oscuro).
- Una sola instancia: si se abre Pliego otra vez, se enfoca la ventana existente.
- Menú en español:
  - **Archivo**: «Importar libros…» (Ctrl+O, diálogo nativo con filtros de EPUB, PDF, TXT, MD, FB2, CBZ, CBR, DOCX y RTF) y «Salir».
  - **Edición**: Deshacer, Rehacer, Cortar, Copiar, Pegar, Seleccionar todo.
  - **Ver**: Recargar (Ctrl+R), Acercar, Alejar, Tamaño real, Pantalla completa y, solo en desarrollo o con `PLIEGO_DEVTOOLS=1`, Herramientas de desarrollo.
  - **Ayuda**: «Acerca de Pliego» con la versión y las de Electron, Chromium y Node.

### Importar desde el menú

«Archivo › Importar libros…» abre el diálogo nativo de Windows. El proceso principal lee los archivos elegidos y los envía al renderer por IPC (`pliego:import-files`); el preload los entrega con `window.PliegoDesktop.onImportFiles` y `src/desktop/DesktopImportBridge.tsx` abre el mismo diálogo «Añadir libros» con esos archivos, que pasan por el importador de siempre. Arrastrar y soltar y el botón «Añadir libros» funcionan igual que en la web.

### Puente `window.PliegoDesktop`

El preload (`electron/preload.cjs`) expone con `contextBridge` un puente mínimo; la app lo detecta con `isDesktopApp()` (`src/utils/env.ts`) y no necesita cambios específicos en cada pantalla:

| Función | Uso |
| --- | --- |
| `platform` | `win32` (o `darwin`/`linux`). |
| `saveFile(nombre, mime, base64)` | Abre el diálogo nativo «Guardar como» (por defecto en Descargas) y escribe el archivo. Lo usa `downloadBlob` para exportaciones (cuaderno, glosario, libros traducidos, copias), igual que el puente de Android. |
| `openExternal(url)` | Abre `http`, `https`, `mailto` o `tel` en el navegador o cliente del sistema. |
| `setTheme(tema)` | Comunica el tema activo para el fondo de la ventana y las barras del sistema. |
| `version()` | Versión de la app de escritorio. |
| `onImportFiles(callback)` | Recibe los archivos elegidos en «Archivo › Importar libros…». Devuelve una función para dejar de escuchar. |
| `setKeepScreenOn(activo)` | 0.15.0: mantiene la pantalla encendida mientras se lee. Envía `pliego:keep-screen-on` al proceso principal, que arranca o para un `powerSaveBlocker` de tipo `prevent-display-sleep`; se limpia al cerrar la ventana y en `before-quit`. |

Los enlaces externos de la interfaz se abren en el navegador del sistema (`setWindowOpenHandler`); la ventana no puede navegar a otras URLs (`will-navigate` lo bloquea y abre el enlace fuera). No se permiten `webview` ni ventanas nuevas dentro de Electron.

### Seguridad

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`.
- El preload solo expone las funciones de la tabla anterior; no hay acceso a Node ni a `ipcRenderer` desde la página.
- La CSP de `index.html` se mantiene igual que en la web.
- No hay claves, tokens ni secretos en el código: la clave de OpenRouter (si se usa) la guarda el usuario en Ajustes, en el almacenamiento local de la app.
- El proceso principal valida las rutas que sirve y los protocolos de los enlaces externos.

### Datos y persistencia

La biblioteca, los ajustes, las traducciones y las anotaciones viven en IndexedDB y `localStorage` dentro del `userData` de Electron: `%APPDATA%\Pliego` (por ejemplo `C:\Users\<usuario>\AppData\Roaming\Pliego`). Se conservan al cerrar, al actualizar y al desinstalar (el instalador no borra los datos). En desarrollo se puede cambiar la carpeta con la variable `PLIEGO_USER_DATA` (la usa la prueba automática para aislar cada ejecución).

## Prueba automática

`tests/e2e/desktop.py` arranca la app real (Electron con `--remote-debugging-port`, bajo `xvfb-run` si no hay pantalla) y se conecta con Playwright por CDP. Comprueba el puente `PliegoDesktop`, el contexto seguro, que no hay service worker, el título, la biblioteca vacía, la importación de los 9 formatos (EPUB, PDF, CBZ, CBR, TXT, MD, FB2, DOCX y RTF), los lectores EPUB, PDF y cómic, Ajustes › Información con los textos de Windows y la versión, que no hay errores de consola y que los libros siguen tras cerrar y volver a abrir. También genera las capturas `capturas/200-*` a `206-*`.

Requisitos: `npm run build:desktop`, `npm ci` en `windows/` y Playwright para Python (`pip install playwright`; no hace falta descargar navegadores porque usa el Chromium de Electron). En Linux, además, `xvfb-run`:

```bash
python3 tests/e2e/desktop.py
```

En Linux no se pueden generar los `.exe` de Windows (electron-builder necesita Wine para el instalador NSIS); la configuración se valida con `cd windows && npm run pack` o `npm run dist:linux`, que empaquetan la app para Linux con la misma configuración y los mismos recursos. La compilación real de Windows la hace GitHub Actions en `windows-latest`.

## Limitaciones conocidas

- **Sin firma de código**: los ejecutables no están firmados. La primera vez que se ejecutan, SmartScreen mostrará un aviso («Windows protegió tu PC»): hay que pulsar «Más información › Ejecutar de todas formas». No es un error de la app; desaparece si algún día se firma con un certificado de código.
- **Solo Windows x64**: no se genera versión para Windows ARM64 ni para 32 bits, ni instalador para macOS/Linux (Linux solo se usa para validar el empaquetado).
- **Sin actualización automática**: para actualizar se descarga e instala la nueva versión desde GitHub Releases; los datos se conservan. (La actualización automática de la 0.15.0 es de la PWA en el navegador; la app de escritorio no registra service worker.)
- **Voz y pantalla encendida (0.15.0)**: la lectura en voz alta usa la Web Speech API de Chromium (las voces instaladas en Windows, sin claves ni cuentas); depende de que el sistema tenga voces y de su calidad. `setKeepScreenOn` se apoya en `powerSaveBlocker` de Electron; la sintaxis de `main.cjs` y `preload.cjs` se comprobó con `node --check` y el contrato está cubierto por pruebas unitarias, pero la app de escritorio no se ha vuelto a arrancar en Electron para esta entrega ni se ha probado en un Windows real.
- **Sin diálogo «Compartir» del sistema**: en escritorio las exportaciones se guardan con «Guardar como» y los enlaces se abren en el navegador del sistema. Las funciones de Android específicas del móvil (barras del sistema, botón atrás físico, selector de archivos del WebView) no aplican.
- La app no se ha probado en un Windows real en este entorno de desarrollo (Linux): la verificación local cubre la web, el APK y la app Electron empaquetada en Linux; la compilación y ejecución en Windows queda a cargo de GitHub Actions y del usuario.

## Estructura

```
windows/
├─ package.json          # proyecto Node propio (electron, electron-builder) y configuración de empaquetado
├─ package-lock.json
├─ electron/
│  ├─ main.cjs           # proceso principal: app://pliego/, ventana, menú, IPC, estado de ventana
│  └─ preload.cjs        # puente window.PliegoDesktop (contextBridge)
├─ scripts/
│  ├─ dev.mjs            # npm run dev: Vite (modo escritorio) + Electron
│  └─ sync-version.mjs   # copia la versión de la raíz a windows/package.json
├─ build/
│  ├─ icon.ico           # icono de Windows (7 tamaños, de 16 a 256 px)
│  └─ icon.png           # icono para Linux / recursos
└─ README.md
```

Los iconos se generan con `scripts/generate-windows-icon.py` (en la raíz) a partir de `diseno/icono/pliego-icono-1024.png`. El código de escritorio de la web está en `src/desktop/DesktopImportBridge.tsx` y los cambios de entorno en `src/utils/env.ts`, `src/utils/download.ts`, `src/pwa/registerServiceWorker.ts` y `src/screens/settings/sections/InformacionSection.tsx`.
