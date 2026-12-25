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
async function openChat(t, { cloud, lifetimeDays } = {}) {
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
  if (lifetimeDays) chat.setLifetimeDays(lifetimeDays);
  db.close();

  const server = createApp({ database, cloud }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(folder, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, cookie = '') => fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie }, body: JSON.stringify(body),
  });
  return {
    post,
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
  assert.equal((await app.post(path, { days: 7 })).status, 401);
  assert.equal((await app.post(path, { days: 7 }, coordinator)).status, 403);
  for (const days of [2, -1, '7', null, undefined]) assert.equal((await app.post(path, { days }, admin)).status, 422);
  assert.deepEqual(await app.read(coordinator), ['viejo', 'reciente']);

  const receive = await app.listen(coordinator);
  await receive('"chatLifetimeDays":0', 'event: calendar');
  assert.equal((await app.post(path, { days: 7 }, admin)).status, 204);
  await receive('"chatLifetimeDays":7', 'event: chat-change');
  assert.deepEqual(await app.read(coordinator), ['reciente']);
  await waitFor(() => bodies(cloud).length === 1 && cloud.documents.has('ajustes/mensajes-temporales'));
  assert.deepEqual(bodies(cloud), ['reciente']);

  assert.equal((await app.post(path, { days: 0 }, admin)).status, 204);
  await receive('"chatLifetimeDays":0');
});

test('expired messages are deleted when the app opens', async (t) => {
  const app = await openChat(t, { lifetimeDays: 7 });
  assert.deepEqual(await app.read(await app.login('elena')), ['reciente']);
});

test('a computer that was closed checks the current duration before deleting anything', async (t) => {
  const cloud = createCloud();
  cloud.put('ajustes/mensajes-temporales', { lifetimeDays: 365 });
  const app = await openChat(t, { cloud, lifetimeDays: 7 });
  await waitFor(() => bodies(cloud).length === 2);
  assert.deepEqual(await app.read(await app.login('elena')), ['viejo', 'reciente']);
});

test('nothing is deleted while Firebase cannot be reached', async (t) => {
  const cloud = createCloud();
  cloud.offline = true;
  const app = await openChat(t, { cloud, lifetimeDays: 7 });
  assert.deepEqual(await app.read(await app.login('elena')), ['viejo', 'reciente']);
});
