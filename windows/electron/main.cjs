'use strict';

/**
 * Proceso principal de Pliego para Windows (Electron).
 *
 * - Sirve el build de Vite (dist/, copiado a resources/web al empaquetar) desde
 *   el esquema propio `app://pliego/`: origen estándar y seguro, con fetch,
 *   streaming y CORS, para que IndexedDB, los Web Workers (PDF.js y
 *   libarchive.js) y las descargas funcionen igual que en la web.
 * - En desarrollo (npm run dev) carga el servidor de Vite con PLIEGO_DEV_URL.
 * - contextIsolation activado, nodeIntegration desactivado y sandbox: el
 *   renderer solo habla con el sistema a través del preload mínimo
 *   (electron/preload.cjs → window.PliegoDesktop).
 */

const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, powerSaveBlocker, protocol, shell, screen } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');

const APP_SCHEME = 'app';
const APP_HOST = 'pliego';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const DEV_URL = process.env.PLIEGO_DEV_URL || '';
/** Límite prudente para archivos elegidos desde el menú (512 MB). */
const MAX_IMPORT_BYTES = 512 * 1024 * 1024;

// Nombre estable de la app (carpeta de datos: %APPDATA%/Pliego en Windows).
app.setName('Pliego');
// Permite usar una carpeta de datos distinta en pruebas o instalaciones portables.
if (process.env.PLIEGO_USER_DATA) {
  try {
    app.setPath('userData', path.resolve(process.env.PLIEGO_USER_DATA));
  } catch (error) {
    console.warn('[Pliego] No se pudo fijar la carpeta de datos:', error);
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream',
  '.icc': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttc': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.epub': 'application/epub+zip',
  '.pdf': 'application/pdf',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.fb2': 'application/x-fictionbook+xml',
  '.cbz': 'application/vnd.comicbook+zip',
  '.cbr': 'application/vnd.comicbook-rar',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.rtf': 'application/rtf',
};

/** Extensiones que se pueden importar desde el menú Archivo. */
const IMPORT_EXTENSIONS = ['epub', 'pdf', 'txt', 'md', 'markdown', 'fb2', 'cbz', 'cbr', 'docx', 'rtf'];

// Debe llamarse antes de app.whenReady(): el esquema se registra como estándar
// y seguro para tener origen propio (IndexedDB, workers, fetch, CSP 'self').
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

function mimeFor(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

/** Carpeta con la web compilada: resources/web empaquetada o ../dist en desarrollo. */
function webRoot() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'web');
  return path.resolve(__dirname, '..', '..', 'dist');
}

function textResponse(status, message) {
  return new Response(message, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

/** Sirve dist/ bajo app://pliego/ sin salir nunca de la carpeta de la web. */
async function handleAppRequest(request) {
  try {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return textResponse(404, 'No encontrado');
    if (request.method !== 'GET' && request.method !== 'HEAD') return textResponse(405, 'Método no permitido');

    let relative = decodeURIComponent(url.pathname);
    if (relative === '' || relative === '/') relative = '/index.html';
    const root = webRoot();
    let filePath = path.normalize(path.join(root, relative));
    if (filePath !== root && !filePath.startsWith(root + path.sep)) return textResponse(404, 'No encontrado');

    let info = null;
    try {
      info = await fsp.stat(filePath);
    } catch {
      info = null;
    }
    if (!info || !info.isFile()) {
      // Las rutas de la app viven tras «#» (HashRouter); si falta un archivo sin
      // extensión se devuelve index.html y el resto se considera 404.
      if (path.extname(relative) !== '') return textResponse(404, 'No encontrado');
      filePath = path.join(root, 'index.html');
      try {
        info = await fsp.stat(filePath);
      } catch {
        return textResponse(404, 'No se encontró la web compilada (dist/index.html).');
      }
    }

    const headers = {
      'content-type': mimeFor(filePath),
      'content-length': String(info.size),
      'cache-control': 'no-cache',
    };
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
    const stream = Readable.toWeb(fs.createReadStream(filePath));
    return new Response(stream, { status: 200, headers });
  } catch (error) {
    console.error('[Pliego] Error sirviendo app://pliego:', error);
    return textResponse(500, 'Error interno');
  }
}

/** Estado de la ventana (tamaño, posición y maximizada) en userData. */
function windowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  try {
    const raw = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
    if (!raw || typeof raw !== 'object') return {};
    const state = {};
    if (Number.isFinite(raw.width) && Number.isFinite(raw.height)) {
      state.width = Math.max(960, Math.round(raw.width));
      state.height = Math.max(640, Math.round(raw.height));
    }
    if (Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
      state.x = Math.round(raw.x);
      state.y = Math.round(raw.y);
    }
    if (raw.maximized === true) state.maximized = true;
    return state;
  } catch {
    return {};
  }
}

/** Descarta una posición que ya no cabe en ninguna pantalla conectada. */
function visibleOnSomeDisplay(state) {
  if (!Number.isFinite(state.x) || !Number.isFinite(state.y)) return false;
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    return (
      state.x + 120 > area.x &&
      state.x < area.x + area.width - 120 &&
      state.y + 80 > area.y &&
      state.y < area.y + area.height - 80
    );
  });
}

function saveWindowState(win) {
  try {
    const bounds = win.getNormalBounds();
    const data = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      maximized: win.isMaximized(),
    };
    fs.mkdirSync(path.dirname(windowStateFile()), { recursive: true });
    fs.writeFileSync(windowStateFile(), JSON.stringify(data, null, 2));
  } catch (error) {
    console.warn('[Pliego] No se pudo guardar el estado de la ventana:', error);
  }
}

function isExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:' || parsed.protocol === 'tel:';
  } catch {
    return false;
  }
}

function openExternalSafe(rawUrl) {
  if (!isExternalUrl(rawUrl)) return Promise.resolve(false);
  try {
    return shell.openExternal(rawUrl).then(() => true, () => false);
  } catch {
    return Promise.resolve(false);
  }
}

function safeFileName(name) {
  const base = path.basename(String(name || 'archivo')).replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim();
  return base && base !== '.' && base !== '..' ? base : 'archivo';
}

let mainWindow = null;
let isQuitting = false;
/** Bloqueo de suspensión de pantalla mientras se lee (prevent-display-sleep). */
let keepScreenBlockerId = null;
function setKeepScreenOn(on) {
  try {
    if (on) {
      if (keepScreenBlockerId === null || !powerSaveBlocker.isStarted(keepScreenBlockerId)) {
        keepScreenBlockerId = powerSaveBlocker.start('prevent-display-sleep');
      }
      return;
    }
    if (keepScreenBlockerId !== null) {
      if (powerSaveBlocker.isStarted(keepScreenBlockerId)) powerSaveBlocker.stop(keepScreenBlockerId);
      keepScreenBlockerId = null;
    }
  } catch (error) {
    console.warn('[Pliego] No se pudo cambiar el estado de la pantalla:', error);
  }
}

function createWindow() {
  const state = loadWindowState();
  const options = {
    width: state.width || 1280,
    height: state.height || 840,
    minWidth: 960,
    minHeight: 640,
    title: 'Pliego',
    show: false,
    backgroundColor: '#F4EFE6',
    autoHideMenuBar: false,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true,
    },
  };
  if (visibleOnSomeDisplay(state)) {
    options.x = state.x;
    options.y = state.y;
  }

  const win = new BrowserWindow(options);
  mainWindow = win;
  // La barra de título muestra siempre «Pliego», no el <title> de la web.
  win.webContents.on('page-title-updated', (event) => {
    event.preventDefault();
    win.setTitle('Pliego');
  });

  win.once('ready-to-show', () => {
    if (state.maximized) win.maximize();
    win.show();
  });

  // Enlaces externos: siempre en el navegador del sistema, nunca en la app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void openExternalSafe(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, targetUrl) => {
    let allowedOrigin = APP_ORIGIN;
    try {
      allowedOrigin = DEV_URL ? new URL(DEV_URL).origin : APP_ORIGIN;
    } catch {
      allowedOrigin = APP_ORIGIN;
    }
    let targetOrigin = '';
    try {
      targetOrigin = new URL(targetUrl).origin;
    } catch {
      targetOrigin = '';
    }
    if (targetOrigin !== allowedOrigin) {
      event.preventDefault();
      void openExternalSafe(targetUrl);
    }
  });
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());

  win.on('close', () => saveWindowState(win));
  win.on('closed', () => {
    // Si la ventana que leía se cierra, la pantalla puede volver a apagarse.
    setKeepScreenOn(false);
    if (mainWindow === win) mainWindow = null;
  });

  if (DEV_URL) {
    void win.loadURL(DEV_URL);
  } else {
    void win.loadURL(`${APP_ORIGIN}/`);
  }
  return win;
}

/** Diálogo nativo «Importar libros»: lee los archivos y los entrega al renderer. */
async function importBooksFromMenu(win) {
  if (!win || win.isDestroyed()) return;
  const result = await dialog.showOpenDialog(win, {
    title: 'Importar libros',
    buttonLabel: 'Importar',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Libros y cómics de Pliego', extensions: IMPORT_EXTENSIONS },
      { name: 'Todos los archivos', extensions: ['*'] },
    ],
  });
  if (result.canceled || result.filePaths.length === 0) return;
  const files = [];
  for (const filePath of result.filePaths) {
    try {
      const info = await fsp.stat(filePath);
      if (!info.isFile()) continue;
      if (info.size > MAX_IMPORT_BYTES) {
        console.warn(`[Pliego] Se omite ${filePath}: supera los ${MAX_IMPORT_BYTES} bytes.`);
        continue;
      }
      const data = await fsp.readFile(filePath);
      files.push({
        name: path.basename(filePath),
        type: mimeFor(filePath),
        lastModified: Math.round(info.mtimeMs),
        data,
      });
    } catch (error) {
      console.error(`[Pliego] No se pudo leer ${filePath}:`, error);
    }
  }
  if (files.length > 0 && !win.isDestroyed()) {
    win.webContents.send('pliego:import-files', files);
  }
}

function showAboutDialog(win) {
  const options = {
    type: 'info',
    title: 'Acerca de Pliego',
    message: `Pliego ${app.getVersion()}`,
    detail: [
      'Biblioteca personal, lector y traducción de libros.',
      '',
      `Electron ${process.versions.electron}`,
      `Chromium ${process.versions.chrome}`,
      `Node.js ${process.versions.node}`,
    ].join('\n'),
    buttons: ['Aceptar'],
    noLink: true,
  };
  if (win && !win.isDestroyed()) void dialog.showMessageBox(win, options);
  else void dialog.showMessageBox(options);
}

function buildMenu(win) {
  const showDevTools = !app.isPackaged || process.env.PLIEGO_DEVTOOLS === '1';
  const template = [
    {
      label: 'Archivo',
      submenu: [
        {
          label: 'Importar libros…',
          accelerator: 'CmdOrCtrl+O',
          click: () => void importBooksFromMenu(win),
        },
        { type: 'separator' },
        { label: 'Salir', role: 'quit' },
      ],
    },
    {
      label: 'Edición',
      submenu: [
        { label: 'Deshacer', role: 'undo' },
        { label: 'Rehacer', role: 'redo' },
        { type: 'separator' },
        { label: 'Cortar', role: 'cut' },
        { label: 'Copiar', role: 'copy' },
        { label: 'Pegar', role: 'paste' },
        { label: 'Seleccionar todo', role: 'selectAll' },
      ],
    },
    {
      label: 'Ver',
      submenu: [
        { label: 'Recargar', accelerator: 'CmdOrCtrl+R', click: () => win.webContents.reload() },
        { type: 'separator' },
        { label: 'Acercar', role: 'zoomIn' },
        { label: 'Alejar', role: 'zoomOut' },
        { label: 'Tamaño real', role: 'resetZoom' },
        { type: 'separator' },
        { label: 'Pantalla completa', role: 'togglefullscreen' },
        ...(showDevTools
          ? [
              { type: 'separator' },
              {
                label: 'Herramientas de desarrollo',
                accelerator: 'CmdOrCtrl+Shift+I',
                click: () => win.webContents.toggleDevTools(),
              },
            ]
          : []),
      ],
    },
    {
      label: 'Ayuda',
      submenu: [
        { label: 'Acerca de Pliego', click: () => showAboutDialog(win) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  ipcMain.handle('pliego:save-file', async (event, payload) => {
    try {
      const name = safeFileName(payload && payload.name);
      const base64 = payload && typeof payload.base64 === 'string' ? payload.base64 : '';
      const data = Buffer.from(base64, 'base64');
      const win = BrowserWindow.fromWebContents(event.sender);
      const options = {
        title: 'Guardar archivo',
        defaultPath: path.join(app.getPath('downloads'), name),
        buttonLabel: 'Guardar',
      };
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return '';
      await fsp.writeFile(result.filePath, data);
      return result.filePath;
    } catch (error) {
      console.error('[Pliego] No se pudo guardar el archivo:', error);
      return '';
    }
  });

  // Ventana de inicio de sesión OAuth (Google Drive y Box). Solo se permite abrir
  // los dominios oficiales de autorización; cuando la ventana navega a la URL de
  // retorno de Pliego se captura esa URL, se cierra la ventana y se devuelve al
  // renderer, que canjea el código o lee el token. Nunca se exponen las cookies.
  ipcMain.handle('pliego:oauth-window', async (event, payload) => {
    const url = payload && typeof payload.url === 'string' ? payload.url : '';
    const redirectPrefix = payload && typeof payload.redirectPrefix === 'string' ? payload.redirectPrefix : '';
    const title = payload && typeof payload.title === 'string' && payload.title ? payload.title : 'Iniciar sesión';
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return { error: 'La dirección de inicio de sesión no es válida.' };
    }
    const allowedHosts = new Set(['accounts.google.com', 'account.box.com']);
    if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.hostname)) {
      return { error: 'El proveedor de inicio de sesión no está permitido.' };
    }
    // El retorno puede ser la raíz de Pliego (Box) o su página de callback (Google).
    if (typeof redirectPrefix !== 'string' || !/^https:\/\/alefthau\.github\.io\/Oraculo\/(?:[A-Za-z0-9._-]+\.html)?$/.test(redirectPrefix)) {
      return { error: 'La dirección de retorno no está permitida.' };
    }
    const parent = BrowserWindow.fromWebContents(event.sender);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          if (!authWin.isDestroyed()) authWin.destroy();
        } catch {
          /* La ventana ya estaba cerrada. */
        }
        resolve(result);
      };
      const authWin = new BrowserWindow({
        parent: parent || undefined,
        modal: Boolean(parent),
        width: 520,
        height: 720,
        title,
        autoHideMenuBar: true,
        minimizable: false,
        maximizable: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          partition: 'persist:pliego-oauth',
        },
      });
      const timer = setTimeout(() => finish({ error: 'La ventana de inicio de sesión ha caducado. Inténtalo de nuevo.' }), 5 * 60 * 1000);
      try {
        const ua = authWin.webContents.getUserAgent().replace(/\sElectron\/[^\s]+/g, '').replace(/\spliego-desktop\/[^\s]+/gi, '');
        authWin.webContents.setUserAgent(ua);
      } catch {
        /* Si no se puede ajustar el agente de usuario se sigue con el de serie. */
      }
      const check = (targetUrl) => {
        if (typeof targetUrl === 'string' && targetUrl.startsWith(redirectPrefix)) {
          finish({ redirectUrl: targetUrl });
          return true;
        }
        return false;
      };
      authWin.webContents.on('will-redirect', (e, targetUrl) => {
        if (check(targetUrl)) e.preventDefault();
      });
      authWin.webContents.on('will-navigate', (e, targetUrl) => {
        if (check(targetUrl)) e.preventDefault();
      });
      authWin.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
        if (typeof popupUrl === 'string' && /^https:\/\/([a-z0-9-]+\.)*(google\.com|googleusercontent\.com|box\.com)\//.test(popupUrl)) {
          authWin.loadURL(popupUrl).catch(() => {});
        }
        return { action: 'deny' };
      });
      authWin.on('closed', () => finish({ cancelled: true }));
      authWin.loadURL(url).catch((error) => {
        finish({ error: `No se pudo abrir la página de inicio de sesión: ${error && error.message ? error.message : 'error de red'}` });
      });
    });
  });
  ipcMain.handle('pliego:open-external', (_event, rawUrl) => openExternalSafe(String(rawUrl)));

  ipcMain.handle('pliego:version', () => app.getVersion());

  ipcMain.on('pliego:theme', (event, theme) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    const value = theme === 'dark' || theme === 'sepia' ? theme : 'light';
    const background = value === 'dark' ? '#111413' : value === 'sepia' ? '#EFE2CB' : '#F4EFE6';
    win.setBackgroundColor(background);
    nativeTheme.themeSource = value === 'dark' ? 'dark' : 'light';
  });

  // Ajustes de lectura › Mantener la pantalla encendida mientras se lee.
  ipcMain.on('pliego:keep-screen-on', (_event, on) => {
    setKeepScreenOn(Boolean(on));
  });

  // Herramientas › Revisar una carpeta del dispositivo (sin importarla).
  ipcMain.handle('pliego:folder-pick', async (event) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender);
      const options = {
        title: 'Elegir una carpeta para revisar',
        buttonLabel: 'Elegir carpeta',
        properties: ['openDirectory'],
      };
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) return null;
      return await openDeviceFolder(result.filePaths[0]);
    } catch (error) {
      console.error('[Pliego] No se pudo abrir la carpeta elegida:', error);
      return null;
    }
  });
  ipcMain.handle('pliego:folder-read', async (_event, index) => {
    const entry = deviceFolderEntry(index);
    const data = await fsp.readFile(entry.fullPath);
    return new Uint8Array(data);
  });
  ipcMain.handle('pliego:folder-write', async (_event, index, data) => {
    try {
      const entry = deviceFolderEntry(index);
      const bytes = Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(data || []));
      const backup = await backupDeviceFile(entry);
      const tempPath = path.join(path.dirname(entry.fullPath), `.${entry.name}.pliego-tmp`);
      await fsp.writeFile(tempPath, bytes);
      try {
        await fsp.rename(tempPath, entry.fullPath);
      } catch (error) {
        try {
          await fsp.unlink(tempPath);
        } catch {
          /* Nada que hacer. */
        }
        throw error;
      }
      return { ok: true, backup };
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : 'No se pudo escribir el archivo.' };
    }
  });
  ipcMain.handle('pliego:folder-delete', async (_event, index) => {
    try {
      const entry = deviceFolderEntry(index);
      try {
        await shell.trashItem(entry.fullPath);
      } catch {
        await fsp.unlink(entry.fullPath);
      }
      entry.deleted = true;
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : 'No se pudo borrar el archivo.' };
    }
  });
}

/* ---------- carpeta del dispositivo elegida para revisar (solo lectura/escritura dentro de ella) ---------- */

/** Última carpeta elegida en Herramientas › Revisar una carpeta. */
let deviceFolder = null;

function isInsideFolder(root, target) {
  const relative = path.relative(root, target);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** Lista recursiva de archivos de una carpeta (oculta ocultos y copias temporales de Pliego). */
async function listDeviceFolder(root) {
  const files = [];
  const walk = async (dir, relativeDir, depth) => {
    if (depth > 16 || files.length >= 20000) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.name === '__MACOSX' || entry.name === 'Thumbs.db' || entry.name === 'desktop.ini') continue;
      const lower = entry.name.toLowerCase();
      if (lower.endsWith('.pliego-bak') || lower.endsWith('.pliego-tmp')) continue;
      const fullPath = path.join(dir, entry.name);
      const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(fullPath, relativePath, depth + 1);
      } else if (entry.isFile()) {
        try {
          const info = await fsp.stat(fullPath);
          files.push({ index: files.length, path: relativePath, name: entry.name, size: info.size });
        } catch {
          /* Si desaparece mientras se lista, se omite. */
        }
      }
    }
  };
  await walk(root, '', 0);
  return files;
}

async function openDeviceFolder(root) {
  const resolved = path.resolve(root);
  const files = await listDeviceFolder(resolved);
  deviceFolder = {
    root: resolved,
    name: path.basename(resolved) || resolved,
    files: files.map((file) => ({ ...file, fullPath: path.join(resolved, file.path), deleted: false })),
  };
  return { name: deviceFolder.name, path: deviceFolder.root, files };
}

function deviceFolderEntry(index) {
  if (!deviceFolder) throw new Error('Elige primero una carpeta.');
  const entry = deviceFolder.files[Number(index)];
  if (!entry || entry.deleted) throw new Error('El archivo ya no está en la carpeta elegida.');
  if (!isInsideFolder(deviceFolder.root, entry.fullPath)) throw new Error('El archivo no pertenece a la carpeta elegida.');
  return entry;
}

/** Copia `<nombre>.pliego-bak` junto al archivo antes de reescribirlo. */
async function backupDeviceFile(entry) {
  const backupName = `${entry.name}.pliego-bak`;
  const backupPath = path.join(path.dirname(entry.fullPath), backupName);
  await fsp.copyFile(entry.fullPath, backupPath);
  const dir = path.dirname(entry.path);
  return dir && dir !== '.' ? `${dir}/${backupName}` : backupName;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    protocol.handle(APP_SCHEME, handleAppRequest);
    registerIpc();
    const win = createWindow();
    buildMenu(win);
  });

  app.on('before-quit', () => {
    isQuitting = true;
    setKeepScreenOn(false);
    if (mainWindow && !mainWindow.isDestroyed()) saveWindowState(mainWindow);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      const win = createWindow();
      buildMenu(win);
    }
  });
}

module.exports = { isQuitting };
