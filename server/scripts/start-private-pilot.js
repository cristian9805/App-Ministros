import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { privatePilotDatabase } from '../src/database.js';
import { createPilotFrontend } from '../src/pilot-frontend.js';

// Tailscale termina HTTPS y reenvía las solicitudes a este puerto de la misma PC.
const localHost = '127.0.0.1';
const port = 3010;

async function start() {
  const url = new URL(process.argv[2]);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.ts.net') ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Usa la dirección HTTPS .ts.net que muestra Tailscale Serve.');
  }

  const dist = new URL('../../client/dist/', import.meta.url);
  await access(new URL('index.html', dist)).catch(() => {
    throw new Error('Falta compilar el frontend. Ejecuta npm run pilot:build.');
  });

  // API y frontend comparten el mismo origen HTTPS en el navegador y usan la base del piloto.
  const app = createApp({
    database: privatePilotDatabase,
    secureCookies: true,
    publicOrigin: url.origin,
    serveFrontend: createPilotFrontend(fileURLToPath(dist)),
  });
  app.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? 'El puerto 3010 ya está en uso.' : error.message);
    process.exitCode = 1;
  });
  app.listen(port, localHost, () => {
    console.log(`Piloto listo en ${url.origin}`);
  });
}

start().catch((error) => {
  console.error(process.argv[2] ? error.message : 'Ejecuta npm run pilot:start -- <URL HTTPS de Tailscale>.');
  process.exitCode = 1;
});
