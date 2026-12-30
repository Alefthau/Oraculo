#!/usr/bin/env node
/**
 * Desarrollo de la app de escritorio: arranca Vite (modo desktop, base '/') en
 * el proyecto raíz, espera a que responda y abre Electron apuntando a ese
 * servidor con PLIEGO_DEV_URL. Al cerrar Electron se detiene Vite.
 *
 * Uso: npm run dev   (desde windows/)
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

const here = path.dirname(fileURLToPath(import.meta.url));
const windowsDir = path.resolve(here, '..');
const rootDir = path.resolve(windowsDir, '..');
const port = process.env.PLIEGO_DEV_PORT || '5173';
const url = `http://localhost:${port}/`;
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const vite = spawn(npm, ['run', 'dev', '--', '--mode', 'desktop', '--port', port, '--strictPort'], {
  cwd: rootDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

let electron = null;
let finished = false;

function stop(exitCode) {
  if (finished) return;
  finished = true;
  if (electron && !electron.killed) electron.kill();
  if (vite && !vite.killed) vite.kill();
  process.exitCode = exitCode;
  setTimeout(() => process.exit(exitCode), 150);
}

vite.on('exit', (code) => {
  if (!finished && !electron) {
    console.error(`[Pliego] Vite se cerró antes de tiempo (código ${code ?? 1}).`);
    stop(code ?? 1);
  }
});

async function waitForServer(timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url, { method: 'GET' });
      if (response.ok || response.status < 500) return true;
    } catch {
      /* Vite aún está arrancando. */
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
}

const ready = await waitForServer();
if (!ready) {
  console.error(`[Pliego] Vite no respondió en ${url}.`);
  stop(1);
} else {
  console.log(`[Pliego] Vite listo en ${url}. Abriendo Electron…`);
  electron = spawn(electronPath, ['.'], {
    cwd: windowsDir,
    stdio: 'inherit',
    env: { ...process.env, PLIEGO_DEV_URL: url },
  });
  electron.on('exit', (code) => stop(code ?? 0));
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => stop(0));
}
