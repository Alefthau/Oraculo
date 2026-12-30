'use strict';

/**
 * Preload de Pliego para Windows.
 *
 * Con contextIsolation y sandbox activados, este es el único puente entre la
 * web y el sistema. Expone `window.PliegoDesktop` (mismo papel que
 * `window.PliegoAndroid` en el APK):
 *   - saveFile: guarda una exportación con el diálogo nativo.
 *   - openExternal: abre enlaces http(s)/mailto/tel fuera de la app.
 *   - oauthWindow: abre la ventana aislada de inicio de sesión (Google Drive y Box).
 *   - setTheme: comunica el tema activo a la ventana.
 *   - setKeepScreenOn: mantiene la pantalla encendida mientras se lee.
 *   - version: versión de la app de escritorio.
 *   - onImportFiles: recibe los archivos elegidos en Archivo › Importar libros…
 *   - pickFolder, readFolderFile, writeFolderFile, deleteFolderFile: revisión
 *     y orden de una carpeta del dispositivo (Herramientas › Revisar una carpeta).
 */

const { contextBridge, ipcRenderer } = require('electron');

const importListeners = new Set();

ipcRenderer.on('pliego:import-files', (_event, files) => {
  const list = Array.isArray(files) ? files : [];
  for (const listener of importListeners) {
    try {
      listener(list);
    } catch (error) {
      console.error('[Pliego] Error al entregar los archivos importados:', error);
    }
  }
});

contextBridge.exposeInMainWorld('PliegoDesktop', {
  platform: process.platform,
  saveFile: (name, mime, base64) =>
    ipcRenderer.invoke('pliego:save-file', {
      name: String(name || 'archivo'),
      mime: String(mime || ''),
      base64: String(base64 || ''),
    }),
  openExternal: (url) => ipcRenderer.invoke('pliego:open-external', String(url || '')),
  oauthWindow: (request) =>
    ipcRenderer.invoke('pliego:oauth-window', {
      url: String((request && request.url) || ''),
      redirectPrefix: String((request && request.redirectPrefix) || ''),
      title: String((request && request.title) || 'Iniciar sesión'),
    }),
  setTheme: (theme) => ipcRenderer.send('pliego:theme', String(theme || 'light')),
  setKeepScreenOn: (on) => ipcRenderer.send('pliego:keep-screen-on', Boolean(on)),
  version: () => ipcRenderer.invoke('pliego:version'),
  onImportFiles: (callback) => {
    if (typeof callback !== 'function') return () => {};
    importListeners.add(callback);
    return () => {
      importListeners.delete(callback);
    };
  },
  pickFolder: () => ipcRenderer.invoke('pliego:folder-pick'),
  readFolderFile: (index) => ipcRenderer.invoke('pliego:folder-read', Number(index)),
  writeFolderFile: (index, data) => ipcRenderer.invoke('pliego:folder-write', Number(index), data),
  deleteFolderFile: (index) => ipcRenderer.invoke('pliego:folder-delete', Number(index)),
});

/** Comunica a la ventana el tema de la app (claro, sepia u oscuro). */
function reportTheme() {
  try {
    const theme = document.documentElement.getAttribute('data-theme') || 'light';
    ipcRenderer.send('pliego:theme', theme);
  } catch {
    /* Si el DOM aún no está listo, se reintenta en DOMContentLoaded. */
  }
}

window.addEventListener('DOMContentLoaded', () => {
  reportTheme();
  try {
    const observer = new MutationObserver(reportTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  } catch {
    /* Sin MutationObserver el tema inicial ya se ha comunicado. */
  }
});
