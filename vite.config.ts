import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Pliego se publica como sitio estático en GitHub Pages:
 * https://alefthau.github.io/Oraculo/
 *
 * - `base` toma el subpath del repositorio (se puede cambiar con VITE_BASE).
 * - El enrutado usa HashRouter, así que no hacen falta reglas de reescritura
 *   en el servidor ni un 404.html especial: todas las rutas viven tras «#».
 */
const base = process.env.VITE_BASE ?? '/Oraculo/';
/** Fecha de compilación visible en Ajustes › Información. */
const buildDate = new Date().toISOString().slice(0, 10);

export default defineConfig({
  base,
  define: {
    __APP_BUILD__: JSON.stringify(`compilación del ${buildDate}`),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: null,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: base,
        name: 'Pliego — Biblioteca personal',
        short_name: 'Pliego',
        description:
          'Tu biblioteca digital personal: organiza tus libros, sigue tu lectura y, muy pronto, traduce y escucha.',
        lang: 'es',
        dir: 'ltr',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'any',
        background_color: '#F4EFE6',
        theme_color: '#1F5C55',
        categories: ['books', 'productivity', 'education'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: false,
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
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
});
