import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { mergeLiveSnapshot } from '../../client/src/live-snapshot.js';
import { formatSongKey, toSharpTone } from '../../client/src/song-key.js';
import { filterSongIds, songSearchTerms } from '../../client/src/song-search.js';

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
