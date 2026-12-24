import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { createAuthStore } from '../src/auth-store.js';
import { openDatabase } from '../src/database.js';
import { addDemoSongs } from './demo-songs.js';
import { createCloud } from './fake-firestore.js';

const password = 'clave-de-prueba';

async function createComputer(t, cloud) {
  const folder = await mkdtemp(join(tmpdir(), 'ministros-cero-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const database = join(folder, 'app.sqlite');
  const problems = [];
  const computer = {
    folder, database, problems, resetPending: false,
    async fill() {
      const db = openDatabase(database);
      const auth = createAuthStore(db);
      await auth.addAccount({ id: 'cristian', name: 'Cristian', role: 'coordinator', password });
      await auth.addAccount({ id: 'ana', name: 'Ana', role: 'musician', password });
      addDemoSongs(db);
      db.close();
    },
    async open(file = database) {
      const server = createApp({
        database: file, cloud,
        resetRequest: { pending: () => computer.resetPending, done: () => { computer.resetPending = false; } },
        reportProblem: (message) => problems.push(message),
      }).listen(0, '127.0.0.1');
      await once(server, 'listening');
      const origin = `http://127.0.0.1:${server.address().port}`;
      const post = (path, body) => fetch(origin + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
      });
      let open = true;
      const close = async () => {
        if (!open) return;
        open = false;
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      };
      t.after(close);
      return {
        close,
        login: async (username) => (await post('/api/login', { username, password })).status,
        register: async (username) => {
          const response = await post('/api/register', { name: username, username, position: 'Guitarrista', password, confirmation: password });
          return { status: response.status, user: (await response.json()).user };
        },
      };
    },
    backups: async () => (await readdir(folder)).filter((name) => name.startsWith('respaldo-')),
  };
  return computer;
}

const names = (cloud) => [...cloud.documents.keys()].sort();

async function waitFor(condition) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail('No se cumplió la condición a tiempo.');
}

test('a new installation has no data and its first member administers it', async (t) => {
  const cloud = createCloud();
  const app = await (await createComputer(t, cloud)).open();
  const first = await app.register('cristian');
  assert.equal(first.status, 201);
  assert.equal(first.user.role, 'coordinator');
  assert.equal(first.user.isAdmin, true);
  const second = await app.register('ana');
  assert.equal(second.user.role, 'musician');
  assert.equal(second.user.isAdmin, false);
  await waitFor(() => names(cloud).filter((name) => name.startsWith('usuarios/')).length === 2);
  assert.ok(!names(cloud).some((name) => name.startsWith('canciones/')));
});

test('nobody becomes administrator before checking Firebase', async (t) => {
  const cloud = createCloud();
  cloud.offline = true;
  const app = await (await createComputer(t, cloud)).open();
  assert.equal((await app.register('cristian')).status, 503);
});

test('starting over empties both sides once, keeps a backup and stops older databases from returning', async (t) => {
  const cloud = createCloud();
  const server = await createComputer(t, cloud);
  await server.fill();
  let app = await server.open();
  await waitFor(() => cloud.documents.has('listas/servicio'));
  await app.close();

  server.resetPending = true;
  app = await server.open();
  await waitFor(() => cloud.documents.get('sistema/reinicio')?.data.ready);
  assert.equal(await app.login('cristian'), 401);
  const admin = await app.register('nuevo');
  assert.equal(admin.user.isAdmin, true);
  await waitFor(() => names(cloud).filter((name) => name.startsWith('usuarios/')).length === 1);
  assert.ok(!names(cloud).some((name) => name.startsWith('canciones/')));
  assert.equal(server.resetPending, false);
  assert.equal((await server.backups()).length, 1);
  await app.close();

  // Al abrir de nuevo no se vuelve a vaciar.
  app = await server.open();
  assert.equal(await app.login('nuevo'), 200);

  // La PC de casa todavía tiene los datos anteriores.
  const home = await createComputer(t, cloud);
  await home.fill();
  const homeApp = await home.open();
  await waitFor(async () => await homeApp.login('nuevo') === 200);
  assert.equal(await homeApp.login('cristian'), 401);
  assert.equal((await home.backups()).length, 1);
  assert.equal(home.problems.length, 1);
  assert.equal(names(cloud).filter((name) => name.startsWith('usuarios/')).length, 1);
  assert.ok(!names(cloud).some((name) => name.startsWith('canciones/')));
  await homeApp.close();

  // El respaldo sirve como base para recuperar lo anterior sin perder lo nuevo.
  await app.close();
  app = await server.open(join(server.folder, (await server.backups())[0]));
  await waitFor(async () => await app.login('nuevo') === 200);
  assert.equal(await app.login('cristian'), 200);
  await waitFor(() => names(cloud).filter((name) => name.startsWith('canciones/')).length === 3);
});
