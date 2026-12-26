// Ubicación, apertura, respaldo y vaciado de las bases SQLite. Cada módulo *-store.js crea sus propias tablas.

import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const defaultDatabase = fileURLToPath(new URL('../data/ministros.sqlite', import.meta.url));
// Las cuentas y el servicio del piloto por Internet se guardan en su propio archivo.
export const privatePilotDatabase = fileURLToPath(new URL('../data/piloto-privado.sqlite', import.meta.url));

// En producción exige una ruta propia para no usar por error la base de desarrollo.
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

// Copia una base abierta sin interrumpir su uso. Devuelve la ruta del respaldo.
export function backupDatabase(db, filename, prepare) {
  const time = new Date().toISOString().replace(/\D/gu, '').slice(0, 14);
  const backup = join(dirname(filename), `respaldo-${time}.sqlite`);
  db.prepare('VACUUM INTO ?').run(backup);
  const copy = new DatabaseSync(backup);
  try {
    prepare(copy);
  } finally {
    copy.close();
  }
  return backup;
}

// Conserva las claves de Web Push, que pertenecen a la instalación y no al equipo.
export function clearDatabase(db) {
  const kept = ['chat_push_identity', 'service_setlist', 'today_setlist'];
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
  db.exec('PRAGMA defer_foreign_keys = ON');
  for (const { name } of tables) if (!kept.includes(name)) db.exec(`DELETE FROM "${name}"`);
  db.exec("UPDATE service_setlist SET song_ids = '[]', revision = 1; UPDATE today_setlist SET song_ids = '[]', revision = 1");
}
