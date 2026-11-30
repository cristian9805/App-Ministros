import { randomBytes } from 'node:crypto';
import { createAuthStore } from '../src/auth-store.js';
import { configuredDatabase, openDatabase, privatePilotDatabase } from '../src/database.js';
import { leader, musicians } from '../src/demo.js';

const database = process.argv.includes('--private-pilot') ? privatePilotDatabase : configuredDatabase();
const db = openDatabase(database);

try {
  const auth = createAuthStore(db);
  const accounts = [
    { id: 'cristian', name: leader, role: 'coordinator' },
    ...musicians.map(({ id, name }) => ({ id, name, role: 'musician' })),
  ];

  for (const account of accounts) {
    // La consola muestra la clave inicial solo cuando se crea una cuenta nueva.
    const password = randomBytes(15).toString('base64url');
    const created = await auth.addAccount({ ...account, password });
    console.log(created ? `${account.id}\t${password}` : `${account.id}\tCuenta existente`);
  }
} finally {
  db.close();
}
