#!/usr/bin/env node
/**
 * Copia a `public/pdfjs/` los recursos que PDF.js necesita en tiempo de
 * ejecución: tablas de caracteres (cmaps), fuentes estándar, módulos wasm e
 * ICC. Se sirven como archivos estáticos junto a la app para que el lector
 * funcione sin conexión y sin depender de un CDN.
 *
 * Se ejecuta solo antes de `dev` y `build` (scripts `predev` y `prebuild`).
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'node_modules', 'pdfjs-dist');
const target = join(root, 'public', 'pdfjs');

const DIRECTORIES = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];
const FILES = ['LICENSE'];

if (!existsSync(source)) {
  console.error('[pdfjs] No se encontró node_modules/pdfjs-dist. Ejecuta «npm install» primero.');
  process.exit(1);
}

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });

let copied = 0;
let bytes = 0;
for (const name of DIRECTORIES) {
  const from = join(source, name);
  if (!existsSync(from)) continue;
  cpSync(from, join(target, name), { recursive: true });
  copied += 1;
  bytes += directorySize(from);
}
for (const name of FILES) {
  const from = join(source, name);
  if (!existsSync(from)) continue;
  cpSync(from, join(target, name));
  bytes += statSync(from).size;
}

function directorySize(directory) {
  let total = 0;
  for (const entry of readdirSafe(directory)) {
    const full = join(directory, entry);
    const info = statSync(full);
    total += info.isDirectory() ? directorySize(full) : info.size;
  }
  return total;
}

function readdirSafe(directory) {
  try {
    return readdirSync(directory);
  } catch {
    return [];
  }
}

console.log(`[pdfjs] Recursos copiados a public/pdfjs (${copied} carpetas, ${(bytes / 1024 / 1024).toFixed(1)} MB).`);
