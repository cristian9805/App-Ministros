import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { createAuthStore } from '../src/auth-store.js';
import { createCalendarStore } from '../src/calendar-store.js';
import { configuredDatabase, defaultDatabase, openDatabase } from '../src/database.js';
import { createServiceStore } from '../src/service-store.js';
import { addDemoSongs } from './demo-songs.js';

const testPassword = 'contraseña-de-prueba';

test('leaves the existing live service active if storage receives two starts', () => {
  const db = openDatabase(':memory:');
  try {
    const store = createServiceStore(db);
    assert.equal(store.start(), true);
    const active = store.getActive();
    assert.equal(store.start(), false);
    assert.deepEqual(store.getActive(), active);
    assert.equal(store.setTone(active.id, 'A'), true);
    assert.equal(store.setTone(active.id, 'A'), false);
    assert.equal(store.setTone(active.id, 'G'), true);
    assert.equal(store.getTone(active.id), 'G');
    assert.equal(store.setTone(active.id, null), true);
    assert.equal(store.setTone(active.id, null), false);
    store.end(active.id);
    assert.equal(store.start(), true);
    assert.notEqual(store.getActive().id, active.id);
  } finally {
    db.close();
  }
});

// Windows no borra una base abierta, así que las apps se cierran antes de borrar la carpeta.
const openApps = new WeakMap();

async function fixture(t, users) {
  const folder = await mkdtemp(join(tmpdir(), 'ministros-test-'));
  openApps.set(t, []);
  t.after(async () => {
    for (const open of openApps.get(t)) await open.close();
    await rm(folder, { recursive: true, force: true });
  });
  const path = join(folder, 'test.sqlite');
  const db = openDatabase(path);
  try {
    const auth = createAuthStore(db);
    for (const [id, role] of users) await auth.addAccount({ id, name: id, role, password: testPassword });
    addDemoSongs(db);
  } finally {
    db.close();
  }
  return path;
}

async function openApp(database, secureCookies = false, publicOrigin, deliverChatPush) {
  const server = createApp({ database, secureCookies, publicOrigin, deliverChatPush }).listen(0, '127.0.0.1');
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
    request(path, body, cookie, origin, timeout = 8000) {
      const headers = {};
      if (cookie) headers.cookie = cookie;
      if (origin) headers.origin = origin;
      if (body !== undefined) headers['Content-Type'] = 'application/json';

      return fetch(base + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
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

async function* states(app, cookie, includeCatalog = false, timeout) {
  const response = await app.request('/api/events', undefined, cookie, undefined, timeout);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);

  let buffer = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    let boundary;
    while ((boundary = buffer.indexOf('\n\n')) !== -1) {
      const message = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      if (message.startsWith('event:')) continue;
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

    assert.equal(admin.session.leader, 'cristian');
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

test('takes the other devices to the medley part chosen by the coordinator', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician'], ['daniel', 'musician']]);
  const app = await openApp(database);
  // Acumula los avisos de un dispositivo. Los saltos no llegan como estado del servicio.
  async function listen(cookie) {
    const response = await app.request('/api/events', undefined, cookie);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let received = '';
    return {
      async until(text) {
        while (!received.includes(text)) {
          const { value, done } = await reader.read();
          assert.equal(done, false);
          received += value;
        }
        return received;
      },
    };
  }
  try {
    const admin = await app.login('cristian');
    const ana = await app.login('ana');
    const daniel = await app.login('daniel');
    const path = '/api/repertoire/songs/nuevo-dia';
    const song = await (await app.request(path, undefined, admin.cookie)).json();
    const source = '[Cancion 1]: Primera\n[G]Letra\n\n[Canción 2]: Segunda\n[C]Otra letra';
    assert.equal((await app.request(path, { ...song, source }, admin.cookie)).status, 204);
    assert.equal((await app.action('start', admin.cookie)).status, 204);
    const serviceId = (await states(app, admin.cookie).next()).value.id;
    assert.equal((await app.action('join', ana.cookie, { serviceId })).status, 204);
    assert.equal((await app.action('song', admin.cookie, { serviceId, songId: 'nuevo-dia' })).status, 204);

    const origin = 'a'.repeat(32);
    const jump = { serviceId, songId: 'nuevo-dia', part: 1, origin };
    const coordinator = await listen(admin.cookie);
    const musician = await listen(ana.cookie);
    const waiting = await listen(daniel.cookie);
    assert.equal((await app.action('part', ana.cookie, jump)).status, 403);
    assert.equal((await app.action('part', admin.cookie, { ...jump, songId: 'en-tu-presencia' })).status, 409);
    for (const invalid of [{ part: 2 }, { part: -1 }, { part: '1' }, { part: undefined }, { origin: 'x' }]) {
      assert.equal((await app.action('part', admin.cookie, { ...jump, ...invalid })).status, 422);
    }
    assert.equal((await app.action('part', admin.cookie, jump)).status, 204);
    const notice = `event: song-part\ndata: {"songId":"nuevo-dia","part":1,"origin":"${origin}"}\n\n`;
    for (const device of [coordinator, musician]) {
      assert.equal((await device.until(notice)).split('event: song-part').length, 2);
    }

    // Quien no se ha unido no recibe el salto, y quien se conecta después no se desplaza.
    const late = await listen(ana.cookie);
    assert.equal((await app.action('end', admin.cookie, { serviceId })).status, 204);
    for (const device of [waiting, late]) {
      assert.doesNotMatch(await device.until('data: {"service":null'), /song-part/);
    }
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
    assert.deepEqual((await response.clone().json()).musicians, []);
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
    assert.deepEqual((await states(app, guest.cookie, true).next()).value, { service: null });
    assert.equal((await app.request('/api/service/songs/nuevo-dia', undefined, guest.cookie)).status, 403);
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

test('rescans all chord rows when saving a song without requesting a preview first', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator']]);
  const app = await openApp(database);
  try {
    const { cookie } = await app.login('cristian');
    const path = '/api/repertoire/songs/nuevo-dia';
    const song = await (await app.request(path, undefined, cookie)).json();
    const firstVerse = '{Coro}\n[D]Letra de prueba';
    const input = '\u200bEm\tA4   A   D    Bm6\n   Una línea nueva\n\u200bEm   A7   D   G/D\n   Otra línea nueva';
    assert.equal((await app.request(path, { ...song, tone: 'D', capo: 0, source: firstVerse + '\n\n' + input }, cookie)).status, 204);
    const saved = await (await app.request(path, undefined, cookie)).json();
    assert.equal(saved.source, '#!columnas\n' + firstVerse +
      '\n\nEm      A4   A   D    Bm6\n   Una línea nueva\nEm   A7   D   G/D\n   Otra línea nueva');
    assert.equal(saved.revision, song.revision + 1);
    const preview = await (await app.request('/api/repertoire/preview', saved, cookie)).json();
    assert.deepEqual(preview.layout.flatMap(({ parts }) => parts.filter(({ chord }) => chord).map(({ text }) => text)),
      ['D', 'Em', 'A4', 'A', 'D', 'Bm6', 'Em', 'A7', 'D', 'G/D']);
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
      title: 'Canción de prueba', externalUrl: 'https://open.spotify.com/track/example', tone: 'G', mode: 'major', capo: 2,
      source: '{Coro}\n[G]Canta al [D/F#]Señor\n[Em]Hosanna, [C]amén.',
    };
    const send = (path, body, cookie = admin.cookie) => app.request('/api/repertoire/' + path, body, cookie);
    assert.equal((await send('songs', chart)).status, 404);
    assert.equal((await send('preview', { ...chart, source: '[error]Letra' })).status, 422);
    assert.equal((await send('preview', { ...chart, capo: 13 })).status, 422);
    assert.equal((await send('preview', { ...chart, capo: 2.5 })).status, 422);
    assert.equal((await send('preview', { ...chart, pad: 'Am' })).status, 422);
    assert.equal((await (await send('preview', chart)).json()).padLabel, 'G');
    assert.equal((await (await send('preview', { ...chart, pad: 'Eb' })).json()).padLabel, 'D#');
    const preview = await (await send('preview', chart)).json();
    assert.equal(preview.externalUrl, chart.externalUrl);
    const youtubePreview = await (await send('preview', { ...chart, externalUrl: 'https://youtu.be/example' })).json();
    assert.equal(youtubePreview.externalUrl, 'https://youtu.be/example');
    assert.equal((await send('preview', { ...chart, externalUrl: 'https://youtube.com.example.org/watch?v=bad' })).status, 422);
    assert.equal((await send('preview', { ...chart, externalUrl: 'http://youtu.be/example' })).status, 422);
    assert.equal(preview.sections[0].lines[0][1].chord, 'C/E');
    assert.equal(preview.capo, 2);
    assert.equal(preview.toneLabel, 'G');
    assert.equal(preview.shapeToneLabel, 'F');
    const minorPreview = await (await send('preview', { ...chart, tone: 'C', mode: 'minor', capo: 1 })).json();
    assert.equal(minorPreview.mode, 'minor');
    assert.equal(minorPreview.toneLabel, 'Cm');
    assert.equal(minorPreview.shapeToneLabel, 'Bm');
    const octavePreview = await (await send('preview', { ...chart, tone: 'Gb', capo: 12 })).json();
    assert.equal(octavePreview.shapeToneLabel, 'F#');
    const rescannedResponse = await send('preview', { ...chart, rescan: true,
      source: '#!columnas\nG       C\nPrimera letra\n\n[D]Verso añadido [G/B]a mano' });
    assert.equal(rescannedResponse.status, 200);
    const rescanned = await rescannedResponse.json();
    assert.equal(rescanned.chordCount, 4);
    assert.equal(rescanned.rescannedSource, '#!columnas\nG       C\nPrimera letra\n\n' +
      'D'.padEnd('Verso añadido '.length) + 'G/B\nVerso añadido a mano');
    assert.deepEqual(rescanned.editableRows.at(-1).notes.map(({ chord }) => chord), ['D', 'G/B']);

    const id = 'caminamos-en-tu-luz';
    assert.equal((await send('songs/' + id, undefined, ana.cookie)).status, 403);
    const saved = await (await send('songs/' + id)).json();
    const edited = { ...saved, ...chart, title: 'Canta al Señor' };
    assert.equal((await send('songs/' + id, edited, ana.cookie)).status, 403);
    assert.equal((await send('songs/' + id, edited)).status, 204);
    assert.equal((await send('songs/' + id, saved)).status, 409);

    const initial = (await states(app, admin.cookie, true).next()).value;
    assert.ok(initial.repertoire.some((song) => song.id === id && song.title === 'Canta al Señor'));
    assert.equal(initial.repertoire.find((song) => song.id === id).externalUrl, chart.externalUrl);
    const songIds = [id, 'nuevo-dia'];
    assert.equal((await send('setlist', { songIds, revision: initial.setlist.revision })).status, 204);
    assert.equal((await send('setlist', initial.setlist)).status, 409);
    const readOnly = (await states(app, ana.cookie, true).next()).value;
    assert.equal(readOnly.service, null);
    assert.deepEqual(readOnly.setlist.songIds, songIds);
    assert.deepEqual(readOnly.repertoire.map((song) => song.id).sort(), [...songIds].sort());
    assert.equal(readOnly.repertoire.find((song) => song.id === id).externalUrl, chart.externalUrl);
    assert.ok(readOnly.repertoire.every((song) => !Object.hasOwn(song, 'source')));
    const detailsPath = '/api/service/songs/' + id;
    assert.equal((await app.request(detailsPath)).status, 401);
    assert.equal((await app.request('/api/service/songs/en-tu-presencia', undefined, ana.cookie)).status, 404);
    const details = await (await app.request(detailsPath, undefined, ana.cookie)).json();
    assert.equal(details.title, edited.title);
    assert.equal(details.externalUrl, chart.externalUrl);
    assert.equal(details.sections[0].lines[0][1].chord, 'C/E');
    const personalPath = detailsPath + '?capo=4';
    const personal = await (await app.request(personalPath, undefined, admin.cookie)).json();
    assert.equal(personal.toneLabel, 'G');
    assert.equal(personal.shapeToneLabel, 'D#');
    assert.equal(personal.capo, 4);
    assert.equal(personal.sections[0].lines[0][1].chord, 'A#/D');
    const personalWithoutCapo = await (await app.request(detailsPath + '?capo=0', undefined, admin.cookie)).json();
    assert.equal(personalWithoutCapo.capo, 0);
    assert.equal(personalWithoutCapo.sections[0].lines[0][1].chord, 'D/F#');
    for (const invalidFret of ['', '-1', '2.5', '13']) {
      assert.equal((await app.request(detailsPath + '?capo=' + invalidFret, undefined, admin.cookie)).status, 422);
    }
    assert.equal((await app.request(detailsPath, edited, ana.cookie)).status, 404);
    assert.equal((await send('setlist', { songIds, revision: readOnly.setlist.revision }, ana.cookie)).status, 403);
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
    assert.equal(joined.externalUrl, chart.externalUrl);
    assert.equal(joined.capo, 2);
    assert.equal(joined.revision, saved.revision + 1);
    assert.deepEqual(await (await app.request(personalPath, undefined, admin.cookie)).json(), personal);
    const musicianReconnect = states(app, ana.cookie);
    assert.deepEqual((await musicianReconnect.next()).value.song, joined);
    await musicianReconnect.return();

    const capo = { serviceId, songId: id, capo: 5 };
    assert.equal((await app.action('capo', ana.cookie, capo)).status, 403);
    assert.equal((await app.action('capo', admin.cookie, { ...capo, songId: 'nuevo-dia' })).status, 409);
    assert.equal((await app.action('capo', admin.cookie, { ...capo, capo: -1 })).status, 422);
    assert.equal((await app.action('capo', admin.cookie, capo)).status, 204);
    const capoChanged = (await musician.next()).value.song;
    assert.equal(capoChanged.capo, 5);
    assert.equal(capoChanged.shapeToneLabel, joined.shapeToneLabel);
    assert.equal(capoChanged.tone, 'Bb');
    assert.deepEqual(capoChanged.sections, joined.sections);

    const target = { serviceId, songId: id, tone: 'A' };
    assert.equal((await app.action('tone', ana.cookie, target)).status, 403);
    assert.equal((await app.action('tone', admin.cookie, { ...target, songId: 'nuevo-dia' })).status, 409);
    assert.equal((await app.action('tone', admin.cookie, target)).status, 204);
    const transposed = (await musician.next()).value.song;
    assert.equal(transposed.toneLabel, 'A');
    assert.equal(transposed.capo, 5);
    assert.equal(transposed.shapeToneLabel, 'E');
    const liveGuitar = await (await app.request(personalPath + '&tone=A', undefined, admin.cookie)).json();
    assert.equal(liveGuitar.toneLabel, 'A');
    assert.equal(liveGuitar.shapeToneLabel, 'F');
    assert.equal(liveGuitar.capo, 4);
    assert.equal(liveGuitar.sections[0].lines[0][1].chord, 'C/E');
    const privateTone = await (await app.request(personalPath + '&tone=D%23', undefined, admin.cookie)).json();
    assert.equal(privateTone.toneLabel, 'D#');
    assert.equal(privateTone.capo, 4);
    assert.equal(privateTone.shapeToneLabel, 'B');
    assert.equal(privateTone.sections[0].lines[0][1].chord, 'F#/A#');
    assert.deepEqual(await (await app.request(detailsPath, undefined, admin.cookie)).json(), details);
    assert.equal((await app.request(personalPath + '&tone=do', undefined, admin.cookie)).status, 422);
    const afterGuitar = states(app, ana.cookie);
    assert.deepEqual((await afterGuitar.next()).value.song, transposed);
    await afterGuitar.return();
    assert.deepEqual(transposed.sections[0].lines, [
      [{ lyric: 'Canta al ', chord: 'E' }, { lyric: 'Señor', chord: 'B/D#' }],
      [{ lyric: 'Hosanna, ', chord: 'C#m' }, { lyric: 'amén.', chord: 'A' }],
    ]);
    const original = await (await send('songs/' + id)).json();
    assert.equal(original.source, chart.source);
    assert.equal(original.tone, 'G');
    assert.equal(original.capo, 2);
    assert.equal(original.externalUrl, chart.externalUrl);
    assert.equal(original.revision, saved.revision + 1);
    await app.close();

    app = await openApp(database);
    const restored = (await states(app, admin.cookie, true).next()).value;
    assert.deepEqual(restored.setlist.songIds, songIds);
    assert.equal(restored.service.song.tone, 'A');
    assert.equal(restored.service.song.capo, 5);
    assert.equal((await app.action('capo', admin.cookie, { ...capo, capo: 0 })).status, 204);
    assert.equal((await (await send('songs/' + id)).json()).capo, 2);
    const withoutCapo = (await states(app, ana.cookie).next()).value.song;
    assert.equal(withoutCapo.shapeToneLabel, 'A');
    assert.equal(withoutCapo.sections[0].lines[0][1].chord, 'E/G#');
    assert.equal((await app.action('reset-song', ana.cookie, { serviceId, songId: id })).status, 403);
    assert.equal((await app.action('reset-song', admin.cookie, { serviceId, songId: 'nuevo-dia' })).status, 409);
    assert.equal((await app.action('reset-song', admin.cookie, { serviceId, songId: id })).status, 204);
    assert.deepEqual((await states(app, ana.cookie).next()).value.song, joined);
    assert.equal((await app.action('song', admin.cookie, { serviceId, songId: 'nuevo-dia' })).status, 204);
    const nextSong = (await states(app, ana.cookie).next()).value.song;
    assert.equal(nextSong.tone, 'G');
    assert.equal(nextSong.capo, 0);
    assert.equal((await app.action('song', admin.cookie, { serviceId, songId: id })).status, 204);
    const originalProjection = (await states(app, ana.cookie).next()).value.song;
    assert.deepEqual(originalProjection, joined);
    assert.deepEqual(await (await send('songs/' + id)).json(), original);
  } finally {
    await app.close();
  }
});

test('administrators turn on the part buttons and every joined device follows the coordinator', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['elena', 'coordinator'], ['ana', 'musician']]);
  let app = await openApp(database);
  try {
    const admin = (await app.login('cristian')).cookie;
    const coordinator = (await app.login('elena')).cookie;
    const ana = (await app.login('ana')).cookie;
    const path = '/api/settings/song-parts';
    const first = (await states(app, ana, true).next()).value;
    assert.equal(first.songParts, false);
    assert.equal((await app.request(path, { enabled: true })).status, 401);
    assert.equal((await app.request(path, { enabled: true }, coordinator)).status, 403);
    for (const enabled of [1, 'true', null]) assert.equal((await app.request(path, { enabled }, admin)).status, 422);

    const songId = 'nuevo-dia';
    assert.equal((await app.action('start', admin)).status, 204);
    const serviceId = (await states(app, admin).next()).value.id;
    assert.equal((await app.action('join', ana, { serviceId })).status, 204);
    assert.equal((await app.action('song', admin, { serviceId, songId })).status, 204);
    const jump = { serviceId, songId, row: 2, origin: 'b'.repeat(32) };
    assert.equal((await app.action('part', coordinator, jump)).status, 409);
    assert.equal((await app.request(path, { enabled: true }, admin)).status, 204);
    assert.equal((await app.action('part', ana, jump)).status, 403);
    for (const invalid of [{ row: -1 }, { row: 1.5 }, { row: '1' }, { row: 10_000 }, { origin: 'x' }]) {
      assert.equal((await app.action('part', coordinator, { ...jump, ...invalid })).status, 422);
    }
    assert.equal((await states(app, ana).next()).value.part, undefined);
    assert.equal((await app.action('part', coordinator, jump)).status, 204);
    // Quien se reconecta ve la parte señalada, y un cambio de tono la conserva.
    const { part } = (await states(app, ana).next()).value;
    assert.equal(part.row, 2);
    assert.equal(part.origin, jump.origin);
    assert.equal((await app.action('tone', coordinator, { serviceId, songId, tone: 'A' })).status, 204);
    assert.deepEqual((await states(app, ana).next()).value.part, part);
    // Al volver a la canción, el equipo empieza sin ninguna parte señalada.
    for (const next of ['en-tu-presencia', songId]) {
      assert.equal((await app.action('song', coordinator, { serviceId, songId: next })).status, 204);
      assert.equal((await states(app, ana).next()).value.part, undefined);
    }
    assert.equal((await app.action('part', coordinator, jump)).status, 204);
    assert.equal((await app.request(path, { enabled: false }, admin)).status, 204);
    assert.equal((await states(app, ana).next()).value.part, undefined);
    assert.equal((await app.request(path, { enabled: true }, admin)).status, 204);
    await app.close();
    app = await openApp(database);
    assert.equal((await states(app, ana, true).next()).value.songParts, true);
  } finally {
    await app.close();
  }
});

test('only administrators change the highlight that the whole team sees', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['elena', 'coordinator'], ['ana', 'musician']]);
  let app = await openApp(database);
  try {
    const admin = (await app.login('cristian')).cookie;
    const coordinator = (await app.login('elena')).cookie;
    const ana = (await app.login('ana')).cookie;
    const path = '/api/settings/song-highlight';
    const { songHighlight: initial } = (await states(app, ana, true).next()).value;
    const changed = { ...initial, light: { color: '#3366cc', intensity: 40, blinks: 5, speed: 'fast' } };
    assert.equal((await app.request(path, changed)).status, 401);
    assert.equal((await app.request(path, changed, coordinator)).status, 403);
    assert.equal((await app.request(path, changed, ana)).status, 403);
    assert.equal((await app.request(path, { ...changed, dark: { ...initial.dark, color: 'red' } }, admin)).status, 422);
    assert.deepEqual((await states(app, ana, true).next()).value.songHighlight, initial);
    assert.equal((await app.request(path, changed, admin)).status, 204);
    assert.deepEqual((await states(app, ana, true).next()).value.songHighlight, changed);
    await app.close();
    app = await openApp(database);
    assert.deepEqual((await states(app, coordinator, true).next()).value.songHighlight, changed);
  } finally {
    await app.close();
  }
});

test('only administrators can set the shared countdown duration for future projections', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['elena', 'coordinator']]);
  let app = await openApp(database);
  try {
    const admin = (await app.login('cristian')).cookie;
    const coordinator = (await app.login('elena')).cookie;
    const path = '/api/settings/countdown';
    const initial = (await states(app, coordinator, true).next()).value;
    assert.equal(initial.countdownSeconds, 10);
    assert.equal((await app.request(path, { seconds: 25 })).status, 401);
    assert.equal((await app.request(path, { seconds: 25 }, coordinator)).status, 403);
    for (const seconds of [0, 61, 1.5, '15', null]) {
      assert.equal((await app.request(path, { seconds }, admin)).status, 422);
    }
    assert.equal((await app.request(path, { seconds: 25 }, admin)).status, 204);
    await app.close();
    app = await openApp(database);
    const restored = (await states(app, coordinator, true).next()).value;
    assert.equal(restored.countdownSeconds, 25);
    const songId = 'nuevo-dia';
    assert.equal((await app.request('/api/repertoire/setlist', { songIds: [songId], revision: restored.setlist.revision }, coordinator)).status, 204);
    assert.equal((await app.action('start', coordinator)).status, 204);
    const { id: serviceId } = (await states(app, coordinator).next()).value;
    const target = { serviceId, songId };
    const before = Date.now();
    assert.equal((await app.action('countdown', coordinator, target)).status, 204);
    const after = Date.now();
    const { endsAt, remainingMs } = (await states(app, coordinator).next()).value.countdown;
    assert.ok(endsAt >= before + 25_000 && endsAt <= after + 25_000);
    assert.ok(remainingMs > 10_000 && remainingMs <= 25_000);
    const updates = states(app, coordinator, true);
    await updates.next();
    assert.equal((await app.request(path, { seconds: 3 }, admin)).status, 204);
    const updated = (await updates.next()).value;
    assert.equal(updated.countdownSeconds, 3);
    assert.equal(updated.service.countdown.endsAt, endsAt);
    assert.equal((await app.action('cancel-countdown', coordinator, { ...target, endsAt })).status, 204);
    assert.equal((await app.action('countdown', coordinator, target)).status, 204);
    const nextCountdown = (await states(app, coordinator).next()).value.countdown;
    assert.ok(nextCountdown.remainingMs > 0 && nextCountdown.remainingMs <= 3000);
  } finally {
    await app.close();
  }
});

test('shares the next song and its key for ten seconds, then projects it after a restart', { timeout: 20_000 }, async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician']]);
  let app = await openApp(database);
  try {
    const admin = (await app.login('cristian')).cookie;
    const ana = (await app.login('ana')).cookie;
    const initial = (await states(app, admin, true).next()).value;
    const current = 'nuevo-dia';
    const next = 'en-tu-presencia';
    const order = { songIds: [current, next], revision: initial.setlist.revision };
    assert.equal((await app.request('/api/repertoire/setlist', order, admin)).status, 204);
    assert.equal((await app.action('start', admin)).status, 204);
    const { id: serviceId } = (await states(app, admin).next()).value;
    assert.equal((await app.action('song', admin, { serviceId, songId: current })).status, 204);
    const target = { serviceId, songId: next };
    assert.equal((await app.action('countdown', ana, target)).status, 403);
    const startedAt = Date.now();
    assert.equal((await app.action('countdown', admin, target)).status, 204);
    const scheduledAt = Date.now();
    const scheduled = (await states(app, admin).next()).value;
    const { endsAt } = scheduled.countdown;
    assert.ok(endsAt >= startedAt + 10_000 && endsAt <= scheduledAt + 10_000);
    assert.equal(scheduled.songId, current);
    assert.equal(scheduled.countdown.title, 'En tu presencia');
    assert.equal(scheduled.countdown.tone, 'D');

    const invited = (await states(app, ana).next()).value;
    assert.equal(invited.countdown.endsAt, endsAt);
    assert.equal(invited.song, null);
    assert.ok(invited.countdown.remainingMs > 0 && invited.countdown.remainingMs <= 10_000);
    assert.equal((await app.action('join', ana, { serviceId })).status, 204);
    assert.equal((await app.action('countdown', admin, target)).status, 204);
    assert.equal((await states(app, ana).next()).value.countdown.endsAt, endsAt);
    assert.equal((await app.action('cancel-countdown', admin, { ...target, endsAt })).status, 204);
    assert.equal((await states(app, ana).next()).value.countdown, undefined);
    assert.equal((await app.action('countdown', admin, target)).status, 204);
    const rescheduled = (await states(app, admin).next()).value.countdown;

    await app.close();
    app = await openApp(database);
    const coordinator = states(app, admin, false, 14_000);
    const musician = states(app, ana, false, 14_000);
    const restored = await Promise.all([coordinator.next(), musician.next()]);
    for (const { value } of restored) {
      assert.equal(value.countdown.endsAt, rescheduled.endsAt);
      assert.equal(value.songId, current);
    }
    const projected = await Promise.race([
      Promise.all([coordinator.next(), musician.next()]),
      new Promise((_, reject) => setTimeout(() => reject(new Error('La canción no se proyectó al vencer la cuenta.')), 12_000).unref()),
    ]);
    assert.ok(Date.now() >= rescheduled.endsAt);
    for (const { value } of projected) {
      assert.equal(value.songId, next);
      assert.equal(value.song.toneLabel, 'D');
      assert.equal(value.countdown, undefined);
    }
  } finally {
    await app.close();
  }
});

test('keeps the guitar shapes until a live tone is chosen, then keeps the sounding tone', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician']]);
  const app = await openApp(database);
  try {
    const admin = (await app.login('cristian')).cookie;
    const ana = (await app.login('ana')).cookie;
    const songId = 'nuevo-dia';
    const songPath = '/api/repertoire/songs/' + songId;
    const original = await (await app.request(songPath, undefined, admin)).json();
    const song = { ...original, tone: 'D', capo: 0, source: '[D]Letra [D/F#]de prueba [Bm]en dos [A/C#]partes' };
    assert.equal((await app.request(songPath, song, admin, app.url)).status, 204);
    assert.equal((await app.action('start', admin)).status, 204);
    const { id: serviceId } = (await states(app, admin).next()).value;
    const action = (name, details = {}) => app.action(name, admin, { serviceId, songId, ...details });
    assert.equal((await action('song')).status, 204);
    assert.equal((await app.action('join', ana, { serviceId })).status, 204);
    const musician = states(app, ana);

    async function checkProjection(tone, capo, shape, chords) {
      const projected = (await musician.next()).value.song;
      assert.equal(projected.toneLabel, tone);
      assert.equal(projected.capo, capo);
      assert.equal(projected.shapeToneLabel, shape);
      assert.deepEqual(projected.sections[0].lines[0].map(({ chord }) => chord), chords);
    }

    const originalChords = ['D', 'D/F#', 'Bm', 'A/C#'];
    const firstFretChords = ['C#', 'C#/F', 'A#m', 'G#/C'];
    await checkProjection('D', 0, 'D', originalChords);
    assert.equal((await action('capo', { capo: 1 })).status, 204);
    await checkProjection('D#', 1, 'D', originalChords);
    assert.equal((await action('tone', { tone: 'D' })).status, 204);
    await checkProjection('D', 1, 'C#', firstFretChords);
    assert.equal((await action('capo', { capo: 2 })).status, 204);
    await checkProjection('D', 2, 'C', ['C', 'C/E', 'Am', 'G/B']);
    assert.equal((await action('reset-song')).status, 204);
    await checkProjection('D', 0, 'D', originalChords);
    assert.equal((await action('capo', { capo: 1 })).status, 204);
    await checkProjection('D#', 1, 'D', originalChords);

    // Volver a proyectar restablece la configuración guardada. Elegir el mismo tono también lo fija.
    assert.equal((await action('song', { songId: 'en-tu-presencia' })).status, 204);
    await musician.next();
    assert.equal((await action('song')).status, 204);
    await checkProjection('D', 0, 'D', originalChords);
    assert.equal((await action('tone', { tone: 'D' })).status, 204);
    await checkProjection('D', 0, 'D', originalChords);
    assert.equal((await action('capo', { capo: 1 })).status, 204);
    await checkProjection('D', 1, 'C#', firstFretChords);
    const saved = await (await app.request(songPath, undefined, admin)).json();
    assert.equal(saved.capo, 0);
    assert.equal(saved.tone, 'D');
    assert.equal(saved.source, song.source);
  } finally {
    await app.close();
  }
});

test('shares upcoming and past events, covers and reminders with existing and newly registered members', async (t) => {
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
      reminderMinutes: [1440, 15], cover };
    assert.equal((await app.request(endpoint)).status, 401);
    assert.equal((await app.request(endpoint, event, ana)).status, 403);
    assert.equal((await app.request(endpoint, { ...event, date: '2026-02-30' }, coordinator)).status, 422);
    assert.equal((await app.request(endpoint, { ...event, cover: 'RkFLRQ==' }, coordinator)).status, 422);
    const oversized = Buffer.alloc(128 * 1024 + 4);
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
    assert.equal(Object.hasOwn(saved, 'participantIds'), false);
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
    assert.equal((await cachedCover(daniel)).status, 304);
    assert.equal((await app.request(filePath)).status, 401);
    assert.equal((await app.request(filePath, undefined, daniel)).status, 200);
    const visibleEvents = await (await app.request(endpoint, undefined, ana)).json();
    assert.equal(visibleEvents.find((item) => item.id === saved.id).coverPreview, saved.coverPreview);
    assert.equal(visibleEvents.filter((item) => item.coverPreview).length, 1);
    const danielEvents = await (await app.request(endpoint, undefined, daniel)).json();
    assert.deepEqual(danielEvents.find(({ id }) => id === saved.id).reminderMinutes, [15, 1440]);
    await app.close();

    // Simula datos creados cuando cada evento se limitaba a una lista de participantes.
    const db = openDatabase(database);
    try {
      db.prepare('UPDATE calendar_events SET participant_ids = ?').run('["ana"]');
    } finally {
      db.close();
    }

    app = await openApp(database);
    const registration = await app.request('/api/register', { name: 'Nuevo Miembro', username: 'nuevo42',
      position: 'Pianista', password: testPassword, confirmation: testPassword });
    assert.equal(registration.status, 201);
    const newMember = registration.headers.get('set-cookie').split(';')[0];
    assert.deepEqual((await (await app.request(endpoint, undefined, newMember)).json()).map(({ name }) => name),
      ['Servicio anterior', 'Servicio del domingo']);
    assert.equal((await app.request(filePath, undefined, newMember)).status, 200);

    const updatePath = endpoint + '/' + saved.id;
    const changed = { ...event, name: 'Servicio reprogramado',
      reminderMinutes: [30], cover: undefined, revision: saved.revision };
    assert.equal((await app.request(updatePath, changed, ana)).status, 403);
    const edited = await app.request(updatePath, changed, coordinator);
    assert.equal(edited.status, 200);
    const update = await edited.json();
    assert.equal(update.id, saved.id);
    assert.equal(update.revision, saved.revision + 1);
    assert.equal(update.coverPreview, saved.coverPreview);
    assert.equal((await app.request(updatePath, changed, coordinator)).status, 409);
    assert.equal((await app.request(filePath, undefined, ana)).status, 200);
    assert.equal((await app.request(filePath, undefined, daniel)).status, 200);
    const updatedEvents = await (await app.request(endpoint, undefined, daniel)).json();
    assert.deepEqual(updatedEvents.find(({ id }) => id === saved.id).reminderMinutes, [30]);

    const detailedCover = Buffer.concat([Buffer.from(cover, 'base64'), Buffer.alloc(112 * 1024)]);
    const replaced = await app.request(updatePath, { ...changed, revision: update.revision,
      cover: detailedCover.toString('base64') }, coordinator);
    assert.equal(replaced.status, 200);
    const replacement = await replaced.json();
    assert.equal(replacement.hasCover, true);
    assert.equal(Object.hasOwn(replacement, 'coverPreview'), false);
    const calendar = await (await app.request(endpoint, undefined, ana)).json();
    assert.equal(Object.hasOwn(calendar.find(({ id }) => id === saved.id), 'coverPreview'), false);
    const detailedFile = await app.request(filePath + '?v=' + replacement.revision, undefined, ana);
    assert.equal(detailedFile.status, 200);
    assert.notEqual(detailedFile.headers.get('etag'), etag);
    assert.deepEqual(Buffer.from(await detailedFile.arrayBuffer()), detailedCover);

    const deletePath = updatePath + '/delete';
    assert.equal((await app.request(deletePath, { revision: update.revision })).status, 401);
    assert.equal((await app.request(deletePath, { revision: update.revision }, daniel)).status, 403);
    assert.equal((await app.request(deletePath, { revision: saved.revision }, coordinator)).status, 409);
    assert.equal((await app.request(deletePath, { revision: replacement.revision }, coordinator)).status, 204);
    assert.equal((await app.request(deletePath, { revision: replacement.revision }, coordinator)).status, 204);
    assert.equal((await app.request(filePath, undefined, daniel)).status, 404);
    assert.deepEqual((await (await app.request(endpoint, undefined, coordinator)).json()).map(({ name }) => name),
      ['Servicio anterior']);
  } finally {
    await app.close();
  }
});

test('includes the covers of the events in progress and of the next one', () => {
  const db = openDatabase(':memory:');
  try {
    const calendar = createCalendarStore(db);
    const now = Date.UTC(2026, 11, 27, 16);
    for (const [name, minutes] of [['Pasado', -120], ['En curso', -119], ['Próximo', 30], ['Después', 60]]) {
      calendar.create({ name, location: 'Templo', startsAt: now + minutes * 60_000, reminderMinutes: [15],
        coverType: 'image/png', cover: Buffer.from('portada') });
    }
    const withCover = (time) => calendar.list(time).filter(({ coverPreview }) => coverPreview).map(({ name }) => name);
    assert.deepEqual(withCover(now), ['En curso', 'Próximo']);
    assert.deepEqual(withCover(now + 30 * 60_000), ['Próximo', 'Después']);
    assert.deepEqual(withCover(now + 60 * 60_000), ['Próximo', 'Después']);
  } finally {
    db.close();
  }
});

test('notifies an open musician connection about calendar changes and reconnects', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician']]);
  const app = await openApp(database);
  const endpoint = '/api/calendar';
  const notice = 'event: calendar\ndata: changed\n\n';

  async function connect(cookie) {
    const response = await app.request('/api/events', undefined, cookie);
    assert.equal(response.status, 200);
    return response.body.pipeThrough(new TextDecoderStream()).getReader();
  }

  try {
    const coordinator = (await app.login('cristian')).cookie;
    const musician = (await app.login('ana')).cookie;
    const reader = await connect(musician);
    const event = { name: 'Servicio', location: 'Templo', date: '2027-01-03', time: '09:00', reminderMinutes: [] };
    let id;
    let revision;
    try {
      assert.match(await readLiveNotice(reader, notice), /event: heartbeat\ndata: alive\n\n/u);
      const created = await app.request(endpoint, event, coordinator);
      assert.equal(created.status, 201);
      ({ id, revision } = await created.json());
      await readLiveNotice(reader, notice);
      const edited = await app.request(endpoint + '/' + id, { ...event, name: 'Servicio actualizado', revision }, coordinator);
      assert.equal(edited.status, 200);
      ({ revision } = await edited.json());
      await readLiveNotice(reader, notice);
      const calendar = await (await app.request(endpoint, undefined, musician)).json();
      assert.equal(calendar[0].name, 'Servicio actualizado');
      const deleted = await app.request(endpoint + '/' + id + '/delete', { revision }, coordinator);
      assert.equal(deleted.status, 204);
      await readLiveNotice(reader, notice);
    } finally {
      await reader.cancel();
    }

    const created = await app.request(endpoint, { ...event, name: 'Servicio durante el corte' }, coordinator);
    assert.equal(created.status, 201);
    const reconnected = await connect(musician);
    try {
      await readLiveNotice(reconnected, notice);
      const calendar = await (await app.request(endpoint, undefined, musician)).json();
      assert.deepEqual(calendar.map(({ name }) => name), ['Servicio durante el corte']);
    } finally {
      await reconnected.cancel();
    }
  } finally {
    await app.close();
  }
});

test('uses the general setlist and rejects requests for the removed event song feature', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician'], ['daniel', 'musician']]);
  const app = await openApp(database);
  try {
    const admin = (await app.login('cristian')).cookie;
    const daniel = (await app.login('daniel')).cookie;
    const event = { name: 'Ensayo', location: 'Templo', date: '2026-12-06', time: '19:00',
      reminderMinutes: [] };
    const saved = await (await app.request('/api/calendar', event, admin)).json();
    const endpoint = '/api/calendar/' + saved.id;
    const initial = (await states(app, admin, true).next()).value.setlist;
    const selected = { songIds: ['nuevo-dia'], revision: initial.revision };
    assert.equal((await app.request(endpoint + '/setlist', undefined, admin)).status, 404);
    assert.equal((await app.request(endpoint + '/setlist', selected, admin)).status, 404);
    assert.equal((await app.request(endpoint + '/songs/en-tu-presencia', undefined, admin)).status, 404);
    assert.equal((await app.action('start', admin, { eventId: saved.id })).status, 422);
    assert.equal((await states(app, admin, true).next()).value.service, null);
    assert.equal((await app.request('/api/repertoire/setlist', selected, admin)).status, 204);

    assert.equal((await app.action('start', admin)).status, 204);
    const { service, setlist } = (await states(app, admin, true).next()).value;
    assert.deepEqual(setlist.songIds, selected.songIds);
    assert.equal((await app.action('join', daniel, { serviceId: service.id })).status, 204);
    assert.equal((await app.action('song', admin, { serviceId: service.id, songId: 'nuevo-dia' })).status, 204);
    assert.equal((await states(app, daniel, true).next()).value.service.song.id, 'nuevo-dia');
  } finally {
    await app.close();
  }
});

async function readLiveNotice(reader, notice) {
  let chunk = '';
  while (!chunk.includes(notice)) {
    const next = await reader.read();
    assert.equal(next.done, false);
    chunk += next.value;
  }
  return chunk;
}

function readChatNotice(reader, id) {
  return readLiveNotice(reader, `event: chat\ndata: ${id}\n\n`);
}

test('keeps profile photos private to the signed-in account and persists them across logins', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician']]);
  const app = await openApp(database);
  const photo = [
    '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/',
    '2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAH',
    'wAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcY',
    'GRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT',
    '1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSEx',
    'BhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOU',
    'lZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==',
  ].join('');
  try {
    const endpoint = '/api/profile';
    assert.equal((await app.request(endpoint)).status, 401);
    assert.equal((await app.request(endpoint, { photo })).status, 401);
    const ana = (await app.login('ana')).cookie;
    const cristian = (await app.login('cristian')).cookie;
    const empty = { name: 'ana', username: 'ana', position: '', photo: null };
    assert.deepEqual(await (await app.request(endpoint, undefined, ana)).json(), empty);
    const avatarPath = '/api/chat/avatars/ana';
    assert.equal((await app.request(avatarPath)).status, 401);
    const message = await app.request('/api/chat', { text: 'Hola, equipo', clientId: 'a'.repeat(32) }, ana);
    assert.equal(message.status, 201);
    assert.equal((await message.json()).hasAvatar, 0);
    assert.equal((await app.request(avatarPath, undefined, cristian)).status, 404);
    assert.equal((await app.request(endpoint, { photo: 'bm90LWEtanBlZw==' }, ana)).status, 422);
    const updated = await app.request(endpoint, { photo, id: 'cristian' }, ana);
    assert.equal(updated.status, 200);
    assert.deepEqual(await updated.json(), { ...empty, photo });
    assert.equal((await (await app.request(endpoint, undefined, cristian)).json()).photo, null);
    const chat = await (await app.request('/api/chat', undefined, cristian)).json();
    assert.equal(chat.messages[0].hasAvatar, 1);
    const avatar = await app.request(avatarPath, undefined, cristian);
    assert.equal(avatar.headers.get('content-type'), 'image/jpeg');
    assert.equal(avatar.headers.get('cache-control'), 'private, no-cache');
    assert.deepEqual(Buffer.from(await avatar.arrayBuffer()), Buffer.from(photo, 'base64'));
    const nextLogin = (await app.login('ana')).cookie;
    assert.equal((await (await app.request(endpoint, undefined, nextLogin)).json()).photo, photo);
    assert.deepEqual(await (await app.request(endpoint, { photo: null }, nextLogin)).json(), empty);
    assert.equal((await app.request(avatarPath, undefined, cristian)).status, 404);
  } finally {
    await app.close();
  }
});

test('registers a member with a chosen username and displays their first name', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator']]);
  const origin = 'https://ministros.example.test';
  const delivered = [];
  const deliver = async (device, payload) => delivered.push({ endpoint: device.endpoint, payload: JSON.parse(payload) });
  let app = await openApp(database, false, origin, deliver);
  try {
    const admin = (await app.login('cristian')).cookie;
    const directorPhone = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/director',
      keys: { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') },
    };
    const push = '/api/chat/notifications';
    assert.equal((await app.request(push, { action: 'enable', subscription: directorPhone }, admin, origin)).status, 200);
    assert.equal((await app.request('/api/invitations', {}, admin, origin)).status, 404);
    const route = '/api/register';
    const account = {
      name: 'Mariana López', username: 'Mari.Bat_7', position: 'Baterista', password: testPassword,
      confirmation: testPassword, role: 'coordinator',
    };
    const register = (body, cookie) => app.request(route, body, cookie, origin);
    assert.equal((await register({ ...account, username: 'mari bat' })).status, 422);
    assert.equal((await register({ ...account, username: 'Cristian' })).status, 409);
    assert.equal((await register({ ...account, confirmation: 'incorrecta' })).status, 422);
    assert.equal((await register({ ...account, position: 'Servicio escrito a mano' })).status, 422);
    assert.equal((await register(account, admin)).status, 409);
    const chatRoute = '/api/chat';
    const oldMessage = await (await app.request(chatRoute, { text: 'Antes del registro', clientId: 'b'.repeat(32) }, admin, origin)).json();
    const stream = await app.request('/api/events', undefined, admin);
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    await readChatNotice(reader, 0);
    const responses = await Promise.all([register(account), register({ ...account, username: 'mari.bat_7' })]);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409]);
    const joined = responses.find(({ status }) => status === 201);
    const session = await joined.json();
    const cookie = joined.headers.get('set-cookie').split(';')[0];
    assert.equal(session.user.role, 'musician');
    assert.equal(session.user.name, 'Mariana');
    assert.equal(session.user.username, 'mari.bat_7');
    assert.equal(session.user.position, 'Baterista');
    assert.equal(session.invited, true);
    const team = (await states(app, admin, true).next()).value.musicians;
    assert.deepEqual(team.find(({ id }) => id === session.user.id), { id: session.user.id, name: 'Mariana', role: 'Baterista' });
    assert.deepEqual(delivered, [{
      endpoint: directorPhone.endpoint, payload: { type: 'member', name: 'Mariana', position: 'Baterista' },
    }]);
    const history = async (query = '', viewer = cookie) => (await (await app.request(chatRoute + query, undefined, viewer)).json());
    const { messages: [welcome] } = await history();
    assert.equal(welcome.authorId, null);
    assert.equal(welcome.authorName, 'Ministros');
    assert.equal(welcome.body, '¡Te damos la bienvenida, Mariana! Este es el chat del grupo. Todo lo que escribas aquí lo pueden ver todos los miembros.');
    await readChatNotice(reader, welcome.id);
    await reader.cancel();
    for (const query of ['', '?after=0', '?before=9999', '?unreadAfter=0']) {
      assert.deepEqual((await history(query)).messages, [welcome]);
    }
    assert.equal((await history('?unreadAfter=0')).firstUnreadId, welcome.id);
    assert.deepEqual(await history('?countAfter=0'), { count: 1 });
    const own = { text: 'Hola, equipo', clientId: 'a'.repeat(32) };
    const message = await (await app.request(chatRoute, own, cookie, origin)).json();
    assert.equal(message.authorName, 'Mariana');
    const greeting = await (await app.request(chatRoute, { text: 'Bienvenida', clientId: 'c'.repeat(32) }, admin, origin)).json();
    assert.deepEqual((await history('?unreadAfter=0')).messages.map(({ id }) => id), [welcome.id, message.id, greeting.id]);
    assert.deepEqual(await history('?countAfter=0'), { count: 2 });
    assert.equal((await app.request(chatRoute + '/clear', {}, undefined, origin)).status, 401);
    const cleared = await app.request(chatRoute + '/clear', { userId: 'cristian' }, cookie, origin);
    assert.deepEqual(await cleared.json(), { hiddenThrough: greeting.id });
    assert.deepEqual((await history('?after=0')).messages, []);
    assert.deepEqual(await history('?countAfter=0'), { count: 0 });
    assert.deepEqual((await history('', admin)).messages.map(({ id }) => id), [oldMessage.id, welcome.id, message.id, greeting.id]);
    assert.equal((await app.request(chatRoute, own, cookie, origin)).status, 409);
    await app.close();
    app = await openApp(database, false, origin, deliver);
    assert.equal((await app.login('MARI.BAT_7')).session.user.id, session.user.id);
    const next = await (await app.request(chatRoute, { text: 'Mensaje nuevo', clientId: 'd'.repeat(32) }, admin, origin)).json();
    assert.deepEqual((await history()).messages.map(({ id }) => id), [next.id]);
    assert.equal((await app.request('/api/login', { username: 'Mariana López', password: testPassword }, undefined, origin)).status, 401);
    assert.equal((await app.login('cristian')).session.user.role, 'coordinator');
  } finally {
    await app.close();
  }
});

test('keeps legacy musical positions and delivers administrator changes without modifying access', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['director', 'coordinator'], ['ana', 'musician'], ['invitado', 'musician']]);
  const previous = openDatabase(database);
  try {
    previous.exec(`
      ALTER TABLE accounts DROP COLUMN musical_position;
      INSERT INTO invited_members (account_id, position) VALUES ('ana', 'Piano y voz');
    `);
  } finally {
    previous.close();
  }
  let app = await openApp(database);
  try {
    const { cookie: admin } = await app.login('cristian');
    const { cookie: director } = await app.login('director');
    const { cookie: ana, session } = await app.login('ana');
    const { cookie: guest } = await app.login('invitado');
    const change = (cookie, id, position) => app.request('/api/members/position', { id, position }, cookie, app.url);
    assert.equal(session.user.position, 'Piano y voz');
    assert.equal((await change(ana, 'ana', 'Bajista')).status, 403);
    assert.equal((await change(director, 'ana', 'Bajista')).status, 403);
    assert.equal((await change(admin, 'ana', 'Texto libre')).status, 422);

    const stream = await app.request('/api/events', undefined, ana);
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    try {
      await readChatNotice(reader, 0);
      assert.equal((await change(admin, 'ana', 'Tecladista')).status, 204);
      let update = '';
      while (!update.includes('"position":"Tecladista"')) {
        const chunk = await reader.read();
        assert.equal(chunk.done, false);
        update += chunk.value;
      }
      assert.match(update, /event: account-access\ndata: /u);
    } finally {
      await reader.cancel();
    }
    assert.equal((await change(admin, 'invitado', 'Guitarrista')).status, 204);
    const guestSession = await (await app.request('/api/session', undefined, guest)).json();
    assert.equal(guestSession.user.position, 'Guitarrista');
    assert.equal(guestSession.invited, false);
    const roster = (await states(app, admin, true).next()).value.musicians;
    assert.equal(roster.find(({ id }) => id === 'ana').role, 'Tecladista');
    await app.close();
    app = await openApp(database);
    const after = (await app.login('ana')).session;
    assert.equal(after.user.position, 'Tecladista');
    assert.equal(after.user.role, 'musician');
  } finally {
    await app.close();
  }
});

test('saves all changes together and rejects the entire member edit if one change is invalid or forbidden', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['director', 'coordinator'], ['ana', 'musician']]);
  const app = await openApp(database);
  try {
    const { cookie: admin } = await app.login('cristian');
    const { cookie: director } = await app.login('director');
    const { cookie: ana } = await app.login('ana');
    const edits = { id: 'ana', role: 'coordinator', isAdmin: true, position: 'Tecladista',
      password: 'ClaveNueva-42', confirmation: 'ClaveNueva-42' };
    const save = (body, cookie = admin) => app.request('/api/members/update', body, cookie, app.url);
    assert.equal((await save({ id: 'ana' })).status, 422);
    assert.equal((await save({ ...edits, confirmation: 'Incorrecta' })).status, 422);
    assert.equal((await save({ id: 'ana', role: 'coordinator', position: 'Pianista' }, director)).status, 403);
    const before = (await (await app.request('/api/session', undefined, ana)).json()).user;
    assert.equal(before.position, '');
    assert.equal(before.role, 'musician');
    assert.equal(before.isAdmin, false);
    assert.equal((await save(edits)).status, 204);
    assert.equal((await app.request('/api/session', undefined, ana)).status, 401);
    const login = await app.request('/api/login', { username: 'ana', password: edits.password });
    assert.equal(login.status, 200);
    const { user } = await login.json();
    assert.equal(user.role, 'coordinator');
    assert.equal(user.isAdmin, true);
    assert.equal(user.position, 'Tecladista');
    assert.equal((await save({ id: 'cristian', position: 'Bajista' })).status, 204);
    const self = (await (await app.request('/api/session', undefined, admin)).json()).user;
    assert.equal(self.position, 'Bajista');
  } finally {
    await app.close();
  }
});

test('gives administrators the coordinator functions and restricts account removal and password resets', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician'], ['daniel', 'musician']]);
  const app = await openApp(database);
  const change = (action, cookie, body) => app.request('/api/members/' + action, body, cookie, app.url);
  try {
    const { cookie: admin, session } = await app.login('cristian');
    const { cookie: ana } = await app.login('ana');
    const { cookie: daniel } = await app.login('daniel');
    assert.equal(session.user.role, 'coordinator');
    assert.equal(session.user.isAdmin, true);
    assert.equal((await app.request('/api/members', undefined, ana)).status, 403);
    assert.equal((await change('access', ana, { id: 'ana', role: 'coordinator' })).status, 403);

    const stream = await app.request('/api/events', undefined, ana);
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    await readChatNotice(reader, 0);
    assert.equal((await change('access', admin, { id: 'ana', role: 'coordinator' })).status, 204);
    let accessUpdate = '';
    while (!accessUpdate.includes('"role":"coordinator"')) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      accessUpdate += chunk.value;
    }
    assert.match(accessUpdate, /event: account-access\ndata: /u);
    await reader.cancel();
    assert.equal((await app.action('start', ana)).status, 204);
    assert.equal((await change('access', ana, { id: 'daniel', role: 'musician', isAdmin: true })).status, 403);
    assert.equal((await change('access', ana, { id: 'daniel', role: 'coordinator' })).status, 403);
    assert.equal((await change('update', ana, { id: 'daniel', role: 'coordinator' })).status, 403);
    assert.equal((await change('position', ana, { id: 'daniel', position: 'Bajista' })).status, 403);
    // El coordinador consulta la lista, sin nada que pueda cambiar.
    for (const member of await (await app.request('/api/members', undefined, ana)).json()) {
      assert.deepEqual([member.canChangeAccess, member.canResetPassword, member.canDelete], [false, false, false]);
    }
    assert.equal((await change('delete', ana, { id: 'daniel' })).status, 403);
    const password = { password: 'ClaveNueva-42', confirmation: 'ClaveNueva-42' };
    assert.equal((await change('password', ana, { id: 'daniel', ...password })).status, 403);

    assert.equal((await change('access', admin, { id: 'ana', role: 'musician', isAdmin: true })).status, 204);
    // Un administrador siempre puede dirigir el servicio, aunque se pida guardarlo como músico.
    assert.equal((await app.action('start', ana)).status, 204);
    const members = await (await app.request('/api/members', undefined, ana)).json();
    assert.equal(members.find(({ id }) => id === 'ana').isAdmin, true);
    assert.equal(members.find(({ id }) => id === 'ana').role, 'coordinator');
    assert.equal(members.find(({ id }) => id === 'cristian').canDelete, false);
    assert.equal((await change('delete', ana, { id: 'cristian' })).status, 403);
    assert.equal((await change('access', ana, { id: 'daniel', role: 'musician', isAdmin: true })).status, 204);
    assert.equal((await change('password', ana, { id: 'daniel', ...password })).status, 204);
    assert.equal((await app.request('/api/session', undefined, daniel)).status, 401);
    assert.equal((await app.request('/api/login', { username: 'daniel', password: testPassword })).status, 401);
    const relogin = await app.request('/api/login', { username: 'daniel', password: password.password });
    assert.equal(relogin.status, 200);
    const newCookie = relogin.headers.get('set-cookie').split(';')[0];
    const posted = await app.request('/api/chat', { text: 'Hola', clientId: 'a'.repeat(32) }, newCookie, app.url);
    assert.equal(posted.status, 201);
    assert.equal((await change('delete', admin, { id: 'daniel' })).status, 204);
    assert.equal((await app.request('/api/session', undefined, newCookie)).status, 401);
    assert.equal((await app.request('/api/login', { username: 'daniel', password: password.password })).status, 401);
    const remaining = await (await app.request('/api/members', undefined, admin)).json();
    assert.equal(remaining.some(({ id }) => id === 'daniel'), false);
    const chat = await (await app.request('/api/chat', undefined, admin)).json();
    assert.equal(chat.messages.at(-1).body, 'Hola');
  } finally {
    await app.close();
  }
});

test('sends private chat notifications only to enabled devices and persists their settings', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician'], ['invitado', 'musician']]);
  const origin = 'https://ministros.example.test';
  const deliveries = [];
  const deliver = async (subscription, payload, options) => {
    deliveries.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload), subject: options.vapidDetails.subject });
    if (subscription.endpoint.endsWith('/expired')) throw Object.assign(new Error('Expired subscription'), { statusCode: 410 });
  };
  let app = await openApp(database, false, origin, deliver);
  try {
    const admin = (await app.login('cristian')).cookie;
    const ana = (await app.login('ana')).cookie;
    const guest = (await app.login('invitado')).cookie;
    const route = '/api/chat/notifications';
    const push = (body, cookie = ana) => app.request(route, body, cookie, origin);
    const makeSubscription = (device) => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/' + device,
      keys: { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') },
    });
    const phone = makeSubscription('phone');
    const tablet = makeSubscription('expired');
    const own = makeSubscription('own');
    const previousAccount = makeSubscription('previous-account');
    const status = async (subscription) => (await push({ action: 'status', endpoint: subscription.endpoint })).json();
    const message = (clientId, text = 'Hola, equipo', subscription) =>
      app.request('/api/chat', { text, clientId: clientId.repeat(32), subscription }, admin, origin);

    assert.equal((await app.request(route)).status, 401);
    assert.equal((await app.request(route, undefined, guest)).status, 403);
    const { publicKey } = await (await app.request(route, undefined, ana)).json();
    assert.equal(Buffer.from(publicKey, 'base64url').length, 65);
    assert.equal((await push({ action: 'enable', subscription: { ...phone, endpoint: 'https://127.0.0.1/' } })).status, 422);
    assert.equal((await app.request(route, { action: 'enable', subscription: phone }, ana, 'https://other.example.test')).status, 403);
    for (const device of [phone, tablet]) assert.deepEqual(await (await push({ action: 'enable', subscription: device })).json(), { enabled: true });
    assert.equal((await push({ action: 'enable', subscription: own }, admin)).status, 200);
    assert.equal((await push({ action: 'enable', subscription: previousAccount })).status, 200);

    await app.close();
    app = await openApp(database, false, origin, deliver);
    assert.deepEqual(await (await app.request(route, undefined, ana)).json(), { publicKey });
    assert.deepEqual(await status(phone), { enabled: true });
    const differentKeys = { ...previousAccount, keys: phone.keys };
    await push({ action: 'reconcile', subscription: differentKeys }, admin);
    assert.deepEqual(await status(previousAccount), { enabled: true });
    const reconciled = await push({ action: 'reconcile', subscription: previousAccount }, admin);
    assert.deepEqual(await reconciled.json(), { enabled: false });
    assert.deepEqual(await status(previousAccount), { enabled: false });
    assert.deepEqual(await (await push({ action: 'reconcile', subscription: own }, admin)).json(), { enabled: true });
    const firstMessage = await message('a', '🎵'.repeat(241));
    assert.equal(firstMessage.status, 201);
    const { id } = await firstMessage.json();
    assert.equal((await message('a')).status, 200);
    assert.deepEqual(deliveries.map(({ endpoint }) => endpoint).sort(), [phone.endpoint, tablet.endpoint].sort());
    for (const { payload, subject } of deliveries) {
      assert.deepEqual(payload, { type: 'chat', id, authorId: 'cristian', author: 'cristian', body: '🎵'.repeat(240) + '…' });
      assert.equal(subject, origin + '/');
    }
    assert.deepEqual(await status(tablet), { enabled: false });
    // Simula una suscripción vieja que todavía existe al publicar.
    assert.equal((await push({ action: 'enable', subscription: previousAccount })).status, 200);
    const secondMessage = await message('d', 'Recuerden lo de mañana', previousAccount);
    assert.equal(secondMessage.status, 201);
    const second = await secondMessage.json();
    assert.equal(deliveries.length, 3);
    assert.equal(deliveries.at(-1).endpoint, phone.endpoint);
    assert.deepEqual(await status(previousAccount), { enabled: false });
    assert.deepEqual(deliveries.at(-1).payload, {
      type: 'chat', id: second.id, authorId: 'cristian', author: 'cristian', body: 'Recuerden lo de mañana',
    });
    assert.deepEqual(await (await push({ action: 'disable', endpoint: phone.endpoint })).json(), { enabled: false });
    assert.equal((await message('b')).status, 201);
    assert.equal(deliveries.length, 3);

    assert.equal((await push({ action: 'enable', subscription: phone })).status, 200);
    assert.equal((await app.request('/api/logout', {}, ana, origin)).status, 204);
    assert.equal((await message('c')).status, 201);
    assert.equal(deliveries.length, 3);
  } finally {
    await app.close();
  }
});

test('notifies the rest of the team once about new events and songs', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician']]);
  const origin = 'https://ministros.example.test';
  const deliveries = [];
  const app = await openApp(database, false, origin, async ({ endpoint }, payload, { TTL }) => {
    deliveries.push({ device: endpoint.split('/').at(-1), TTL, ...JSON.parse(payload) });
  });
  try {
    const admin = (await app.login('cristian')).cookie;
    const ana = (await app.login('ana')).cookie;
    for (const [device, cookie] of [['director', admin], ['ana', ana]]) {
      const subscription = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/' + device,
        keys: { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') },
      };
      assert.equal((await app.request('/api/chat/notifications', { action: 'enable', subscription }, cookie, origin)).status, 200);
    }

    const event = { name: 'Ensayo general', location: 'Templo', date: '2027-01-08', time: '19:30', reminderMinutes: [] };
    const created = await app.request('/api/calendar', event, admin, origin);
    assert.equal(created.status, 201);
    const { id, revision } = await created.json();
    const [{ date, ...eventNotice }] = deliveries;
    assert.deepEqual(eventNotice, { device: 'ana', TTL: 86400, type: 'event', id, name: 'Ensayo general', location: 'Templo' });
    assert.match(date, /^viernes,? 8 de enero.*7:30/u);
    assert.equal((await app.request('/api/calendar', event, ana, origin)).status, 403);
    assert.equal((await app.request(`/api/calendar/${id}`, { ...event, name: 'Ensayo', revision }, admin, origin)).status, 200);
    assert.equal(deliveries.length, 1);

    const songId = '0b7f3c52-6a0e-4c1d-9a57-2f1f0c9d4e11';
    const song = { title: 'Canción nueva', artist: 'Grupo', tone: 'G', mode: 'major', capo: 0, source: '[G]Letra de prueba' };
    // Reintentar o corregir la misma canción no repite el aviso.
    for (const title of [song.title, song.title, 'Canción corregida']) {
      assert.equal((await app.request(`/api/repertoire/imports/${songId}`, { ...song, title }, admin, origin)).status, 200);
    }
    assert.deepEqual(deliveries.slice(1), [{ device: 'ana', TTL: 86400, type: 'song', id: songId, title: 'Canción nueva', artist: 'Grupo' }]);
  } finally {
    await app.close();
  }
});

test('edits, hides and removes chat messages with the correct ownership and visibility', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician'], ['daniel', 'musician']]);
  const previous = openDatabase(database);
  try {
    previous.exec(`
      CREATE TABLE group_chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        author_id TEXT NOT NULL REFERENCES accounts(id),
        author_name TEXT NOT NULL,
        client_id TEXT NOT NULL,
        body TEXT NOT NULL,
        sent_at INTEGER NOT NULL,
        UNIQUE (author_id, client_id)
      ) STRICT;
    `);
    previous.prepare('INSERT INTO group_chat_messages VALUES (1, ?, ?, ?, ?, ?)').run(
      'cristian', 'Cristian', 'a'.repeat(32), 'Mensaje anterior', 100,
    );
  } finally {
    previous.close();
  }

  let app = await openApp(database);
  try {
    const { cookie: author } = await app.login('cristian');
    const { cookie: ana } = await app.login('ana');
    const { cookie: daniel } = await app.login('daniel');
    const update = (viewer, id, action, text) => app.request(`/api/chat/messages/${id}/${action}`, { text }, viewer);
    const history = async (viewer, query = '') => (await app.request('/api/chat' + query, undefined, viewer)).json();
    const notice = 'event: chat-change\ndata: changed\n\n';
    const stream = await app.request('/api/events', undefined, daniel);
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    try {
      await readLiveNotice(reader, notice);
      assert.equal((await history(daniel)).messages[0].editedAt, null);
      assert.equal((await update(undefined, 1, 'hide')).status, 401);
      assert.equal((await update(ana, 1, 'edit', 'Ajeno')).status, 403);
      assert.equal((await update(ana, 1, 'delete')).status, 403);
      assert.equal((await update(author, 1, 'edit', '  ')).status, 422);
      assert.equal((await update(author, 1, 'edit', '  Editado  ')).status, 204);
      await readLiveNotice(reader, notice);
      const [edited] = (await history(daniel, '?after=0')).messages;
      assert.equal(edited.body, 'Editado');
      assert.equal(edited.sentAt, 100);
      assert.ok(edited.editedAt > edited.sentAt);
      assert.equal((await history(ana, '?countAfter=0')).count, 1);
      assert.equal((await update(ana, 1, 'hide')).status, 204);
      assert.deepEqual((await history(ana, '?unreadAfter=0')).messages, []);
      assert.equal((await history(ana, '?countAfter=0')).count, 0);
      assert.equal((await history(author)).messages[0].body, 'Editado');
      assert.equal((await history(daniel)).messages.length, 1);
      assert.equal((await update(author, 1, 'edit', 'Otra edición')).status, 204);
      await readLiveNotice(reader, notice);
      assert.deepEqual((await history(ana, '?before=2')).messages, []);
    } finally {
      await reader.cancel();
    }

    await app.close();
    app = await openApp(database);
    assert.deepEqual((await history(ana)).messages, []);
    assert.equal((await history(daniel)).messages[0].body, 'Otra edición');
    assert.equal((await update(author, 1, 'delete')).status, 204);
    assert.deepEqual((await history(daniel)).messages, []);
    assert.deepEqual((await history(author)).messages, []);
    const retry = await app.request('/api/chat', { text: 'Mensaje anterior', clientId: 'a'.repeat(32) }, author);
    assert.equal(retry.status, 409);
  } finally {
    await app.close();
  }
});

test('shares a private group chat through live notices and preserves ordered history across restarts', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician'], ['invitado', 'musician']]);
  let app = await openApp(database);
  try {
    const admin = (await app.login('cristian')).cookie;
    const ana = (await app.login('ana')).cookie;
    const guest = (await app.login('invitado')).cookie;
    const endpoint = '/api/chat';
    const payload = { text: '  Hola, equipo  ', clientId: 'a'.repeat(32), authorId: 'invitado' };
    assert.equal((await app.request(endpoint)).status, 401);
    assert.equal((await app.request(endpoint, undefined, guest)).status, 403);
    assert.equal((await app.request(endpoint, payload, guest)).status, 403);
    assert.equal((await app.request(endpoint, { ...payload, text: '   ' }, admin)).status, 422);
    assert.equal((await app.request(endpoint + '?before=2&after=1', undefined, ana)).status, 422);
    assert.equal((await app.request(endpoint + '/clear', { everyone: true }, ana)).status, 403);

    const stream = await app.request('/api/events', undefined, ana);
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    try {
      assert.match(await readChatNotice(reader, 0), /"service":null/u);
      const posted = await app.request(endpoint, payload, admin);
      assert.equal(posted.status, 201);
      const first = await posted.json();
      assert.equal(first.authorId, 'cristian');
      assert.equal(first.body, 'Hola, equipo');
      await readChatNotice(reader, first.id);
      const retry = await app.request(endpoint, payload, admin);
      assert.equal(retry.status, 200);
      assert.deepEqual(await retry.json(), first);
      const reply = await app.request(endpoint, { ...payload, text: 'Aquí estamos' }, ana);
      assert.equal(reply.status, 201);
      assert.equal((await reply.json()).authorId, 'ana');
      await readChatNotice(reader, 0);
    } finally {
      await reader.cancel();
    }

    for (let index = 0; index < 60; index++) {
      const clientId = index.toString(16).padStart(32, '0');
      assert.equal((await app.request(endpoint, { text: 'Mensaje ' + index, clientId }, admin)).status, 201);
    }
    const page = await (await app.request(endpoint, undefined, ana)).json();
    assert.equal(page.messages.length, 60);
    assert.equal(page.hasMore, true);
    const earlier = await (await app.request(endpoint + '?before=' + page.messages[0].id, undefined, ana)).json();
    assert.deepEqual(earlier.messages.map(({ body }) => body), ['Hola, equipo', 'Aquí estamos']);
    assert.equal(earlier.hasMore, false);
    const readId = page.messages[39].id;
    const firstUnreadId = page.messages[40].id;
    const newest = page.messages.at(-1).id;
    assert.deepEqual(await (await app.request(endpoint + '?countAfter=' + readId, undefined, ana)).json(), { count: 20 });
    assert.deepEqual(await (await app.request(endpoint + '?countAfter=' + readId, undefined, admin)).json(), { count: 0 });
    const opened = await (await app.request(endpoint + '?unreadAfter=' + readId, undefined, ana)).json();
    assert.equal(opened.unreadCount, 20);
    assert.equal(opened.firstUnreadId, firstUnreadId);
    assert.equal(opened.messages.find(({ id }) => id === firstUnreadId - 1)?.id, readId);
    assert.equal(opened.messages.at(-1).id, newest);
    assert.equal(opened.hasOlder, true);
    assert.equal(opened.hasMore, false);
    const allUnread = await (await app.request(endpoint + '?unreadAfter=0', undefined, ana)).json();
    assert.equal(allUnread.unreadCount, 61);
    assert.equal(allUnread.firstUnreadId, earlier.messages[0].id);
    assert.equal(allUnread.hasMore, true);
    const reopened = await (await app.request(endpoint + '?unreadAfter=' + newest, undefined, ana)).json();
    assert.equal(reopened.unreadCount, 0);
    assert.equal(reopened.firstUnreadId, null);
    assert.equal(reopened.hasMore, false);
    await app.close();
    app = await openApp(database);
    const reconnected = await app.request('/api/events', undefined, ana);
    const reconnectReader = reconnected.body.pipeThrough(new TextDecoderStream()).getReader();
    try {
      await readChatNotice(reconnectReader, page.messages.at(-1).id);
    } finally {
      await reconnectReader.cancel();
    }
    const catchup = await (await app.request(endpoint + '?after=' + (page.messages.at(-1).id - 1), undefined, ana)).json();
    assert.deepEqual(catchup.messages, [page.messages.at(-1)]);
    assert.equal(catchup.hasMore, false);
  } finally {
    await app.close();
  }
});

test('extends a session while it is used and ends it after eight idle hours', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const hour = 60 * 60_000;
  const db = openDatabase(':memory:');
  try {
    const auth = createAuthStore(db);
    await auth.addAccount({ id: 'ana', name: 'Ana', role: 'musician', password: testPassword });
    const token = auth.createSession('ana');
    for (let used = 0; used < 6; used++) {
      t.mock.timers.tick(5 * hour);
      assert.deepEqual({ ...auth.getSession(token) }, { id: 'ana', name: 'Ana', role: 'musician', isAdmin: 0 });
    }
    t.mock.timers.tick(8 * hour + 1);
    assert.equal(auth.getSession(token), undefined);
  } finally {
    db.close();
  }
});

test('keeps the session cookie longer than the server session and renews it when the app opens', async (t) => {
  const app = await openApp(await fixture(t, [['ana', 'musician']]));
  openApps.get(t).push({ close: () => app.close() });
  const { cookie } = await app.login('ana');
  const opened = await app.request('/api/session', undefined, cookie);
  assert.equal(opened.status, 200);
  assert.ok(opened.headers.get('set-cookie').startsWith(cookie + ';'));
  assert.match(opened.headers.get('set-cookie'), /Max-Age=2592000;/);
  assert.equal((await app.request('/api/session')).headers.get('set-cookie'), null);
});

test('lets the team sign in together and limits failed attempts by user and device', async (t) => {
  const names = ['ana', 'daniel', 'eva', 'luis', 'marta', 'cristian'];
  const app = await openApp(await fixture(t, names.map((name) => [name, 'musician'])));
  openApps.get(t).push({ close: () => app.close() });
  const signIn = (username, password, address) => fetch(app.url + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': address },
    body: JSON.stringify({ username, password }),
  }).then(({ status }) => status);

  assert.deepEqual(await Promise.all(names.map((name) => signIn(name, testPassword, '10.0.0.1'))), names.map(() => 200));
  const attempts = await Promise.all(Array.from({ length: 14 }, () => signIn('ana', 'incorrecta', '10.0.0.9')));
  // Dos verificaciones pueden estar en curso al alcanzar el límite.
  const rejected = attempts.filter((status) => status === 429).length;
  assert.ok(rejected >= 3 && rejected <= 4);
  // Cambiar mayúsculas o inventar un origen anterior no reinicia el límite.
  assert.equal(await signIn(' ANA ', testPassword, '1.2.3.4, 10.0.0.9'), 429);
  assert.equal(await signIn('ana', testPassword, '10.0.0.2'), 200);
  assert.equal(await signIn('daniel', testPassword, '10.0.0.9'), 200);
});

test('keeps the repertoire of the day within the setlist and only for coordinators', async (t) => {
  const app = await openApp(await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician']]));
  openApps.get(t).push({ close: () => app.close() });
  const { cookie } = await app.login('cristian');
  const ana = await app.login('ana');
  const stream = states(app, cookie, true);
  openApps.get(t).unshift({ close: () => stream.return() });
  const { setlist, today } = (await stream.next()).value;
  assert.deepEqual(today, { songIds: [], revision: 1 });
  const [first, second] = setlist.songIds;
  const save = async (body, session = cookie) => (await app.request('/api/repertoire/today', body, session)).status;

  assert.equal(await save({ songId: first, included: true }, ana.cookie), 403);
  assert.equal(await save({ songId: 'no-existe', included: true }), 422);
  assert.equal(await save({ songId: first }), 422);
  assert.equal(await save({ songId: first, included: true }), 204);
  assert.deepEqual((await stream.next()).value.today.songIds, [first]);
  // Repetir la orden no duplica la canción.
  assert.equal(await save({ songId: first, included: true }), 204);
  assert.deepEqual((await stream.next()).value.today.songIds, [first]);
  assert.equal(await save({ songId: second, included: true }), 204);
  const both = (await stream.next()).value.today;
  assert.deepEqual(both.songIds, [first, second]);
  assert.equal(await save({ songIds: [second, first], revision: both.revision }), 204);
  assert.equal(await save({ songIds: [], revision: both.revision }), 409);
  assert.deepEqual((await stream.next()).value.today.songIds, [second, first]);

  const musician = states(app, ana.cookie, true);
  openApps.get(t).unshift({ close: () => musician.return() });
  assert.ok(!Object.hasOwn((await musician.next()).value, 'today'));

  // Al salir de la lista del servicio también sale del repertorio de hoy.
  const rest = setlist.songIds.filter((id) => id !== second);
  assert.equal((await app.request('/api/repertoire/setlist', { songIds: rest, revision: setlist.revision }, cookie)).status, 204);
  assert.deepEqual((await stream.next()).value.today.songIds, [first]);
  assert.equal(await save({ songId: first, included: false }), 204);
  assert.deepEqual((await stream.next()).value.today.songIds, []);
});

test('returns a removed song to the setlist with its saved content', async (t) => {
  const app = await openApp(await fixture(t, [['cristian', 'coordinator']]));
  openApps.get(t).push({ close: () => app.close() });
  const { cookie } = await app.login('cristian');
  const stream = states(app, cookie, true);
  openApps.get(t).unshift({ close: () => stream.return() });
  const { setlist } = (await stream.next()).value;
  const [removed, ...rest] = setlist.songIds;
  const original = await (await app.request('/api/repertoire/songs/' + removed, undefined, cookie)).json();

  assert.equal((await app.request('/api/repertoire/setlist', { songIds: rest, revision: setlist.revision }, cookie)).status, 204);
  const without = (await stream.next()).value;
  assert.deepEqual(without.setlist.songIds, rest);
  // El coordinador recibe las canciones guardadas aunque estén fuera de la lista.
  assert.ok(without.repertoire.some(({ id }) => id === removed));

  const songIds = [...rest, removed];
  assert.equal((await app.request('/api/repertoire/setlist', { songIds, revision: without.setlist.revision }, cookie)).status, 204);
  assert.deepEqual((await stream.next()).value.setlist.songIds, songIds);
  assert.deepEqual(await (await app.request('/api/repertoire/songs/' + removed, undefined, cookie)).json(), original);
});

test('saves a written song without a previous import and applies corrections made before a retry', async (t) => {
  const database = await fixture(t, [['cristian', 'coordinator'], ['ana', 'musician']]);
  let app = await openApp(database);
  openApps.get(t).push({ close: () => app.close() });
  const { cookie } = await app.login('cristian');
  const { cookie: musician } = await app.login('ana');
  const path = '/api/repertoire/imports/0b7f3c52-6a0e-4c1d-9a57-2f1f0c9d4e11';
  const song = { title: 'Escrita a mano', artist: '', externalUrl: '', tone: 'G', mode: 'major', source: 'G      D\nCanta al Señor' };

  assert.equal((await app.request(path, song, musician)).status, 403);
  assert.equal((await app.request(path, { ...song, source: '  ' }, cookie)).status, 422);
  // El guardado sigue disponible después de reiniciar el servidor con el editor abierto.
  await app.close();
  app = await openApp(database);
  const created = await app.request(path, song, cookie);
  assert.equal(created.status, 200);
  const { id, setlist } = await created.json();
  assert.equal(setlist.songIds.at(-1), id);
  const read = async () => (await app.request('/api/repertoire/songs/' + id, undefined, cookie)).json();
  assert.equal((await read()).revision, 1);

  assert.equal((await app.request(path, song, cookie)).status, 200);
  assert.equal((await read()).revision, 1);
  const corrected = { ...song, title: 'Título corregido' };
  const retried = await (await app.request(path, corrected, cookie)).json();
  assert.deepEqual(retried.setlist, setlist);
  assert.equal((await read()).title, 'Título corregido');
  // Una edición posterior no se sobrescribe con un intento anterior.
  assert.equal((await app.request(path, song, cookie)).status, 409);
  assert.equal((await read()).title, 'Título corregido');

  const pasted = { ...song, title: 'Con parte pegada', source: song.source + '\n\n[Estribillo]\nC      G\nAleluya' };
  assert.equal((await app.request('/api/repertoire/songs/' + id, { ...pasted, revision: (await read()).revision }, cookie)).status, 204);
  assert.match((await read()).source, /\n\[Coro\]\nC      G\nAleluya$/u);
  const other = '/api/repertoire/imports/0b7f3c52-6a0e-4c1d-9a57-2f1f0c9d4e12';
  const second = await (await app.request(other, pasted, cookie)).json();
  const stored = await (await app.request('/api/repertoire/songs/' + second.id, undefined, cookie)).json();
  assert.match(stored.source, /\n\[Coro\]\nC      G\nAleluya$/u);
});
