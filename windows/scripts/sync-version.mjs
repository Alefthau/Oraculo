#!/usr/bin/env node
/**
 * Copia la versión de package.json raíz a windows/package.json (y a su
 * package-lock.json si existe) para que electron-builder genere
 * Pliego-Setup-<versión>.exe y Pliego-<versión>-portable.exe con la misma
 * versión que el APK y la web.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const windowsDir = path.resolve(here, '..');
const rootPackagePath = path.resolve(windowsDir, '..', 'package.json');
const windowsPackagePath = path.join(windowsDir, 'package.json');
const lockPath = path.join(windowsDir, 'package-lock.json');

const version = JSON.parse(readFileSync(rootPackagePath, 'utf8')).version;
if (!version) {
  console.error('[Pliego] package.json raíz no tiene versión.');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(windowsPackagePath, 'utf8'));
if (pkg.version !== version) {
  pkg.version = version;
  writeFileSync(windowsPackagePath, `${JSON.stringify(pkg, null, 2)}\n`);
  console.log(`[Pliego] windows/package.json → ${version}`);
} else {
  console.log(`[Pliego] windows/package.json ya está en ${version}`);
}

if (existsSync(lockPath)) {
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  let changed = false;
  if (lock.version !== version) {
    lock.version = version;
    changed = true;
  }
  if (lock.packages && lock.packages[''] && lock.packages[''].version !== version) {
    lock.packages[''].version = version;
    changed = true;
  }
  if (changed) {
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    console.log(`[Pliego] windows/package-lock.json → ${version}`);
  }
}
