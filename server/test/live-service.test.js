import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { createAuthStore } from '../src/auth-store.js';
import { configuredDatabase, defaultDatabase, openDatabase } from '../src/database.js';
import { createServiceStore } from '../src/service-store.js';

const testPassword = 'contraseña-de-prueba';

test('leaves the existing live service active if storage receives two starts', () => {
  const db = openDatabase(':memory:');
  try {
    const store = createServiceStore(db);
    assert.equal(store.start(), true);
    const active = store.getActive();
    assert.equal(store.start(), false);
    assert.deepEqual(store.getActive(), active);
    store.end(active.id);
    assert.equal(store.start(), true);
    assert.notEqual(store.getActive().id, active.id);
  } finally {
    db.close();
  }
});

async function fixture(t, users) {
  const folder = await mkdtemp(join(tmpdir(), 'ministros-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, 'test.sqlite');
  const db = openDatabase(path);
  try {
    const auth = createAuthStore(db);
    for (const [id, role] of users) await auth.addAccount({ id, name: id, role, password: testPassword });
  } finally {
    db.close();
  }
  return path;
}

async function openApp(database, secureCookies = false, publicOrigin) {
  const server = createApp({ database, secureCookies, publicOrigin }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  return {
    url: base,
    async login(username) {
      const response = await this.request('/api/login', { username, password: testPassword });
      assert.equal(response.status, 200);
      const setCookie = response.headers.get('set-cookie');
      assert.match(setCookie, /HttpOnly; SameSite=Strict/);
      if (secureCookies) assert.match(setCookie, /; Secure$/);
      return { cookie: setCookie.split(';')[0], session: await response.json() };
    },
    request(path, body, cookie, origin) {
      const headers = {};
      if (cookie) headers.cookie = cookie;
      if (origin) headers.origin = origin;
      if (body !== undefined) headers['Content-Type'] = 'application/json';

      return fetch(base + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
    },
    action(name, cookie, body = {}) {
      const origin = secureCookies ? base.replace('http:', 'https:') : base;
      return this.request('/api/service/' + name, body, cookie, origin);
    },
    close() {
      return new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
    },
  };
}

async function* states(app, cookie, includeCatalog = false) {
  const response = await app.request('/api/events', undefined, cookie);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);

  let buffer = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    let boundary;
    while ((boundary = buffer.indexOf('\n\n')) !== -1) {
      const message = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const data = message.split('\n').find((line) => line.startsWith('data: '));
      if (data) {
        const state = JSON.parse(data.slice(6));
        yield includeCatalog ? state : state.service;
      }
    }
  }
}

test('publishes the live service by role and identifies musicians by session', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician'], ['daniel', 'musician']]);
  const app = await openApp(database);
  try {
    const admin = await app.login('cristian');
    const ana = await app.login('ana');
    const daniel = await app.login('daniel');
    const coordinator = states(app, admin.cookie);
    const musician = states(app, ana.cookie);

    assert.equal(admin.session.leader, 'Cristian');
    assert.ok(admin.session.musicians.some(({ id }) => id === 'ana'));
    assert.deepEqual(ana.session.musicians, []);
    assert.ok(admin.session.tones.some(({ id }) => id === 'G'));
    const song = { id: 'nuevo-dia' };
    const replacement = { id: 'en-tu-presencia' };

    assert.equal((await coordinator.next()).value, null);
    assert.equal((await musician.next()).value, null);
    assert.equal((await app.action('start', admin.cookie)).status, 204);
    const service = (await coordinator.next()).value;
    const serviceId = service.id;
    assert.deepEqual(service.joinedIds, []);
    assert.deepEqual((await musician.next()).value, { id: serviceId, songId: null, song: null, joined: false });
    assert.equal((await app.action('start', admin.cookie)).status, 204);

    assert.equal((await app.action('join', ana.cookie, { serviceId, musicianId: 'daniel' })).status, 204);
    assert.deepEqual((await coordinator.next()).value.joinedIds, ['ana']);
    assert.equal((await musician.next()).value.joined, true);
    assert.equal((await app.action('join', ana.cookie, { serviceId })).status, 204);

    assert.equal((await app.action('song', admin.cookie, { serviceId, songId: 'unknown' })).status, 422);
    assert.equal((await app.action('song', admin.cookie, { serviceId, songId: song.id })).status, 204);
    const playing = (await coordinator.next()).value;
    assert.equal(playing.songId, song.id);
    assert.deepEqual(playing.joinedIds, ['ana']);
    assert.equal((await musician.next()).value.songId, song.id);

    const lateArrival = states(app, daniel.cookie);
    assert.deepEqual((await lateArrival.next()).value, { id: serviceId, songId: null, song: null, joined: false });
    assert.equal((await app.action('join', daniel.cookie, { serviceId })).status, 204);
    const lateSong = (await lateArrival.next()).value;
    assert.equal(lateSong.id, serviceId);
    assert.equal(lateSong.joined, true);
    assert.equal(lateSong.song.id, song.id);
    assert.ok(lateSong.song.sections[0].lines[0][0].chord);
    assert.equal((await app.action('song', admin.cookie, { serviceId, songId: replacement.id })).status, 204);
    assert.equal((await lateArrival.next()).value.songId, replacement.id);
    const reconnected = states(app, daniel.cookie);
    const resumed = (await reconnected.next()).value;
    assert.equal(resumed.id, serviceId);
    assert.equal(resumed.song.id, replacement.id);
    assert.equal(resumed.joined, true);
    assert.equal((await app.action('end', admin.cookie, { serviceId })).status, 204);
    assert.equal((await lateArrival.next()).value, null);
    assert.equal((await app.action('start', admin.cookie)).status, 204);
    assert.notEqual((await lateArrival.next()).value.id, serviceId);
    assert.equal((await app.action('join', daniel.cookie, { serviceId })).status, 409);
  } finally {
    await app.close();
  }
});

test('requires a separate absolute database path for production', () => {
  const production = { NODE_ENV: 'production' };
  assert.equal(configuredDatabase({}), defaultDatabase);
  assert.throws(() => configuredDatabase(production), /MINISTROS_DATABASE/);
  assert.throws(() => configuredDatabase({ ...production, MINISTROS_DATABASE: 'data/pilot.sqlite' }), /MINISTROS_DATABASE/);
  assert.throws(() => configuredDatabase({ ...production, MINISTROS_DATABASE: defaultDatabase }), /MINISTROS_DATABASE/);
  const pilot = join(tmpdir(), 'remote-pilot.sqlite');
  assert.equal(configuredDatabase({ ...production, MINISTROS_DATABASE: pilot }), pilot);
});

test('accepts the configured HTTPS origin when the private proxy rewrites Host', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator']]);
  const origin = 'https://piloto.example.ts.net';
  const app = await openApp(database, true, origin);
  try {
    const login = { username: 'cristian', password: testPassword };
    assert.equal((await app.request('/api/login', login, undefined, 'https://other.ts.net')).status, 403);
    const response = await app.request('/api/login', login, undefined, origin);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie'), /; Secure$/);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    assert.equal((await app.request('/api/service/start', {}, cookie, origin)).status, 204);
  } finally {
    await app.close();
  }
});

test('requires a valid session and invitation and blocks conductor actions for musicians', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician'], ['invitado', 'musician']]);
  const app = await openApp(database, true);
  try {
    assert.equal((await app.request('/api/session')).status, 401);
    assert.equal((await app.request('/api/events')).status, 401);
    assert.equal((await app.action('start')).status, 401);
    assert.equal((await app.request('/api/login', { username: 'ana', password: 'incorrecta' })).status, 401);

    const admin = await app.login('cristian');
    const ana = await app.login('ana');
    const guest = await app.login('invitado');
    assert.equal(guest.session.invited, false);
    assert.deepEqual(guest.session.tones, []);
    assert.equal((await app.request('/api/service/start', {}, admin.cookie, 'https://other.example')).status, 403);
    const insecureOrigin = await app.request('/api/service/start', {}, admin.cookie, app.url);
    assert.equal(insecureOrigin.status, 403);
    assert.equal((await app.action('start', ana.cookie)).status, 403);
    assert.equal((await app.action('start', admin.cookie)).status, 204);

    const coordinator = states(app, admin.cookie);
    const serviceId = (await coordinator.next()).value.id;
    assert.equal((await app.action('song', ana.cookie, { serviceId, songId: 'nuevo-dia' })).status, 403);
    assert.equal((await app.action('end', ana.cookie, { serviceId })).status, 403);
    assert.equal((await app.action('join', guest.cookie, { serviceId })).status, 403);
    assert.equal((await app.action('join', admin.cookie, { serviceId })).status, 403);
    assert.equal((await states(app, guest.cookie).next()).value, null);

    const live = states(app, ana.cookie);
    assert.equal((await live.next()).value.id, serviceId);
    const loggedOut = await app.request('/api/logout', {}, ana.cookie);
    assert.equal(loggedOut.status, 204);
    assert.match(loggedOut.headers.get('set-cookie'), /Max-Age=0/);
    assert.equal((await live.next()).done, true);
    assert.equal((await app.request('/api/session', undefined, ana.cookie)).status, 401);
    assert.equal((await app.action('join', ana.cookie, { serviceId })).status, 401);
  } finally {
    await app.close();
  }
});

test('restores a signed-in service and attendance across server restarts', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician']]);
  let app = await openApp(database);
  try {
    const admin = await app.login('cristian');
    const ana = await app.login('ana');
    assert.equal((await app.action('start', admin.cookie)).status, 204);
    const serviceId = (await states(app, admin.cookie).next()).value.id;
    assert.equal((await app.action('join', ana.cookie, { serviceId })).status, 204);
    assert.equal((await app.action('song', admin.cookie, { serviceId, songId: 'nuevo-dia' })).status, 204);
    await app.close();

    app = await openApp(database);
    assert.equal((await app.request('/api/session', undefined, ana.cookie)).status, 200);
    const resumed = (await states(app, admin.cookie).next()).value;
    assert.equal(resumed.id, serviceId);
    assert.equal(resumed.song.id, 'nuevo-dia');
    assert.deepEqual(resumed.joinedIds, ['ana']);
  } finally {
    await app.close();
  }
});

test('edits the repertoire, orders the setlist and transposes a live song for signed-in musicians', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician']]);
  let app = await openApp(database);
  try {
    const admin = await app.login('cristian');
    const ana = await app.login('ana');
    const chart = {
      title: 'Canción de prueba', tone: 'G', mode: 'major', capo: 2,
      source: '{Coro}\n[G]Canta al [D/F#]Señor\n[Em]Hosanna, [C]amén.',
    };
    const send = (path, body, cookie = admin.cookie) => app.request('/api/repertoire/' + path, body, cookie);
    assert.equal((await send('songs', chart)).status, 404);
    assert.equal((await send('preview', { ...chart, source: '[error]Letra' })).status, 422);
    assert.equal((await send('preview', { ...chart, capo: 13 })).status, 422);
    assert.equal((await send('preview', { ...chart, capo: 2.5 })).status, 422);
    const preview = await (await send('preview', chart)).json();
    assert.equal(preview.sections[0].lines[0][1].chord, 'C/E');
    assert.equal(preview.capo, 2);
    assert.equal(preview.toneLabel, 'G');
    assert.equal(preview.shapeToneLabel, 'F');
    const minorPreview = await (await send('preview', { ...chart, tone: 'C', mode: 'minor', capo: 1 })).json();
    assert.equal(minorPreview.shapeToneLabel, 'B menor');
    const octavePreview = await (await send('preview', { ...chart, tone: 'Gb', capo: 12 })).json();
    assert.equal(octavePreview.shapeToneLabel, 'Gb');

    const id = 'caminamos-en-tu-luz';
    assert.equal((await send('songs/' + id, undefined, ana.cookie)).status, 403);
    const saved = await (await send('songs/' + id)).json();
    const edited = { ...saved, ...chart, title: 'Canta al Señor' };
    assert.equal((await send('songs/' + id, edited, ana.cookie)).status, 403);
    assert.equal((await send('songs/' + id, edited)).status, 204);
    assert.equal((await send('songs/' + id, saved)).status, 409);

    const initial = (await states(app, admin.cookie, true).next()).value;
    assert.ok(initial.repertoire.some((song) => song.id === id && song.title === 'Canta al Señor'));
    const songIds = [id, 'nuevo-dia'];
    assert.equal((await send('setlist', { songIds, revision: initial.setlist.revision })).status, 204);
    assert.equal((await send('setlist', initial.setlist)).status, 409);
    assert.equal((await app.action('start', admin.cookie)).status, 204);
    const coordinator = states(app, admin.cookie, true);
    const active = (await coordinator.next()).value;
    assert.deepEqual(active.setlist.songIds, songIds);
    const serviceId = active.service.id;
    assert.equal((await app.action('song', admin.cookie, { serviceId, songId: 'en-tu-presencia' })).status, 422);
    assert.equal((await app.action('song', admin.cookie, { serviceId, songId: id })).status, 204);
    assert.equal((await send('setlist', { songIds: ['nuevo-dia'], revision: active.setlist.revision })).status, 409);
    const musician = states(app, ana.cookie);
    assert.equal((await musician.next()).value.song, null);
    assert.equal((await app.action('join', ana.cookie, { serviceId })).status, 204);
    const joined = (await musician.next()).value.song;
    assert.equal(joined.tone, 'G');
    assert.equal(joined.capo, 2);

    const capo = { serviceId, songId: id, capo: 5 };
    assert.equal((await app.action('capo', ana.cookie, capo)).status, 403);
    assert.equal((await app.action('capo', admin.cookie, { ...capo, songId: 'nuevo-dia' })).status, 409);
    assert.equal((await app.action('capo', admin.cookie, { ...capo, capo: -1 })).status, 422);
    assert.equal((await app.action('capo', admin.cookie, capo)).status, 204);
    const capoChanged = (await musician.next()).value.song;
    assert.equal(capoChanged.capo, 5);
    assert.equal(capoChanged.shapeToneLabel, 'D');
    assert.equal(capoChanged.tone, joined.tone);
    assert.deepEqual(capoChanged.sections[0].lines.map((line) => line.map(({ chord }) => chord)),
      [['D', 'A/C#'], ['Bm', 'G']]);

    const target = { serviceId, songId: id, tone: 'A' };
    assert.equal((await app.action('tone', ana.cookie, target)).status, 403);
    assert.equal((await app.action('tone', admin.cookie, { ...target, songId: 'nuevo-dia' })).status, 409);
    assert.equal((await app.action('tone', admin.cookie, target)).status, 204);
    const transposed = (await musician.next()).value.song;
    assert.equal(transposed.toneLabel, 'A');
    assert.equal(transposed.capo, 5);
    assert.equal(transposed.shapeToneLabel, 'E');
    assert.deepEqual(transposed.sections[0].lines, [
      [{ lyric: 'Canta al ', chord: 'E' }, { lyric: 'Señor', chord: 'B/D#' }],
      [{ lyric: 'Hosanna, ', chord: 'C#m' }, { lyric: 'amén.', chord: 'A' }],
    ]);
    assert.equal((await (await send('songs/' + id)).json()).source, chart.source);
    assert.equal((await (await send('songs/' + id)).json()).tone, 'G');
    await app.close();

    app = await openApp(database);
    const restored = (await states(app, admin.cookie, true).next()).value;
    assert.deepEqual(restored.setlist.songIds, songIds);
    assert.equal(restored.service.song.tone, 'A');
    assert.equal(restored.service.song.capo, 5);
    assert.equal((await app.action('capo', admin.cookie, { ...capo, capo: 0 })).status, 204);
    assert.equal((await (await send('songs/' + id)).json()).capo, 0);
    const withoutCapo = (await states(app, ana.cookie).next()).value.song;
    assert.equal(withoutCapo.shapeToneLabel, 'A');
    assert.equal(withoutCapo.sections[0].lines[0][1].chord, 'E/G#');
    assert.equal((await app.action('song', admin.cookie, { serviceId, songId: 'nuevo-dia' })).status, 204);
    assert.equal((await states(app, ana.cookie).next()).value.song.tone, 'G');
  } finally {
    await app.close();
  }
});

test('stores upcoming and past calendar events, covers and participant reminders', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician'], ['daniel', 'musician']]);
  let app = await openApp(database);
  try {
    const coordinator = (await app.login('cristian')).cookie;
    const ana = (await app.login('ana')).cookie;
    const daniel = (await app.login('daniel')).cookie;
    const endpoint = '/api/calendar';
    const times = (startsAt) => {
      const local = new Date(startsAt - 21_600_000).toISOString();
      return { date: local.slice(0, 10), time: local.slice(11, 16) };
    };
    const startsAt = Math.floor(Date.now() / 60_000) * 60_000 + 10 * 60_000;
    const cover = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6YQAAAAASUVORK5CYII=';
    const event = { name: 'Servicio del domingo', location: 'Templo', ...times(startsAt),
      participantIds: ['ana'], reminderMinutes: [1440, 15], cover };
    assert.equal((await app.request(endpoint)).status, 401);
    assert.equal((await app.request(endpoint, event, ana)).status, 403);
    assert.equal((await app.request(endpoint, { ...event, date: '2026-02-30' }, coordinator)).status, 422);
    assert.equal((await app.request(endpoint, { ...event, participantIds: ['inexistente'] }, coordinator)).status, 422);
    assert.equal((await app.request(endpoint, { ...event, cover: 'RkFLRQ==' }, coordinator)).status, 422);
    const oversized = Buffer.alloc(32 * 1024 + 4);
    oversized.set([255, 216, 255]);
    assert.equal((await app.request(endpoint, { ...event, cover: oversized.toString('base64') }, coordinator)).status, 422);
    const created = await app.request(endpoint, event, coordinator);
    assert.equal(created.status, 201);
    const saved = await created.json();
    assert.equal(saved.startsAt, startsAt);
    assert.equal(saved.hasCover, true);
    assert.equal(saved.coverPreview, 'data:image/png;base64,' + cover);
    assert.deepEqual(saved.reminderMinutes, [15, 1440]);
    assert.equal(Object.hasOwn(saved, 'cover'), false);
    const previous = await app.request(endpoint, { ...event, ...times(startsAt - 86_400_000),
      name: 'Servicio anterior', cover: undefined }, coordinator);
    assert.equal(previous.status, 201);

    const filePath = endpoint + '/' + saved.id + '/cover';
    const file = await app.request(filePath, undefined, ana);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), Buffer.from(cover, 'base64'));
    const etag = file.headers.get('etag');
    assert.ok(etag);
    const cachedCover = (cookie) => fetch(app.url + filePath, {
      headers: { cookie, 'If-None-Match': etag }, signal: AbortSignal.timeout(8000),
    });
    assert.equal((await cachedCover(ana)).status, 304);
    assert.equal((await cachedCover(daniel)).status, 404);
    assert.equal((await app.request(filePath, undefined, daniel)).status, 404);
    assert.deepEqual(await (await app.request(endpoint, undefined, daniel)).json(), []);
    const visibleEvents = await (await app.request(endpoint, undefined, ana)).json();
    assert.equal(visibleEvents.find((item) => item.id === saved.id).coverPreview, saved.coverPreview);
    assert.equal(visibleEvents.filter((item) => item.coverPreview).length, 1);
    assert.deepEqual(await (await app.request(endpoint + '/reminders', undefined, daniel)).json(), []);
    assert.deepEqual(await (await app.request(endpoint + '/reminders', undefined, ana)).json(), [
      { id: saved.id, name: event.name, startsAt, minutes: 15 },
    ]);
    await app.close();
    app = await openApp(database);
    assert.deepEqual((await (await app.request(endpoint, undefined, ana)).json()).map(({ name }) => name),
      ['Servicio anterior', 'Servicio del domingo']);

    const updatePath = endpoint + '/' + saved.id;
    const changed = { ...event, name: 'Servicio reprogramado', participantIds: ['daniel'],
      reminderMinutes: [30], cover: undefined, revision: saved.revision };
    assert.equal((await app.request(updatePath, changed, ana)).status, 403);
    const edited = await app.request(updatePath, changed, coordinator);
    assert.equal(edited.status, 200);
    const update = await edited.json();
    assert.equal(update.id, saved.id);
    assert.equal(update.revision, saved.revision + 1);
    assert.equal(update.coverPreview, saved.coverPreview);
    assert.equal((await app.request(updatePath, changed, coordinator)).status, 409);
    assert.equal((await app.request(filePath, undefined, ana)).status, 404);
    assert.equal((await app.request(filePath, undefined, daniel)).status, 200);
    assert.deepEqual(await (await app.request(endpoint + '/reminders', undefined, daniel)).json(), [
      { id: saved.id, name: changed.name, startsAt, minutes: 30 },
    ]);

    const deletePath = updatePath + '/delete';
    assert.equal((await app.request(deletePath, { revision: update.revision })).status, 401);
    assert.equal((await app.request(deletePath, { revision: update.revision }, daniel)).status, 403);
    assert.equal((await app.request(deletePath, { revision: saved.revision }, coordinator)).status, 409);
    assert.equal((await app.request(deletePath, { revision: update.revision }, coordinator)).status, 204);
    assert.equal((await app.request(deletePath, { revision: update.revision }, coordinator)).status, 204);
    assert.equal((await app.request(filePath, undefined, daniel)).status, 404);
    assert.deepEqual(await (await app.request(endpoint + '/reminders', undefined, daniel)).json(), []);
    assert.deepEqual((await (await app.request(endpoint, undefined, coordinator)).json()).map(({ name }) => name),
      ['Servicio anterior']);
  } finally {
    await app.close();
  }
});
