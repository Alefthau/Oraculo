#!/usr/bin/env node
/**
 * Servidor de vista previa para la compilación de producción de Pliego.
 *
 * Reproduce el comportamiento de GitHub Pages en el subpath `/Oraculo/`:
 *   - sirve `dist/` bajo `/Oraculo/` (el mismo `base` que usa Vite);
 *   - redirige `/` a `/Oraculo/`;
 *   - devuelve `index.html` para rutas desconocidas dentro del subpath (la app
 *     usa enrutado hash, así que esto solo es una red de seguridad);
 *   - aplica tipos MIME correctos y evita la caché del service worker y del
 *     manifest para que cada compilación se vea al instante.
 *
 * Uso: node scripts/preview-server.mjs   (PORT=4173 HOST=0.0.0.0 por defecto)
 */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(ROOT, 'dist');
const BASE = (process.env.BASE_PATH ?? '/Oraculo/').replace(/\/?$/, '/');
const PORT = Number(process.env.PORT ?? 4173);
const HOST = process.env.HOST ?? '0.0.0.0';

const MIME = {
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
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

function resolveFile(urlPath) {
  // urlPath ya viene sin el prefijo BASE y decodificado.
  const relative = normalize(urlPath).replace(/^([/\\])+/, '');
  const candidate = resolve(DIST, relative);
  if (candidate !== DIST && !candidate.startsWith(DIST + sep)) return null;
  return candidate;
}

const server = createServer((req, res) => {
  if (!req.url) return send(res, 400, 'Petición inválida');
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método no permitido', { Allow: 'GET, HEAD' });

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    return send(res, 400, 'URL inválida');
  }

  if (pathname === '/' || pathname === '/index.html') {
    res.writeHead(302, { Location: BASE, 'Cache-Control': 'no-store' });
    return res.end();
  }
  if (pathname === BASE.slice(0, -1)) {
    res.writeHead(301, { Location: BASE, 'Cache-Control': 'no-store' });
    return res.end();
  }
  if (!pathname.startsWith(BASE)) {
    return send(res, 404, `Pliego se sirve en ${BASE} (no en ${pathname}).`);
  }

  let filePath = resolveFile(pathname.slice(BASE.length));
  if (!filePath) return send(res, 403, 'Ruta no permitida');

  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    if (!pathname.endsWith('/')) {
      res.writeHead(301, { Location: `${pathname}/`, 'Cache-Control': 'no-store' });
      return res.end();
    }
    filePath = join(filePath, 'index.html');
  }

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    const ext = extname(filePath);
    // Recursos con extensión que no existen: 404 real. Rutas de navegación: index.html.
    if (ext && ext !== '.html') return send(res, 404, 'No encontrado');
    filePath = join(DIST, 'index.html');
  }

  const stat = statSync(filePath);
  const ext = extname(filePath).toLowerCase();
  const name = filePath.split(sep).pop() ?? '';
  const noCache = name === 'sw.js' || name === 'manifest.webmanifest' || ext === '.html' || name.startsWith('workbox-');
  const headers = {
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': noCache ? 'no-cache' : 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  };
  if (name === 'sw.js') headers['Service-Worker-Allowed'] = BASE;

  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  createReadStream(filePath).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`Pliego (vista previa) en http://localhost:${PORT}${BASE}`);
  console.log(`Sirviendo ${DIST} en ${HOST}:${PORT} bajo ${BASE}`);
});
