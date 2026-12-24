// Compila el cliente antes de abrir el piloto, solo si cambiaron sus archivos.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const sources = ['client/src', 'client/public', 'client/index.html', 'client/vite.config.js', 'shared'];

// La fecha de una carpeta también cambia al agregar o borrar archivos.
async function lastChange(path) {
  const info = await stat(path);
  if (!info.isDirectory()) return info.mtimeMs;
  const entries = await readdir(path);
  return Math.max(info.mtimeMs, ...await Promise.all(entries.map((entry) => lastChange(join(path, entry)))));
}

async function runVite(client, output) {
  const vite = join(client, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(vite)) throw new Error('Faltan los paquetes del cliente. Ejecuta npm --prefix client ci.');
  await execute(process.execPath, [vite, 'build', '--outDir', output, '--emptyOutDir'], {
    cwd: client, timeout: 120_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
  });
}

// Compila solo si hay cambios. La app publicada se reemplaza cuando la compilación nueva está completa.
export async function updateClientBuild(project, build = runVite) {
  const client = join(project, 'client');
  const published = join(client, 'dist');
  const next = join(client, 'dist-next.local');
  const previous = join(client, 'dist-previous.local');
  const index = join(published, 'index.html');

  const changedAt = await Promise.all(sources.map((path) => lastChange(join(project, path))));
  const builtAt = existsSync(index) ? (await stat(index)).mtimeMs : 0;
  if (Math.max(...changedAt) <= builtAt) return false;

  const startedAt = new Date();
  await build(client, next);
  // Un archivo guardado durante la compilación queda pendiente para el próximo arranque.
  await utimes(join(next, 'index.html'), startedAt, startedAt);

  await rm(previous, { recursive: true, force: true });
  const replacing = existsSync(published);
  if (replacing) await rename(published, previous);
  try {
    await rename(next, published);
  } catch (error) {
    if (replacing) await rename(previous, published);
    throw error;
  }
  return true;
}

// Si la compilación falla, el equipo sigue usando la última versión que funcionó.
export async function prepareClient(project, { info = console.log, error: report = console.error } = {}) {
  info('Buscando cambios en la app. Si los hay, se compilan antes de abrir.');
  try {
    const updated = await updateClientBuild(project);
    info(updated ? 'La app se actualizó con los últimos cambios.' : 'La app ya estaba al día.');
  } catch (error) {
    report(`No se pudieron compilar los últimos cambios. Se abrirá la versión anterior.\n${error.stderr?.trim() || error.message}`);
  }
  if (!existsSync(join(project, 'client', 'dist', 'index.html'))) {
    throw new Error('No hay una versión compilada de la app. Ejecuta npm run pilot:build en server.');
  }
}
