import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { musicalPositions, usesPianoForChords } from '../../shared/musical-positions.js';
import { runInNewContext } from 'node:vm';
import { findGuitarChord, findGuitarChordRoot, guitarChordRoots, guitarChords, searchGuitarChords } from '../../client/src/guitar-chords.js';
import { openLiveConnection } from '../../client/src/live-connection.js';
import { mergeLiveSnapshot } from '../../client/src/live-snapshot.js';
import { isBlackPianoKey, pianoChordNotes } from '../../client/src/piano-chords.js';
import { formatSongKey, toSharpTone } from '../../client/src/song-key.js';
import { filterSongIds, songOrders, songSearchTerms, sortSongIds } from '../../client/src/song-search.js';

test('guitar diagrams play the advertised notes in standard tuning', () => {
  const tuning = [40, 45, 50, 55, 59, 64];
  const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const intervals = {
    '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10],
    sus2: [0, 2, 7], sus4: [0, 5, 7], add9: [0, 2, 4, 7], dim: [0, 3, 6], dim7: [0, 3, 6, 9],
    m7b5: [0, 3, 6, 10], aug: [0, 4, 8],
    5: [0, 7], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], 'm(maj7)': [0, 3, 7, 11], madd9: [0, 2, 3, 7],
    add11: [0, 4, 5, 7], 9: [0, 2, 4, 7, 10], maj9: [0, 2, 4, 7, 11], m9: [0, 2, 3, 7, 10],
    // La digitación de m11 omite la novena y la de 13 omite la onceava.
    m11: [0, 3, 5, 7, 10], 13: [0, 2, 4, 7, 9, 10], '7sus4': [0, 5, 7, 10],
    '7b5': [0, 4, 6, 10], '7#5': [0, 4, 8, 10], '7b9': [0, 1, 4, 7, 10], '7#9': [0, 3, 4, 7, 10],
  };
  for (const { symbol, positions } of guitarChords) {
    const [, root, quality, bass = root] = /^([A-G]#?)([^/]*)(?:\/([A-G]#?))?$/u.exec(symbol);
    const expected = [...new Set([
      ...intervals[quality].map((semitones) => (notes.indexOf(root) + semitones) % 12), notes.indexOf(bass),
    ])].sort((a, b) => a - b);
    const signatures = new Set();
    assert.ok(positions.length >= 4, symbol);
    const openFlags = positions.map((position) => Number(position.some(({ fret }) => fret === 0)));
    assert.deepEqual(openFlags, openFlags.toSorted((a, b) => b - a), `${symbol} muestra primero las posiciones abiertas`);
    for (const position of positions) {
      assert.equal(position.length, 6, symbol);
      const signature = position.map(({ fret }) => fret ?? 'x').join(',');
      signatures.add(signature);
      const sounding = position.flatMap(({ fret, finger }, index) => {
        assert.ok(fret === null || Number.isInteger(fret) && fret >= 0 && fret <= 22, symbol);
        assert.ok(fret > 0 ? finger >= 1 && finger <= 4 : finger === 0, `${symbol}, cuerda ${6 - index}`);
        return fret === null ? [] : [tuning[index] + fret];
      });
      const pitches = new Set(sounding.map((pitch) => pitch % 12));
      const fretted = position.flatMap(({ fret }) => fret > 0 ? [fret] : []);
      assert.ok(Math.max(...fretted) - Math.min(...fretted) <= 4, `${symbol} cabe en cinco trastes`);
      // La posición abierta de C7 omite la quinta justa y conserva la tercera y la séptima.
      const required = symbol === 'C7' && signature === 'x,3,2,3,1,0' ? expected.filter((pitch) => pitch !== notes.indexOf('G')) : expected;
      if (quality === '13') {
        const optional = [7, 2].map((interval) => (notes.indexOf(root) + interval) % 12);
        assert.ok([...pitches].every((pitch) => expected.includes(pitch)), `${symbol} no agrega notas ajenas`);
        assert.ok(required.every((pitch) => optional.includes(pitch) || pitches.has(pitch)), `${symbol} conserva las notas esenciales`);
      } else assert.deepEqual([...pitches].sort((a, b) => a - b), required, symbol);
      assert.equal(notes[Math.min(...sounding) % 12], bass, symbol);
      for (const finger of [1, 2, 3, 4]) {
        const from = position.findIndex((string) => string.finger === finger);
        const to = position.findLastIndex((string) => string.finger === finger);
        if (from < to) {
          const barre = position[from].fret;
          assert.ok(position.slice(from, to + 1).every((string) => string.finger === finger ? string.fret === barre :
            string.fret === null || string.fret > barre), `${symbol}, cejilla del dedo ${finger}`);
        }
      }
    }
    assert.equal(signatures.size, positions.length, symbol);
  }
});

test('finds guitar chords by symbol, equivalent flats and Spanish chord name', () => {
  assert.equal(searchGuitarChords('Bm7')[0].symbol, 'Bm7');
  assert.equal(searchGuitarChords('B♭')[0].symbol, 'A#');
  assert.equal(searchGuitarChords('F♯m')[0].symbol, 'F#m');
  assert.equal(searchGuitarChords('CM7')[0].symbol, 'Cmaj7');
  assert.equal(searchGuitarChords('C mayor')[0].symbol, 'C');
  assert.equal(searchGuitarChords('D/G♭')[0].symbol, 'D/F#');
  assert.equal(searchGuitarChords('Cadd9')[0].positions[0][1].fret, 3);
  assert.ok(searchGuitarChords('Cadd9')[0].positions.filter((position) => position.some(({ fret }) => fret === 0)).length >= 3);
  assert.ok(searchGuitarChords('F#m7')[0].positions[0].some(({ fret }) => fret === 0));
  assert.deepEqual(searchGuitarChords('texto sin acorde'), []);
});

test('includes fourteen D sharp guitar shapes and the high A-shape voicing', () => {
  const { positions } = searchGuitarChords('D#')[0];
  assert.equal(positions.length, 14);
  assert.ok(positions.some((position) => position.map(({ fret }) => fret ?? 'x').join(',') === 'x,18,20,20,20,18'));
});

test('song symbols open the matching library chord without falling back to another quality or bass', () => {
  for (const chord of guitarChords) assert.equal(findGuitarChord(chord.symbol), chord);
  assert.equal(findGuitarChord('E♭'), findGuitarChord('D#'));
  assert.equal(findGuitarChord('D♭/F').symbol, 'C#/F');
  assert.equal(findGuitarChord('C#/G♭'), undefined);
  assert.equal(findGuitarChord('C#min7'), findGuitarChord('C#m7'));
  assert.equal(findGuitarChord('CM7'), findGuitarChord('Cmaj7'));
  assert.equal(findGuitarChord('C°7'), findGuitarChord('Cdim7'));
  assert.equal(findGuitarChord('B#'), findGuitarChord('C'));
  assert.equal(findGuitarChord('Cmaj11'), undefined);
  assert.equal(findGuitarChord('N.C.'), undefined);
});

test('defaults chords to piano for keyboard players and guitar for everyone else', () => {
  assert.deepEqual(musicalPositions.filter(usesPianoForChords), ['Tecladista', 'Pianista']);
  assert.equal(usesPianoForChords('PIANO y voz'), true);
  assert.equal(usesPianoForChords('Teclados'), true);
  assert.equal(usesPianoForChords(), false);
});

test('groups guitar variants by root and searches suffixes within the selected root', () => {
  assert.equal(guitarChordRoots.length, 12);
  assert.equal(findGuitarChordRoot('D♭'), 'C#');
  assert.equal(findGuitarChordRoot('C'), 'C');
  assert.equal(findGuitarChordRoot('Cm7'), undefined);
  const variants = searchGuitarChords('', 'C');
  assert.ok(variants.every((chord) => chord.root === 'C'));
  for (const symbol of ['C', 'Cm7', 'Cmaj9', 'C7#9', 'C/E', 'Cm/D#']) assert.ok(variants.some((chord) => chord.symbol === symbol));
  assert.equal(variants.length, searchGuitarChords('', 'B').length);
  assert.equal(searchGuitarChords('m7', 'C')[0].symbol, 'Cm7');
  assert.deepEqual(searchGuitarChords('Bm7', 'C'), []);
});

test('shows piano keys and the lowest note for every chord in the library', () => {
  const tuning = [40, 45, 50, 55, 59, 64];
  for (const chord of guitarChords) {
    const guitarPitches = chord.positions[0].flatMap(({ fret }, index) => fret === null ? [] : [tuning[index] + fret]);
    const notes = pianoChordNotes(chord);
    const pianoPitches = notes.map(({ pitch }) => pitch);
    const pitchClasses = new Set(pianoPitches.map((pitch) => pitch % 12));
    assert.ok(guitarPitches.every((pitch) => pitchClasses.has(pitch % 12)), chord.symbol);
    assert.equal(pianoPitches[0] % 12, Math.min(...guitarPitches) % 12, chord.symbol);
    assert.ok(pianoPitches.every((pitch, index) => index === 0 || pitch > pianoPitches[index - 1]), chord.symbol);
  }

  const notesFor = (symbol) => pianoChordNotes(searchGuitarChords(symbol)[0]);
  assert.deepEqual(notesFor('C').map(({ name }) => name), ['C', 'E', 'G']);
  assert.deepEqual(notesFor('Cm7').map(({ name }) => name), ['C', 'E♭', 'G', 'B♭']);
  assert.deepEqual(notesFor('C/E'), [{ pitch: 64, name: 'E', bass: true }, { pitch: 67, name: 'G' }, { pitch: 72, name: 'C' }]);
  assert.ok(notesFor('C7#9').some(({ name, pitch }) => name === 'D♯' && isBlackPianoKey(pitch)));
  assert.ok(notesFor('Cadd9').every(({ pitch }) => !isBlackPianoKey(pitch)));
});

test('checks the live stream as soon as a suspended phone shows the app again', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const network = new EventTarget();
  network.navigator = { onLine: true };
  const page = new EventTarget();
  const sources = [];
  const close = openLiveConnection({ onSnapshot() {}, onDisconnect() {}, listeners: {} }, {
    network,
    page,
    createSource() {
      const source = new EventTarget();
      source.close = () => { source.closed = true; };
      sources.push(source);
      return source;
    },
  });
  const show = (visibilityState) => {
    page.visibilityState = visibilityState;
    page.dispatchEvent(new Event('visibilitychange'));
  };

  sources[0].dispatchEvent(new Event('heartbeat'));
  sources[0].onmessage({ data: 'canción' });
  show('hidden');
  mock.timers.tick(15_000);
  show('visible');
  assert.equal(sources.length, 1);
  show('hidden');
  mock.timers.tick(10_000);
  assert.equal(sources.length, 1);
  show('visible');
  assert.equal(sources[0].closed, true);
  assert.equal(sources.length, 2);
  close();
  show('visible');
  assert.equal(sources.length, 2);
});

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
  mock.timers.tick(2_499);
  assert.equal(sources.length, 1);
  mock.timers.tick(1);
  const connecting = sources[1];
  connecting.dispatchEvent(new Event('heartbeat'));
  mock.timers.tick(2_500);
  assert.equal(connecting.closed, true);
  const failed = sources[2];
  failed.onerror();
  failed.onerror();
  assert.deepEqual(disconnects, [true, true, true]);
  assert.equal(failed.closed, true);
  for (let expected = 4; expected <= 8; expected++) {
    mock.timers.tick(2_499);
    assert.equal(sources.length, expected - 1);
    mock.timers.tick(1);
    assert.equal(sources.length, expected);
  }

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
  mock.timers.tick(2_500);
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

test('sorts songs by date, title and artist without changing the service order', () => {
  const songs = new Map([
    ['zion', { title: 'Zion', artist: 'Ágape', addedAt: 2 }],
    ['arbol', { title: 'Árbol', artist: '', addedAt: 1700000000000 }],
    ['bondad', { title: 'bondad', artist: 'Bethel', addedAt: 1 }],
    ['cristo', { title: 'Cristo', artist: 'Ágape', addedAt: 1700000000001 }],
  ]);
  const ids = [...songs.keys()];
  const expected = {
    service: ids,
    newest: ['cristo', 'arbol', 'zion', 'bondad'],
    oldest: ['bondad', 'zion', 'arbol', 'cristo'],
    title: ['arbol', 'bondad', 'cristo', 'zion'],
    'title-desc': ['zion', 'cristo', 'bondad', 'arbol'],
    artist: ['cristo', 'zion', 'bondad', 'arbol'],
  };
  assert.deepEqual(songOrders.map(({ value }) => value), Object.keys(expected));
  for (const [order, sorted] of Object.entries(expected)) assert.deepEqual(sortSongIds(ids, songs, order), sorted, order);
  assert.deepEqual(ids, ['zion', 'arbol', 'bondad', 'cristo']);
});

test('selects the sharp equivalent for saved flats and preserves the song mode in labels', () => {
  assert.deepEqual(['Db', 'Eb', 'Gb', 'Ab', 'Bb'].map(toSharpTone), ['C#', 'D#', 'F#', 'G#', 'A#']);
  assert.equal(formatSongKey('Bb', 'minor'), 'A#m');
  assert.equal(formatSongKey('D', 'major'), 'D');
});

test('combines the song search with the saved key and preserves major and minor', () => {
  const songs = new Map([
    ['minor-flat', { title: 'Día de Paz', tone: 'Bb', mode: 'minor' }],
    ['major-flat', { title: 'Día de Gloria', tone: 'Bb', mode: 'major' }],
    ['minor-sharp', { title: 'Mi canción', artist: 'Música de Fe', tone: 'A#', mode: 'minor' }],
  ]);
  const order = ['minor-sharp', 'major-flat', 'minor-flat'];
  const search = (query, key) => filterSongIds(order, songs, songSearchTerms(query), key);
  assert.deepEqual(search('', 'A#m'), ['minor-sharp', 'minor-flat']);
  assert.deepEqual(search('dia', 'A#m'), ['minor-flat']);
  assert.deepEqual(search('musica', 'A#m'), ['minor-sharp']);
  assert.deepEqual(search('dia', 'A#'), ['major-flat']);
  assert.deepEqual(search('musica', 'A#'), []);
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

test('shows new events and songs and opens their view when tapped', async () => {
  const handlers = new Map();
  const notices = [];
  const opened = [];
  const source = readFileSync(new URL('../../client/public/sw.js', import.meta.url), 'utf8');
  runInNewContext(source, {
    URL,
    self: {
      addEventListener: (name, handler) => handlers.set(name, handler),
      location: { origin: 'https://ministros.example.test' },
      registration: { async showNotification(title, { body, tag }) { notices.push({ title, body, tag }); } },
      clients: { matchAll: async () => [], openWindow: async (url) => { opened.push(url); } },
    },
  });

  const jobs = [];
  const waitUntil = (job) => jobs.push(job);
  for (const message of [
    { type: 'event', id: 'e1', name: 'Ensayo', date: 'viernes 8 de enero, 7:30 p. m.', location: 'Templo' },
    { type: 'song', id: 's1', title: 'Canción nueva', artist: 'Grupo' },
    { type: 'song', id: 's2', title: 'Sin artista' },
  ]) handlers.get('push')({ data: { json: () => message }, waitUntil });
  await Promise.all(jobs);
  assert.deepEqual(notices, [
    { title: 'Nuevo evento: Ensayo', body: 'viernes 8 de enero, 7:30 p. m.\nTemplo', tag: 'ministros-event:e1' },
    { title: 'Nueva canción en Ministros', body: 'Canción nueva · Grupo', tag: 'ministros-song:s1' },
    { title: 'Nueva canción en Ministros', body: 'Sin artista', tag: 'ministros-song:s2' },
  ]);

  for (const tag of ['ministros-event:e1', 'ministros-song:s1', 'ministros-chat:ana', 'ministros-chat', 'ministros-member']) {
    handlers.get('notificationclick')({ notification: { tag, close() {} }, waitUntil });
  }
  await Promise.all(jobs);
  assert.deepEqual(opened.map((url) => new URL(url).searchParams.get('view')), ['events', 'list', 'chat', 'chat', 'members']);
});
