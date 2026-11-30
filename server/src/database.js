import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const defaultDatabase = fileURLToPath(new URL('../data/ministros.sqlite', import.meta.url));
// Las cuentas y el servicio del piloto por Internet se guardan en su propio archivo.
export const privatePilotDatabase = fileURLToPath(new URL('../data/piloto-privado.sqlite', import.meta.url));

export function configuredDatabase(env = process.env) {
  const database = env.MINISTROS_DATABASE || defaultDatabase;
  if (env.NODE_ENV === 'production' &&
      (!isAbsolute(database) || resolve(database) === resolve(defaultDatabase))) {
    throw new Error('Configura MINISTROS_DATABASE con una ruta absoluta distinta de la base de desarrollo.');
  }
  return database;
}

export function openDatabase(filename = defaultDatabase) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  return db;
}
