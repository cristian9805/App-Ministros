// Entrega el cliente compilado en el piloto. En desarrollo lo hace Vite y en Ubuntu, Nginx.
// Los archivos de assets llevan un hash en el nombre y se guardan un año. Los demás se consultan siempre.

import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.png', 'image/png'],
]);

const installFiles = new Set([
  '/manifest.webmanifest',
  '/sw.js',
  '/apple-touch-icon.png',
  '/icons/ministros-180.png',
  '/icons/ministros-192.png',
  '/icons/ministros-512.png',
  '/icons/ministros-notification.png',
]);

export function createPilotFrontend(directory) {
  // Lista acotada de rutas públicas: solo el frontend compilado y los archivos de instalación.
  return async function serveFrontend(method, path, response) {
    if (method !== 'GET' && method !== 'HEAD') return false;
    const index = path === '/' || path === '/index.html';
    const asset = /^\/assets\/[\w.-]+\.(js|css)$/.test(path);
    if (!index && !asset && !installFiles.has(path)) return false;

    // Safari también puede buscar el icono de inicio en la raíz.
    const filename = index ? 'index.html' : path === '/apple-touch-icon.png' ? 'icons/ministros-180.png' : path.slice(1);
    let content;
    try {
      content = await readFile(join(directory, filename));
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }

    response.writeHead(200, {
      'Content-Type': contentTypes.get(extname(filename)),
      'Content-Length': content.length,
      'Cache-Control': asset ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(method === 'HEAD' ? undefined : content);
    return true;
  };
}
