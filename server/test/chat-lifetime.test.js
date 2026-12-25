import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { createAuthStore } from '../src/auth-store.js';
import { createChatStore } from '../src/chat-store.js';
import { openDatabase } from '../src/database.js';
import { createCloud } from './fake-firestore.js';

const password = 'contraseña-de-prueba';
const people = { cristian: 'Cristian', elena: 'Elena' };

// Abre la app con un mensaje de hace diez días y otro reciente.
async function openChat(t, { cloud, lifetimeMinutes } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'ministros-chat-'));
  const database = join(folder, 'app.sqlite');
  const db = openDatabase(database);
  const auth = createAuthStore(db);
  for (const [id, name] of Object.entries(people)) await auth.addAccount({ id, name, role: 'coordinator', password });
  const chat = createChatStore(db);
  const elena = { id: 'elena', name: 'Elena' };
  const { message } = chat.send(elena, 'a'.repeat(32), 'viejo');
  db.prepare('UPDATE group_chat_messages SET sent_at = sent_at - ? WHERE id = ?').run(10 * 86_400_000, message.id);
  chat.send(elena, 'b'.repeat(32), 'reciente');
  if (lifetimeMinutes) chat.setLifetimeMinutes(lifetimeMinutes);
  db.close();

  const server = createApp({ database, cloud }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = () => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  t.after(async () => {
    if (server.listening) await close();
    await rm(folder, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, cookie = '') => fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie }, body: JSON.stringify(body),
  });
  return {
    post,
    close,
    async login(username) {
      const response = await post('/api/login', { username, password });
      assert.equal(response.status, 200);
      return response.headers.get('set-cookie').split(';')[0];
    },
    async read(cookie) {
      const response = await fetch(origin + '/api/chat', { headers: { Cookie: cookie } });
      return (await response.json()).messages.map(({ body }) => body);
    },
    // Texto recibido por el canal en vivo hasta que aparece lo esperado.
    async listen(cookie) {
      const response = await fetch(origin + '/api/events', { headers: { Cookie: cookie }, signal: AbortSignal.timeout(8000) });
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      return async (...expected) => {
        let text = '';
        while (!expected.every((part) => text.includes(part))) text += (await reader.read()).value;
      };
    },
  };
}

async function waitFor(condition) {
  for (let attempt = 0; attempt < 50 && !condition(); attempt++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(condition());
}

const bodies = (cloud) => [...cloud.documents].filter(([path]) => path.startsWith('mensajes/')).map(([, { data }]) => data.body).sort();

test('only an administrator turns on disappearing messages, which also deletes them in Firebase', async (t) => {
  const cloud = createCloud();
  const app = await openChat(t, { cloud });
  const [admin, coordinator] = [await app.login('cristian'), await app.login('elena')];
  await waitFor(() => bodies(cloud).length === 2);
  const path = '/api/chat/lifetime';
  assert.equal((await app.post(path, { minutes: 5 })).status, 401);
  assert.equal((await app.post(path, { minutes: 5 }, coordinator)).status, 403);
  for (const minutes of [2, -1, '5', null, undefined]) assert.equal((await app.post(path, { minutes }, admin)).status, 422);
  assert.deepEqual(await app.read(coordinator), ['viejo', 'reciente']);

  const receive = await app.listen(coordinator);
  await receive('"chatLifetimeMinutes":0', 'event: calendar');
  assert.equal((await app.post(path, { minutes: 5 }, admin)).status, 204);
  await receive('"chatLifetimeMinutes":5', 'event: chat-change');
  assert.deepEqual(await app.read(coordinator), ['reciente']);
  await waitFor(() => bodies(cloud).length === 1 && cloud.documents.has('ajustes/mensajes-temporales'));
  assert.deepEqual(bodies(cloud), ['reciente']);

  assert.equal((await app.post(path, { minutes: 0 }, admin)).status, 204);
  await receive('"chatLifetimeMinutes":0');
});

test('a duration saved in days by the first version is kept', () => {
  const db = openDatabase(':memory:');
  createAuthStore(db);
  db.exec('CREATE TABLE chat_settings (id INTEGER PRIMARY KEY CHECK (id = 1), lifetime_days INTEGER NOT NULL) STRICT; INSERT INTO chat_settings VALUES (1, 7)');
  for (let opening = 0; opening < 2; opening++) assert.equal(createChatStore(db).lifetimeMinutes(), 7 * 1440);
  db.close();
});

test('expired messages are deleted while the app is open', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const app = await openChat(t, { lifetimeMinutes: 5 });
  const cookie = await app.login('elena');
  assert.deepEqual(await app.read(cookie), ['reciente']);
  t.mock.timers.tick(4 * 60_000);
  assert.deepEqual(await app.read(cookie), ['reciente']);
  t.mock.timers.tick(2 * 60_000);
  assert.deepEqual(await app.read(cookie), []);
});

test('expired messages are deleted when the app opens', async (t) => {
  const app = await openChat(t, { lifetimeMinutes: 60 });
  assert.deepEqual(await app.read(await app.login('elena')), ['reciente']);
});

test('a computer that was closed checks the current duration before deleting anything', async (t) => {
  const cloud = createCloud();
  cloud.put('ajustes/mensajes-temporales', { lifetimeMinutes: 365 * 1440 });
  const app = await openChat(t, { cloud, lifetimeMinutes: 60 });
  await waitFor(() => bodies(cloud).length === 2);
  assert.deepEqual(await app.read(await app.login('elena')), ['viejo', 'reciente']);
});

test('closing the app while it checks Firebase does not fail', async (t) => {
  const cloud = createCloud();
  const { get } = cloud;
  let answer;
  const waiting = new Promise((resolve) => { answer = resolve; });
  cloud.get = async (path) => { await waiting; return get(path); };
  const app = await openChat(t, { cloud, lifetimeMinutes: 60 });
  await app.close();
  answer();
  // Un rechazo sin atender haría fallar la prueba.
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('nothing is deleted while Firebase cannot be reached', async (t) => {
  const cloud = createCloud();
  cloud.offline = true;
  const app = await openChat(t, { cloud, lifetimeMinutes: 60 });
  assert.deepEqual(await app.read(await app.login('elena')), ['viejo', 'reciente']);
});
