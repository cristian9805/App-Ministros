import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { openLiveConnection } from '../../client/src/live-connection.js';
import { mergeLiveSnapshot } from '../../client/src/live-snapshot.js';
import { formatSongKey, toSharpTone } from '../../client/src/song-key.js';
import { filterSongIds, songSearchTerms } from '../../client/src/song-search.js';

test('recovers a silent live stream and resumes immediately when the browser goes online', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const network = new EventTarget();
  network.navigator = { onLine: true };
  const sources = [];
  const snapshots = [];
  const disconnects = [];
  let calendarChanges = 0;
  const close = openLiveConnection({
    onSnapshot: ({ data }) => snapshots.push(data),
    onDisconnect: (hasNetwork) => disconnects.push(hasNetwork),
    listeners: { calendar: () => { calendarChanges++; } },
  }, {
    network,
    createSource() {
      const source = new EventTarget();
      source.close = () => { source.closed = true; };
      sources.push(source);
      return source;
    },
  });

  const first = sources[0];
  first.dispatchEvent(new Event('heartbeat'));
  first.onmessage({ data: 'primera canción' });
  mock.timers.tick(15_000);
  first.dispatchEvent(new Event('heartbeat'));
  mock.timers.tick(39_999);
  assert.equal(first.closed, undefined);
  mock.timers.tick(1);
  assert.equal(first.closed, true);
  assert.deepEqual(disconnects, [true]);
  assert.deepEqual(snapshots, ['primera canción']);
  mock.timers.tick(500);
  const connecting = sources[1];
  connecting.dispatchEvent(new Event('heartbeat'));
  mock.timers.tick(500);
  assert.equal(connecting.closed, true);
  const failed = sources[2];
  failed.onerror();
  failed.onerror();
  assert.deepEqual(disconnects, [true, true, true]);
  assert.equal(failed.closed, true);
  mock.timers.tick(499);
  assert.equal(sources.length, 3);
  mock.timers.tick(1);
  sources[3].onerror();
  mock.timers.tick(500);
  sources[4].onerror();
  mock.timers.tick(500);
  assert.equal(sources.length, 6);
  mock.timers.tick(500);
  assert.equal(sources[5].closed, true);
  mock.timers.tick(2_499);
  assert.equal(sources.length, 6);
  mock.timers.tick(1);
  assert.equal(sources.length, 7);
  mock.timers.tick(3_000);
  assert.equal(sources.length, 8);

  network.navigator.onLine = false;
  network.dispatchEvent(new Event('offline'));
  mock.timers.tick(20_000);
  assert.equal(sources.length, 8);
  assert.equal(disconnects.at(-1), false);
  network.navigator.onLine = true;
  network.dispatchEvent(new Event('online'));
  const restored = sources[8];
  first.onmessage({ data: 'evento viejo' });
  restored.onmessage({ data: 'canción vigente' });
  restored.dispatchEvent(new Event('calendar'));
  assert.deepEqual(snapshots, ['primera canción', 'canción vigente']);
  assert.equal(calendarChanges, 1);
  restored.onerror();
  mock.timers.tick(500);
  assert.equal(sources.length, 10);
  close();
  network.dispatchEvent(new Event('online'));
  mock.timers.tick(40_000);
  assert.equal(sources.length, 10);
  assert.equal(sources.at(-1).closed, true);
});

test('finds songs by title and artist without changing the service order', () => {
  const songs = new Map([
    ['luz', { title: 'Luz del Día', artist: 'Música de Fe' }],
    ['paz', { title: 'Día de Paz', artist: 'Música de Fe' }],
    ['canto', { title: 'Mi canto' }],
  ]);
  const order = ['paz', 'canto', 'luz'];
  const search = (query) => filterSongIds(order, songs, songSearchTerms(query));
  assert.deepEqual(search('  DIA  musica '), ['paz', 'luz']);
  assert.deepEqual(search('luz FE'), ['luz']);
  assert.deepEqual(search('canto'), ['canto']);
  assert.deepEqual(search('día canto'), []);
  assert.deepEqual(search('   '), order);
});

test('selects the sharp equivalent for saved flats and preserves the song mode in labels', () => {
  assert.deepEqual(['Db', 'Eb', 'Gb', 'Ab', 'Bb'].map(toSharpTone), ['C#', 'D#', 'F#', 'G#', 'A#']);
  assert.equal(formatSongKey('Bb', 'minor'), 'A#m');
  assert.equal(formatSongKey('D', 'major'), 'D');
});

test('reuses only an unchanged projection and does not restore a withdrawn catalog', () => {
  const song = { id: 'ensayo', revision: 3, tone: 'G', capo: 0, shapeTone: 'G' };
  const previous = { service: { song }, setlist: { revision: 7 }, repertoire: [] };
  const incoming = { service: { song: { ...song }, joined: true }, setlist: { revision: 6 } };
  const next = mergeLiveSnapshot(previous, incoming);
  assert.equal(next.service.song, song);
  assert.equal(next.service.joined, true);
  assert.equal(next.setlist, previous.setlist);
  for (const change of [{ revision: 4 }, { tone: 'A' }, { capo: 2 }, { shapeTone: 'F#' }, { revision: undefined }]) {
    const updatedSong = { ...song, ...change };
    const update = { service: { song: updatedSong }, setlist: { revision: 7 } };
    assert.equal(mergeLiveSnapshot(previous, update).service.song, updatedSong);
  }
  assert.deepEqual(mergeLiveSnapshot(previous, { service: null }), { service: null });
});

test('delivers chat push without reading previous notifications and ignores malformed payloads', async () => {
  const handlers = new Map();
  const notices = [];
  const source = readFileSync(new URL('../../client/public/sw.js', import.meta.url), 'utf8');
  runInNewContext(source, {
    self: {
      addEventListener: (name, handler) => handlers.set(name, handler),
      registration: {
        async showNotification(title, options) { notices.push({ title, body: options.body }); },
      },
    },
  });

  const push = handlers.get('push');
  push({ data: { json: () => { throw new SyntaxError('invalid JSON'); } } });
  const jobs = [];
  push({
    data: { json: () => ({ type: 'chat', id: 1, author: 'Ana', body: 'Ensayo a las siete' }) },
    waitUntil: (job) => jobs.push(job),
  });
  await Promise.all(jobs);
  assert.deepEqual(notices, [{ title: 'Ana', body: 'Ensayo a las siete' }]);
});
