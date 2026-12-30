import { fileURLToPath, URL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Pliego se publica como sitio estático en GitHub Pages:
 * https://alefthau.github.io/Oraculo/
 *
 * - `base` toma el subpath del repositorio (se puede cambiar con VITE_BASE).
 * - La app de escritorio (Electron, ver windows/) se compila con
 *   `vite build --mode desktop`: sirve dist/ desde el origen propio
 *   `app://pliego/`, así que ahí la base es '/'. El resto de compilaciones
 *   (GitHub Pages y APK, que pasan VITE_BASE=/) no cambian.
 * - El enrutado usa HashRouter, así que no hacen falta reglas de reescritura
 *   en el servidor ni un 404.html especial: todas las rutas viven tras «#».
 */
const desktopMode = process.env.PLIEGO_TARGET === 'desktop';
/** Fecha de compilación visible en Ajustes › Información. */
const buildDate = new Date().toISOString().slice(0, 10);

/**
 * En desarrollo (vite dev) el HMR y el preámbulo de React usan scripts en línea
 * y un WebSocket, así que la CSP estricta de producción rompería la app. En la
 * compilación la política se conserva tal cual está en index.html.
 */
function stripCspInDev(): Plugin {
  return {
    name: 'pliego-strip-csp-dev',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(/<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>\s*/i, '');
    },
  };
}

export default defineConfig(({ mode }) => {
  const desktop = desktopMode || mode === 'desktop';
  const base = process.env.VITE_BASE ?? (desktop ? '/' : '/Oraculo/');
  return {
    base,
    define: {
      __APP_BUILD__: JSON.stringify(`compilación del ${buildDate}`),
    },
    plugins: [
    react(),
    stripCspInDev(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: base,
        name: 'Pliego — Biblioteca personal',
        short_name: 'Pliego',
        description:
          'Tu biblioteca digital personal: organiza tus libros, sigue tu lectura, traduce y escucha en voz alta.',
        lang: 'es',
        dir: 'ltr',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'any',
        background_color: '#F4EFE6',
        theme_color: '#1E5B54',
        categories: ['books', 'productivity', 'education'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,webmanifest,wasm}'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        // Los recursos de PDF.js (cmaps, fuentes estándar, wasm) no entran en la
        // instalación inicial para no inflar la caché: se guardan la primera vez
        // que se abre un PDF y quedan disponibles sin conexión.
        runtimeCaching: [
          {
            // Las APIs de la nube (Google Drive, Box, OAuth) nunca se guardan en caché:
            // los tokens y los listados cambian y no deben quedar en el dispositivo.
            urlPattern: ({ url }) =>
              /(^|\.)(googleapis\.com|accounts\.google\.com|box\.com)$/.test(url.hostname),
            handler: 'NetworkOnly',
            method: 'GET',
          },
          {
            urlPattern: ({ url }) => url.pathname.includes('/pdfjs/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'pdfjs-assets',
              expiration: { maxEntries: 160, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
    ],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    build: {
      target: 'es2022',
      sourcemap: false,
      chunkSizeWarningLimit: 900,
    },
  };
});
