import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createAuthStore, primaryAdministratorId } from '../src/auth-store.js';
import { openDatabase } from '../src/database.js';
import { leader } from '../src/demo.js';

// Prepara una instalación sin datos. Devuelve el archivo con la clave inicial o null si la base ya existe.
export async function createFirstDatabase(database) {
  if (existsSync(database)) return null;
  const folder = dirname(database);
  const pending = `${database}.nueva`;
  const passwordFile = join(folder, 'clave-inicial.txt');
  const password = randomBytes(15).toString('base64url');

  await mkdir(folder, { recursive: true });
  await rm(pending, { force: true });
  const db = openDatabase(pending);
  try {
    await createAuthStore(db).addAccount({ id: primaryAdministratorId, name: leader, role: 'coordinator', password });
  } finally {
    db.close();
  }
  await writeFile(passwordFile, [
    'Ministros se abrió en esta PC con una base de datos nueva.', '',
    `Usuario: ${primaryAdministratorId}`,
    `Clave: ${password}`, '',
    'Entra con estos datos y cambia la clave en Ajustes > Miembros. Después borra este archivo.',
    'Si esta PC tiene la llave de Firebase o copias la carpeta server\\data de otra PC, vuelven a servir las claves anteriores.', '',
  ].join('\r\n'), { mode: 0o600 });
  // La base ocupa su lugar cuando la cuenta y la clave ya están guardadas.
  await rename(pending, database);
  return passwordFile;
}
