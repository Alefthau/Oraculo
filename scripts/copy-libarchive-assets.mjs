#!/usr/bin/env node
/**
 * Copia a `public/libarchive/` los dos recursos que libarchive.js necesita en
 * tiempo de ejecución para abrir cómics CBR: el worker (que carga libarchive
 * compilado a WebAssembly) y el propio `libarchive.wasm`. El worker busca el
 * wasm junto a su propio archivo, así que deben servirse en la misma carpeta.
 *
 * Se ejecutan como archivos estáticos de la app (mismo origen, sin CDN), de
 * modo que el lector CBR funciona sin conexión y sin permisos de CSP extra.
 * Se ejecuta solo antes de `dev` y `build` (scripts `predev` y `prebuild`).
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'node_modules', 'libarchive.js', 'dist');
const target = join(root, 'public', 'libarchive');
const FILES = ['worker-bundle.js', 'libarchive.wasm'];
if (!existsSync(source)) {
  console.error('[libarchive] No se encontró node_modules/libarchive.js. Ejecuta «npm install» primero.');
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
let bytes = 0;
for (const name of FILES) {
  const from = join(source, name);
  if (!existsSync(from)) {
    console.error(`[libarchive] Falta ${from}`);
    process.exit(1);
  }
  copyFileSync(from, join(target, name));
  bytes += statSync(from).size;
}
console.log(`[libarchive] ${FILES.length} archivos copiados a public/libarchive (${(bytes / 1024).toFixed(1)} kB)`);
