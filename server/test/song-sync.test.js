import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { createAuthStore } from '../src/auth-store.js';
import { createCloudSync } from '../src/cloud-sync.js';
import { openDatabase } from '../src/database.js';
import { createFirestore, readFirebaseKey } from '../src/firestore.js';
import { createRepertoireStore } from '../src/repertoire-store.js';
import { songCollections } from '../src/song-sync.js';
import { addDemoSongs } from './demo-songs.js';
import { createCloud } from './fake-firestore.js';

const song = (title, source = '[G]Letra') => ({ title, artist: '', externalUrl: '', tone: 'G', mode: 'major', capo: 0, source });

function createComputer(t, cloud, { projected = [] } = {}) {
  const db = openDatabase(':memory:');
  const repertoire = createRepertoireStore(db);
  addDemoSongs(db);
  const messages = [];
  const warnings = [];
  const sync = createCloudSync(db, {
    cloud,
    collections: songCollections({
      repertoire,
      validateSong(value) {
        if (!['G', 'D', 'C'].includes(value.tone)) throw new Error('tono');
        return value;
      },
      isSongInUse: (id) => projected.includes(id),
      canUseSetlist: (ids) => projected.every((id) => ids.includes(id)),
    }),
    onChange() {},
    log: (message) => messages.push(message),
    warn: (message) => warnings.push(message),
  });
  t.after(() => { sync.close(); db.close(); });
  return {
    repertoire, messages, warnings, projected, sync: sync.sync,
    edit: (id, changes) => assert.ok(repertoire.update(id, { ...repertoire.get(id), ...changes })),
    titles: () => repertoire.all().map(({ title }) => title).sort(),
  };
}

test('existing songs and the organized list reach a computer with a new database', async (t) => {
  const cloud = createCloud();
  const server = createComputer(t, cloud);
  const home = createComputer(t, cloud);
  home.repertoire.importSong('canto-1', song('Canto'));
  home.edit('nuevo-dia', { title: 'Un nuevo día, editada' });

  // El servidor recién instalado se conecta primero y sube solo los ejemplos.
  await server.sync();
  await home.sync();
  await server.sync();
  assert.deepEqual(server.titles(), home.titles());
  assert.equal(server.repertoire.get('nuevo-dia').title, 'Un nuevo día, editada');
  assert.equal(server.repertoire.all().length, 4);
  assert.deepEqual(server.repertoire.getSetlist().songIds, home.repertoire.getSetlist().songIds);

  const before = cloud.documents.get('canciones/canto-1').version;
  await home.sync();
  await server.sync();
  assert.equal(cloud.documents.get('canciones/canto-1').version, before);
});

test('the date a song was added survives edits, syncing and older databases', async (t) => {
  const old = openDatabase(':memory:');
  t.after(() => old.close());
  old.exec(`CREATE TABLE repertoire (id TEXT PRIMARY KEY, title TEXT NOT NULL, tone TEXT NOT NULL, mode TEXT NOT NULL,
    source TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1) STRICT;
    INSERT INTO repertoire (id, title, tone, mode, source) VALUES ('b', 'B', 'G', 'major', ''), ('a', 'A', 'G', 'major', '')`);
  const migrated = createRepertoireStore(old);
  migrated.importSong('nueva', song('Nueva'));
  const dates = (repertoire) => new Map(repertoire.list().map(({ id, addedAt }) => [id, addedAt]));
  assert.equal(dates(migrated).get('b'), 1);
  assert.equal(dates(migrated).get('a'), 2);
  assert.ok(dates(migrated).get('nueva') > 1_700_000_000_000);

  const cloud = createCloud();
  const server = createComputer(t, cloud);
  const home = createComputer(t, cloud);
  server.repertoire.importSong('canto-1', song('Canto'));
  const added = dates(server.repertoire).get('canto-1');
  await server.sync();
  await home.sync();
  const { createdAt, data } = cloud.documents.get('canciones/canto-1');
  assert.equal(dates(home.repertoire).get('canto-1'), Date.parse(createdAt));
  assert.ok(!Object.hasOwn(data, 'addedAt'));
  home.edit('canto-1', { title: 'Canto editado' });
  await home.sync();
  await server.sync();
  assert.equal(server.repertoire.get('canto-1').title, 'Canto editado');
  assert.equal(dates(server.repertoire).get('canto-1'), added);
  assert.equal(dates(home.repertoire).get('canto-1'), Date.parse(createdAt));
});

test('edits made offline are uploaded when the connection returns', async (t) => {
  const cloud = createCloud();
  const server = createComputer(t, cloud);
  await server.sync();
  cloud.offline = true;
  server.edit('nuevo-dia', { title: 'Sin internet' });
  await server.sync();
  await server.sync();
  assert.equal(server.messages.filter((message) => message.startsWith('Sin conexión')).length, 1);
  assert.equal(server.repertoire.get('nuevo-dia').title, 'Sin internet');
  cloud.offline = false;
  await server.sync();
  assert.equal(cloud.documents.get('canciones/nuevo-dia').data.title, 'Sin internet');
});

test('a song edited on both computers keeps both versions', async (t) => {
  const cloud = createCloud();
  const server = createComputer(t, cloud);
  const home = createComputer(t, cloud);
  await server.sync();
  await home.sync();
  server.edit('nuevo-dia', { source: '[G]Servidor' });
  home.edit('nuevo-dia', { source: '[G]Casa' });
  await server.sync();
  await home.sync();
  await server.sync();
  for (const computer of [server, home]) {
    assert.equal(computer.repertoire.get('nuevo-dia').source, '[G]Servidor');
    const copy = computer.repertoire.all().find(({ title }) => title === 'Un nuevo día (otra versión)');
    assert.equal(copy.source, '[G]Casa');
  }
});

test('the pad reaches the other computer and survives an edit from an older version', async (t) => {
  const cloud = createCloud();
  const server = createComputer(t, cloud);
  const home = createComputer(t, cloud);
  await server.sync();
  await home.sync();
  // Una canción sin pad propio no se vuelve a subir por el campo nuevo.
  const { version } = cloud.documents.get('canciones/nuevo-dia');
  await server.sync();
  assert.equal(cloud.documents.get('canciones/nuevo-dia').version, version);

  server.edit('nuevo-dia', { pad: 'C' });
  await server.sync();
  await home.sync();
  assert.equal(home.repertoire.get('nuevo-dia').pad, 'C');

  const { pad, ...older } = cloud.documents.get('canciones/nuevo-dia').data;
  assert.equal(pad, 'C');
  cloud.put('canciones/nuevo-dia', { ...older, title: 'Editada en otra versión' });
  await home.sync();
  assert.equal(home.repertoire.get('nuevo-dia').title, 'Editada en otra versión');
  assert.equal(home.repertoire.get('nuevo-dia').pad, 'C');

  home.edit('nuevo-dia', { pad: '' });
  await home.sync();
  await server.sync();
  assert.equal(server.repertoire.get('nuevo-dia').pad, '');
});

test('the projected song stays in the list until the service moves on', async (t) => {
  const cloud = createCloud();
  const server = createComputer(t, cloud, { projected: ['nuevo-dia'] });
  const home = createComputer(t, cloud);
  await server.sync();
  await home.sync();
  const { songIds, revision } = home.repertoire.getSetlist();
  home.repertoire.updateSetlist(songIds.filter((id) => id !== 'nuevo-dia'), revision);
  await home.sync();
  await server.sync();
  assert.ok(server.repertoire.getSetlist().songIds.includes('nuevo-dia'));
  server.projected.length = 0;
  await server.sync();
  assert.ok(!server.repertoire.getSetlist().songIds.includes('nuevo-dia'));
});

test('the repertoire of the day reaches the other computer after its first change', async (t) => {
  const cloud = createCloud();
  const server = createComputer(t, cloud);
  const home = createComputer(t, cloud);
  await server.sync();
  await home.sync();
  assert.ok(!cloud.documents.has('listas/hoy'));
  home.repertoire.updateToday(['nuevo-dia', 'en-tu-presencia'], 1);
  await home.sync();
  await server.sync();
  assert.deepEqual(server.repertoire.getToday().songIds, ['nuevo-dia', 'en-tu-presencia']);
  const { version } = cloud.documents.get('listas/hoy');
  await server.sync();
  assert.equal(cloud.documents.get('listas/hoy').version, version);
  server.repertoire.remove('nuevo-dia');
  await server.sync();
  await home.sync();
  assert.deepEqual(home.repertoire.getToday().songIds, ['en-tu-presencia']);
});

test('unusable cloud documents never damage the local songs', async (t) => {
  const cloud = createCloud();
  const server = createComputer(t, cloud);
  await server.sync();
  cloud.put('canciones/nuevo-dia', { title: 'Rota', tone: 'H' });
  await server.sync();
  assert.equal(server.repertoire.get('nuevo-dia').title, 'Un nuevo día');
  assert.equal(cloud.documents.get('canciones/nuevo-dia').data.title, 'Rota');
});

test('a song deleted in the app or in the Firebase console disappears everywhere', async (t) => {
  const cloud = createCloud();
  const server = createComputer(t, cloud, { projected: ['caminamos-en-tu-luz'] });
  const home = createComputer(t, cloud);
  await server.sync();
  await home.sync();

  assert.equal(home.repertoire.remove('nuevo-dia'), true);
  await home.sync();
  assert.ok(!cloud.documents.has('canciones/nuevo-dia'));
  cloud.documents.delete('canciones/en-tu-presencia');
  // Una edición pendiente no recupera la canción eliminada.
  server.edit('en-tu-presencia', { title: 'Editada' });
  await server.sync();
  await home.sync();
  for (const { repertoire } of [server, home]) {
    assert.deepEqual(repertoire.all().map(({ id }) => id), ['caminamos-en-tu-luz']);
    assert.deepEqual(repertoire.getSetlist().songIds, ['caminamos-en-tu-luz']);
  }

  // La que está en pantalla espera, aunque la colección haya quedado vacía.
  cloud.documents.delete('canciones/caminamos-en-tu-luz');
  await server.sync();
  assert.ok(server.repertoire.get('caminamos-en-tu-luz'));
  server.projected.length = 0;
  await server.sync();
  assert.deepEqual(server.repertoire.all(), []);
  assert.deepEqual([...cloud.documents.keys()], ['listas/servicio']);
});

test('saving and deleting a song in the app reaches the cloud', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'ministros-nube-'));
  const database = join(folder, 'app.sqlite');
  const db = openDatabase(database);
  await createAuthStore(db).addAccount({ id: 'cristian', name: 'Cristian', role: 'coordinator', password: 'contraseña-de-prueba' });
  db.close();
  const cloud = createCloud();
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
  const login = await post('/api/login', { username: 'cristian', password: 'contraseña-de-prueba' });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const id = '11111111-1111-4111-8111-111111111111';
  const saved = await post(`/api/repertoire/imports/${id}`, song('Nueva'), cookie);
  assert.equal(saved.status, 200);
  for (let attempt = 0; attempt < 50 && !cloud.documents.has(`canciones/${id}`); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(cloud.documents.get(`canciones/${id}`)?.data.title, 'Nueva');

  assert.equal((await post(`/api/repertoire/songs/${id}/delete`, {})).status, 401);
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await post(`/api/repertoire/songs/${id}/delete`, {}, cookie)).status, 204);
  }
  for (let attempt = 0; attempt < 50 && cloud.documents.has(`canciones/${id}`); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(!cloud.documents.has(`canciones/${id}`));
});

test('the Firestore client signs in with the key and reports a missing database', async (t) => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const requests = [];
  const google = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push({ url: request.url, authorization: request.headers.authorization, body });
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/token') return response.end(JSON.stringify({ access_token: 'acceso', expires_in: 3600 }));
    response.statusCode = 404;
    response.end(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'The database (default) does not exist' } }));
  }).listen(0, '127.0.0.1');
  await once(google, 'listening');
  t.after(() => google.close());
  const origin = `http://127.0.0.1:${google.address().port}`;
  const cloud = createFirestore({ project_id: 'prueba', client_email: 'a@b.c', private_key: privateKey, token_uri: `${origin}/token` }, { origin });
  t.after(() => cloud.close());

  assert.equal(await cloud.get('listas/servicio'), null);
  await assert.rejects(cloud.list('canciones'), { kind: 'setup' });
  assert.equal(requests.filter(({ url }) => url === '/token').length, 1);
  assert.equal(requests[1].authorization, 'Bearer acceso');
});

test('the Firebase key is optional but must be a service account', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'ministros-llave-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'firebase-key.json');
  assert.equal(readFirebaseKey([file]), null);
  await writeFile(file, '{"apiKey":"web"}');
  assert.throws(() => readFirebaseKey([file]), { kind: 'setup' });
});
