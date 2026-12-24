// Abre la app del piloto con su propia base, el cliente compilado y Firebase, si hay una llave.
// Recibe la dirección HTTPS de Tailscale. run-background.js lo ejecuta como proceso hijo.

import { existsSync, rmSync } from 'node:fs';
import { access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { privatePilotDatabase } from '../src/database.js';
import { createFirestore, readFirebaseKey } from '../src/firestore.js';
import { createPilotFrontend } from '../src/pilot-frontend.js';

// Tailscale termina HTTPS y reenvía las solicitudes a este puerto de la misma PC.
const localHost = '127.0.0.1';
const port = 3010;
// Si este archivo existe al abrir, se guarda un respaldo y se vacían la base y Firebase una sola vez.
const resetFile = join(dirname(privatePilotDatabase), 'empezar-de-cero.txt');
// Si existe esta copia de otra base, se añaden sus canciones una sola vez.
const songsFile = join(dirname(privatePilotDatabase), 'traer-canciones.sqlite');

// El proceso principal muestra el problema en un aviso de Windows. Sin él, queda en la consola.
function reportProblem(message) {
  if (process.send) process.send({ problem: message });
  else console.error(message);
}

// Una llave dañada no impide abrir la app con los datos guardados en esta PC.
function openCloud() {
  try {
    const key = readFirebaseKey();
    if (key) return createFirestore(key);
    console.log('Sin llave de Firebase. Los datos se guardan solo en esta PC.');
  } catch (error) {
    reportProblem(error.message);
  }
}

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
    cloud: openCloud(),
    resetRequest: { pending: () => existsSync(resetFile), done: () => rmSync(resetFile) },
    songsFile,
    reportProblem,
  });
  app.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? 'El puerto 3010 ya está en uso.' : error.message);
    process.exitCode = 1;
  });
  app.listen(port, localHost, () => {
    console.log(`Piloto listo en ${url.origin}`);
  });
}

// El arranque sin ventana abre este proceso con un canal IPC. Si el proceso principal termina, la app también.
if (process.channel) {
  process.once('disconnect', () => process.exit());
  process.channel.unref();
}

start().catch((error) => {
  console.error(process.argv[2] ? error.message : 'Ejecuta npm run pilot:start -- <URL HTTPS de Tailscale>.');
  process.exitCode = 1;
});
