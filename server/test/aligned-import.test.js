import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveChord } from '../../client/src/chord-alignment.js';
import { alignedHeader, alignImportedChords, imageColumnText, arrangeSong, editableChordRows, rescanSongSource, tones } from '../src/chords.js';
import { openDatabase } from '../src/database.js';
import { recognizeGeminiImage } from '../src/gemini-song-image.js';
import { createRepertoireStore } from '../src/repertoire-store.js';
import { imageChartStart, imageHeader, makeGeminiDraft, makeImportDraft, readGeminiDraft } from '../src/song-import.js';

const lyrics = 'Extiende tus manos         para recibir';
const chords = 'E             Asus2            Bsus2';
const intro = 'Intro:  E  Asus2  E  Bsus2  x2';
const example = ['Tono: Mi', intro, '', chords, lyrics, '', 'Coro', '       Mi       Si'].join('\n');

test('uses one pixel scale for chord spacing and lyric indentation', () => {
  const text = imageColumnText([
    { words: [{ text: 'Am', x: 10, width: 20 }, { text: 'C', x: 150, width: 10 }] },
    { words: [{ text: 'Levántate', x: 70, width: 90 }, { text: 'Señor', x: 170, width: 50 }] },
  ]);
  assert.equal(text, 'Am            C\n      Levántate Señor');
});

test('calibrates column width from word starts when OCR boxes omit side bearings', () => {
  const lyric = { words: [
    { text: 'Levántate,', x: 116, width: 119 },
    { text: 'levántate', x: 255, width: 111 },
    { text: 'Señor', x: 380, width: 61 },
  ] };
  const chords = { words: [
    { text: 'Am', x: 39, width: 25 }, { text: 'C', x: 216, width: 12 },
    { text: 'G', x: 317, width: 12 }, { text: 'Am', x: 430, width: 25 },
  ] };
  const [chordRow, lyricRow] = imageColumnText([chords, lyric, lyric]).split('\n');
  assert.equal(chordRow.indexOf('C'), 14);
  assert.equal(chordRow.indexOf('G'), 22);
  assert.equal(chordRow.lastIndexOf('Am'), 31);
  assert.equal(lyricRow.indexOf('Levántate'), 6);
});

test('calibrates short images with two word distances', () => {
  const result = imageColumnText([
    { words: [{ text: 'Am', x: 40, width: 25 }, { text: 'C', x: 343, width: 12 }] },
    { words: [{ text: 'Caminando', x: 40, width: 110 }, { text: 'juntos', x: 166, width: 73 },
      { text: 'siempre', x: 254, width: 86 }] },
  ]);
  assert.equal(result.split('\n')[0].indexOf('C'), 24);
});

test('keeps the generated lyric when Windows confuses uppercase I with lowercase l', () => {
  const generated = makeImportDraft('Am  G\nEl camino florece').source;
  const image = makeImportDraft('Am       G\nEI camino florece').source;
  assert.equal(alignImportedChords(generated, image, { preserveImageColumns: true }),
    makeImportDraft('Am       G\nEl camino florece').source);
});

test('restores measured chord intervals and lyric indentation together', () => {
  const image = makeImportDraft('Am     G        C         Am\n      Levántate, levántate Señor').source;
  const generated = makeImportDraft('Am  G  C   Am\nLevántate, levántate Señor').source;
  const aligned = alignImportedChords(generated, image, { preserveImageColumns: true });
  assert.equal(aligned, image);
});

test('leaves the generated row intact when OCR words or chords disagree', () => {
  const generated = makeImportDraft('Am  G\nLevántate Señor').source;
  const image = makeImportDraft('Am       F\n      Levántate Señor').source;
  assert.equal(alignImportedChords(generated, image, { preserveImageColumns: true }), generated);
});

function textOf(row) {
  return row.parts.map(({ text }) => text).join('');
}

test('moves a chord to a selected letter while preserving the source and other chords', () => {
  const lyric = 'Reinas tu poderoso Dios';
  const body = ['[Intro] A   D', 'A    B/D#', '', lyric];
  const source = alignedHeader + body.join('\n');
  const [row] = editableChordRows(source);
  assert.equal(editableChordRows(source).length, 1);
  assert.equal(row.index, 1);
  assert.equal(row.lyricIndex, 3);
  assert.equal(moveChord(body[row.index], row.notes, 5, 0), null);
  assert.equal(moveChord(body[row.index], row.notes, 5, 1), null);
  const moved = moveChord(body[row.index], row.notes, 5, lyric.indexOf('Dios'));
  body[row.index] = moved.line;
  const corrected = alignedHeader + body.join('\n');
  assert.deepEqual(editableChordRows(corrected)[0].notes, moved.notes);
  const { layout } = arrangeSong({ source: corrected, tone: 'A', mode: 'major' });
  assert.equal(textOf(layout[3]), lyric);
  assert.equal(textOf(layout[1]).indexOf('B/D#'), lyric.indexOf('Dios'));
});

test('anchors chords to the photographed word without replacing its lyric', () => {
  const initial = ['A    D', 'Aleluya, Aleluya', '     D', 'Reinas tu poderoso Dios', 'A    D', 'Aleluya, Aleluya'];
  const measured = ['A                D', 'Aleluya,   Aleluya', '                        D',
    'Reinas  tu  poderoso  Dios', 'A                D', 'Aleluya,   Aleluya'];
  const source = alignImportedChords(alignedHeader + initial.join('\n'), alignedHeader + measured.join('\n'));
  const { layout } = arrangeSong({ source, tone: 'A', mode: 'major' });
  assert.deepEqual(layout.map(textOf), [
    'A              D', initial[1], '                     D', initial[3], 'A              D', initial[5],
  ]);
});

test('aligns chords when the local OCR changes a word but keeps the lyric row recognizable', () => {
  const source = alignedHeader + 'C           G\nAlabamos al Señor por siempre';
  const measured = alignedHeader + 'C                G\nAlabemos al Senor por siempre';
  const corrected = alignImportedChords(source, measured);
  assert.equal(corrected.split('\n')[1].indexOf('G'), 17);
  assert.equal(corrected.split('\n')[2], 'Alabamos al Señor por siempre');
});

test('keeps imported positions when a fuzzy lyric match has two equally likely OCR rows', () => {
  const source = alignedHeader + 'C   G\nAlabamos al Señor por siempre';
  const measured = alignedHeader + [
    'C                G', 'Alabemos al Senor por siempre',
    'C                      G', 'Alabimos al Senor por siempre',
  ].join('\n');
  assert.equal(alignImportedChords(source, measured), source);
});

test('retains the imported positions when OCR loses a repeat or reads a different chord', () => {
  const source = alignedHeader + 'A   D\nAleluya, Aleluya\nA   D\nAleluya, Aleluya\n   D\nReinas tu poderoso Dios';
  const measured = alignedHeader + 'A              D\nAleluya, Aleluya\n                     B\nReinas tu poderoso Dios';
  assert.equal(alignImportedChords(source, measured), source);
});

test('uses chord positions even if Windows reads Aleluya as A1 eluya', () => {
  const source = alignedHeader + 'A    D\nAleluya, Aleluya\n     D\nReinas tu poderoso Dios';
  const measured = alignedHeader + 'A                D\nA1 eluya, Aleluya\n\n                       D\nReinas  tu poderoso  Dios';
  const corrected = alignImportedChords(source, measured);
  assert.equal(corrected, alignedHeader + 'A               D\nAleluya, Aleluya\n                     D\nReinas tu poderoso Dios');
});

test('moves a confirmed chord without moving or deleting a chord that OCR missed', () => {
  const lyric = 'Reinas tú poderoso Dios';
  const source = alignedHeader + 'A    E   D\n' + lyric;
  const measured = alignedHeader + 'A                    D\n\n' + lyric;
  const corrected = alignImportedChords(source, measured);
  assert.equal(corrected, alignedHeader + 'A    E               D\n' + lyric);
});

test('moves unambiguous chords when another measured position would overlap a neighbor', () => {
  const lyric = 'Reinas tú poderoso Dios';
  const source = alignedHeader + 'A    E   D\n' + lyric;
  const measured = alignedHeader + '     A               D\n' + lyric;
  const corrected = alignImportedChords(source, measured);
  assert.equal(corrected, alignedHeader + 'A    E               D\n' + lyric);
});

test('preserves chord columns, intro repetitions and exact lyric text at the original and changed key', () => {
  const draft = makeImportDraft(example);
  assert.equal(draft.tone, 'E');
  assert.equal(draft.chordCount, 9);
  assert.deepEqual(tones.map(({ label }) => label), tones.map(({ id }) => id));
  assert.deepEqual(tones.map(({ id }) => id), ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']);
  const song = { ...draft, title: 'Prueba de columnas' };
  const original = arrangeSong(song);
  assert.equal(original.toneLabel, 'E');
  assert.equal(textOf(original.layout[0]), intro);
  assert.equal(textOf(original.layout[1]), '');
  assert.equal(textOf(original.layout[2]), chords);
  assert.equal(textOf(original.layout[3]), lyrics);
  assert.equal(original.layout[5].heading, true);
  assert.deepEqual(original.layout[6].parts.filter((part) => part.chord).map(({ text }) => text), ['E', 'B']);
  const changed = arrangeSong(song, 'D');
  assert.equal(changed.toneLabel, 'D');
  assert.equal(textOf(changed.layout[0]), 'Intro:  D  Gsus2  D  Asus2  x2');
  assert.equal(textOf(changed.layout[2]), 'D             Gsus2            Asus2');
  assert.equal(textOf(changed.layout[3]), lyrics);
});

test('adds imports directly to the current setlist and does not duplicate or reinsert a retry', () => {
  const db = openDatabase(':memory:');
  try {
    const repertoire = createRepertoireStore(db);
    const before = repertoire.getSetlist();
    const draft = { ...makeImportDraft(example), title: 'Prueba de importación', externalUrl: 'https://youtu.be/example' };
    assert.throws(() => repertoire.importSong('import-test', { ...draft, mode: 'invalid' }));
    assert.equal(repertoire.get('import-test'), undefined);
    assert.deepEqual(repertoire.getSetlist(), before);
    assert.equal(repertoire.importSong('import-test', draft), 'imported');
    assert.equal(repertoire.get('import-test').externalUrl, draft.externalUrl);
    assert.equal(repertoire.list().find(({ id }) => id === 'import-test').externalUrl, draft.externalUrl);
    const imported = repertoire.getSetlist();
    assert.deepEqual(imported.songIds, [...before.songIds, 'import-test']);
    assert.equal(imported.revision, before.revision + 1);
    assert.equal(repertoire.importSong('import-test', draft), 'exists');
    assert.deepEqual(repertoire.getSetlist(), imported);
    assert.equal(repertoire.updateSetlist(before.songIds, imported.revision), true);
    assert.equal(repertoire.importSong('import-test', draft), 'exists');
    assert.deepEqual(repertoire.getSetlist().songIds, before.songIds);
  } finally {
    db.close();
  }
});

test('uses the same columns for tabs in edited chords and lyrics', () => {
  const song = { tone: 'C', mode: 'major', source: '#!columnas\nC\tG\nCanta\thoy' };
  const { layout } = arrangeSong(song);
  assert.equal(textOf(layout[0]), 'C       G');
  assert.equal(textOf(layout[1]), 'Canta   hoy');
  assert.equal(layout[1].columns, 11);
  assert.equal(textOf(arrangeSong(song, 'D').layout[0]), 'D       A');
});

test('reads pasted chords and lyrics with zero-width spaces at their visible columns', () => {
  const lines = [
    'Em      A4   A   D    Bm6',
    '   Necesita mas de Ti',
    'Em      A7      D     G/D  D  A  D',
    '   Necesita mas   de Ti',
  ];
  const source = alignedHeader + lines.map((line) => '\u200b' + line).join('\n');
  const { layout } = arrangeSong({ tone: 'D', mode: 'major', source });
  assert.deepEqual(layout.map(textOf), lines);
  assert.deepEqual(layout.map(({ parts }) => parts.filter(({ chord }) => chord).map(({ text }) => text)), [
    ['Em', 'A4', 'A', 'D', 'Bm6'], [],
    ['Em', 'A7', 'D', 'G/D', 'D', 'A', 'D'], [],
  ]);
});

test('recognizes eight medley headings in the written order and keeps their chords', () => {
  const headings = Array.from({ length: 8 }, (_, index) =>
    `[Canción ${index + 1}]: Tema ${index + 1}: en vivo`);
  headings[0] = '[Cancion 1]: Resplandece';
  const source = headings.map((heading, index) =>
    [heading, index % 2 ? 'Em   B7' : 'D   A', 'Una estrofa'].join('\n')).join('\n\n');
  const song = { tone: 'D', mode: 'major', source: rescanSongSource(source, { preserveInline: true }) };
  const { layout } = arrangeSong(song);
  assert.deepEqual(layout.filter(({ songPart }) => songPart).map(({ songPart }) => songPart), headings.map((heading, index) => ({
    number: String(index + 1), title: heading.slice(heading.indexOf(':') + 2),
  })));
  assert.equal(textOf(layout[0]), 'Resplandece');
  assert.equal(textOf(arrangeSong(song, 'E').layout[1]), 'E   B');
  assert.ok(layout.some(({ parts }) => parts.some(({ text, chord }) => chord && text === 'B7')));
});

test('accepts medley headings with or without a colon and keeps labeled chord rows', () => {
  const headings = ['[Cancion 1] Exaltate señor', '[Cancion 2]:Levantte Señor', '[Canción 3:] Tercera', '[CANCION 4]   A ti la gloria'];
  const titles = ['Exaltate señor', 'Levantte Señor', 'Tercera', 'A ti la gloria'];
  const aligned = headings.map((heading) => heading + '\nD   A\nUna estrofa').join('\n\n');
  const inline = headings.map((heading) => heading + '\n[D]Una estrofa').join('\n\n');
  const parts = (rows) => rows.filter(({ songPart }) => songPart).map(({ songPart }) => songPart);
  const expected = titles.map((title, index) => ({ number: String(index + 1), title }));
  const rescanned = rescanSongSource(aligned, { preserveInline: true });
  assert.deepEqual(parts(arrangeSong({ tone: 'D', mode: 'major', source: rescanned }).layout), expected);
  assert.deepEqual(parts(arrangeSong({ tone: 'D', mode: 'major', source: inline }).sections), expected);

  const { layout } = arrangeSong({ tone: 'D', mode: 'major', source: '#!columnas\n[Cancion 1] D  A  Bm\nUna estrofa' });
  assert.deepEqual(parts(layout), []);
  assert.deepEqual(layout[0].parts.filter(({ chord }) => chord).map(({ text }) => text), ['D', 'A', 'Bm']);
});

test('keeps a medley heading before an ordinary section in a bracketed chart', () => {
  const source = '[Cancion 1]: Resplandece\n{Coro}\n[D]Una estrofa\n[Canción 9]: Otra canción\n[Em]Segunda parte';
  const { sections } = arrangeSong({ tone: 'D', mode: 'major', source });
  assert.deepEqual(sections.map(({ name, songPart }) => [name, songPart?.number]), [
    ['Resplandece', '1'], ['Coro', undefined], ['Otra canción', '9'],
  ]);
  assert.equal(sections[2].lines[0][0].chord, 'Em');
});

test('highlights and transposes chord rows with trailing punctuation without changing their columns', () => {
  const rows = ['A                 B.    C#m', 'Texto de la primera línea', 'A.               B.          C#m',
    'Texto de la segunda línea', '( B/D#   E,  F# )', 'A nadie le faltará una B.'];
  const song = { tone: 'A', mode: 'major', source: '#!columnas\n' + rows.join('\n') };
  const notes = (row) => row.parts.filter(({ chord }) => chord).map(({ text }) => text);
  const original = arrangeSong(song).layout;
  assert.deepEqual(original.map(textOf), rows);
  assert.deepEqual(notes(original[0]), ['A', 'B', 'C#m']);
  assert.deepEqual(notes(original[2]), ['A', 'B', 'C#m']);
  assert.deepEqual(notes(original[4]), ['B/D#', 'E', 'F#']);
  assert.deepEqual(notes(original[5]), []);

  const changed = arrangeSong(song, 'Bb').layout;
  assert.deepEqual(notes(changed[0]), ['A#', 'C', 'Dm']);
  assert.deepEqual(notes(changed[2]), ['A#', 'C', 'Dm']);
  assert.equal(textOf(changed[2]).indexOf('C.'), rows[2].indexOf('B.'));
  assert.equal(textOf(changed[2]).indexOf('Dm'), rows[2].indexOf('C#m'));
  assert.equal(textOf(changed[5]), rows[5]);
  assert.equal(makeImportDraft(rows.join('\n')).chordCount, 9);
});

test('projects a two-column sheet in reading order on mobile and recognizes chords beside lyrics', () => {
  const left = ['[Verso 1]', 'A         B.', 'Primera línea del verso', 'C#m', 'Otra línea del verso', 'Última línea del verso', 'Cierra el verso'];
  const right = ['[Puente 1]', 'Primera línea del puente', 'E         F#m', 'Otra línea del puente', 'Última línea del puente', 'B/D#', 'Cierra el puente'];
  const mixed = left.map((text, index) => text.padEnd(50) + right[index]);
  const song = { tone: 'A', mode: 'major', source: '#!columnas\n' + mixed.join('\n') };
  const draft = makeImportDraft(mixed.join('\n'));
  const original = arrangeSong(song);
  assert.equal(draft.chordCount, 6);
  assert.deepEqual(original.layout.map(textOf), mixed);
  assert.deepEqual(original.mobileLayout.map(textOf), [...left, '', ...right]);
  const chordNames = (rows) => rows.flatMap(({ parts }) => parts.filter(({ chord }) => chord).map(({ text }) => text));
  assert.deepEqual(chordNames(arrangeSong(song, 'Bb').mobileLayout), ['A#', 'C', 'Dm', 'F', 'Gm', 'C/E']);
  assert.deepEqual(chordNames(original.layout), ['A', 'B', 'E', 'F#m', 'C#m', 'B/D#']);
  const withCapo = arrangeSong({ ...song, capo: 2 });
  assert.equal(withCapo.toneLabel, 'A');
  assert.equal(withCapo.shapeToneLabel, 'G');
  assert.deepEqual(chordNames(withCapo.mobileLayout), ['G', 'A', 'Bm', 'D', 'Em', 'A/C#']);
});

test('displays sharp chord roots and bass notes in aligned and legacy songs without changing the source', () => {
  const lyric = 'Letra de prueba';
  const source = '#!columnas\nBb         Eb     Bb/D    Gb7(b9)/Ab\n' + lyric;
  const song = { tone: 'Bb', mode: 'major', source };
  const { layout } = arrangeSong(song);
  assert.equal(textOf(layout[0]), 'A#         D#     A#/D    F#7(b9)/G#');
  assert.equal(textOf(layout[1]), lyric);
  assert.equal(song.source, source);

  const legacy = arrangeSong({ ...song, source: '[Bb]Letra [Eb/D]de [Bbm7/Gb]prueba' });
  assert.deepEqual(legacy.sections[0].lines[0].map(({ chord }) => chord), ['A#', 'D#/D', 'A#m7/F#']);
});

test('recognizes every chord in decorated progressions without transposing lyrics', () => {
  const rows = ['[Intro] C  F        A- C -F', '( C/E  F      ---     G  Am )',
    '(C/E F --- G Am G)', 'C7(b9)-F#m7-5', 'A ti te doy gloria', 'G [?] C'];
  const draft = makeImportDraft(['Tono: C', ...rows].join('\n'));
  assert.equal(draft.chordCount, 18);
  const original = arrangeSong(draft).layout;
  assert.deepEqual(original.map(textOf), rows);
  const changed = arrangeSong(draft, 'D').layout;
  const names = (row) => row.parts.filter(({ chord }) => chord).map(({ text }) => text);
  assert.deepEqual(changed.map(names), [
    ['D', 'G', 'B', 'D', 'G'], ['D/F#', 'G', 'A', 'Bm'],
    ['D/F#', 'G', 'A', 'Bm', 'A'], ['D7(b9)', 'G#m7-5'], [], ['A', 'D'],
  ]);
  assert.equal(textOf(changed[0]), '[Intro] D  G        B- D -G');
  assert.equal(textOf(changed[4]), rows[4]);
  assert.equal(textOf(changed[5]), 'A [?] D');
});

test('recognizes inverted chords around hyphens and preserves the instrumental repeat mark', () => {
  const line = 'Instrumental: A  G/B-C  G/D- A  G  F //1x';
  const draft = makeImportDraft('Tono: A\n' + line);
  assert.equal(draft.chordCount, 7);
  assert.equal(draft.source, alignedHeader + line);
  const names = (row) => row.parts.filter(({ chord }) => chord).map(({ text }) => text);
  for (const song of [draft, { source: alignedHeader + line, tone: 'A', mode: 'major' }]) {
    const [original] = arrangeSong(song).layout;
    assert.equal(textOf(original), line);
    assert.deepEqual(names(original), ['A', 'G/B', 'C', 'G/D', 'A', 'G', 'F']);
    const [changed] = arrangeSong(song, 'B').layout;
    assert.deepEqual(names(changed), ['B', 'A/C#', 'D', 'A/E', 'B', 'A', 'G']);
    assert.ok(textOf(changed).endsWith('G //1x'));
  }
});

test('recognizes progressions after section labels anywhere in a saved or imported song', () => {
  const rows = ['[Intro] C  F', '[Solo de guitarra]: F/C  G', 'Puente 2: G7  C',
    '[Refrán] A ti te doy gloria', '[Am]Canta hoy', '[Final] C  F6  Am7  G7  (F  F  F)'];
  const legacy = { source: '#!columnas\n' + rows.join('\n'), tone: 'C', mode: 'major' };
  const draft = makeImportDraft(['Tono: C', ...rows].join('\n'));
  assert.equal(draft.chordCount, 14);
  for (const song of [legacy, draft]) {
    const original = arrangeSong(song).layout;
    assert.equal(textOf(original.at(-1)), rows.at(-1));
    const changed = arrangeSong(song, 'D').layout;
    assert.equal(textOf(changed[3]), song === draft ? '[Coro]   A ti te doy gloria' : rows[3]);
    assert.equal(textOf(changed[4]), 'Bm');
    assert.equal(textOf(changed[5]), 'Canta hoy');
    assert.deepEqual(changed.at(-1).parts.filter(({ chord }) => chord).map(({ text }) => text),
      ['D', 'G6', 'Bm7', 'A7', 'G', 'G', 'G']);
  }
});

test('detects a repeated intro without a colon in the middle of an existing song', () => {
  const lines = ['G       Am7 F', 'Contigo quiero estar', '', '/1x Intro C  G  Am7  F', 'Intro A nadie le faltará'];
  const draft = makeImportDraft(['Tono: C', ...lines].join('\n'));
  assert.equal(draft.chordCount, 7);
  for (const song of [draft, { source: alignedHeader + lines.join('\n'), tone: 'C', mode: 'major' }]) {
    const { layout } = arrangeSong(song, 'D');
    assert.equal(textOf(layout[3]), '/1x Intro D  A  Bm7  G');
    assert.deepEqual(layout[3].parts.filter(({ chord }) => chord).map(({ text }) => text), ['D', 'A', 'Bm7', 'G']);
    assert.equal(textOf(layout[4]), lines[4]);
  }
  const source = rescanSongSource('(Intro) C\nG  D\nUna letra nueva');
  const [intro] = arrangeSong({ source, tone: 'C', mode: 'major' }).layout;
  assert.equal(textOf(intro), '(Intro) C');
  assert.deepEqual(intro.parts.filter(({ chord }) => chord).map(({ text }) => text), ['C']);
});

test('rescans manual additions, normalizes tabs and enables alignment of inline chords', () => {
  const original = alignedHeader + 'G       C\nPrimera letra';
  const source = original + '\n\n{Estrofa nueva}\nD\tG/B\nCanta\tnuevamente\n[Am]Otra letra [F]para cantar';
  const scanned = rescanSongSource(source);
  assert.ok(scanned.startsWith(original + '\n\n{Estrofa nueva}\n'));
  assert.equal(scanned, original + '\n\n{Estrofa nueva}\nD       G/B\nCanta   nuevamente\nAm         F\nOtra letra para cantar');
  assert.equal(rescanSongSource(scanned), scanned);
  const rows = editableChordRows(scanned);
  assert.deepEqual(rows.map(({ index, lyricIndex, notes }) => [index, lyricIndex, notes.map(({ start }) => start)]),
    [[0, 1, [0, 8]], [4, 5, [0, 8]], [6, 7, [0, 11]]]);
  const legacy = rescanSongSource('{Coro}\n[Am]Cantamos [F]juntos\n[C][G]Aleluya');
  assert.equal(legacy, alignedHeader + '{Coro}\nAm       F\nCantamos juntos\n[C][G]Aleluya');
  assert.equal(rescanSongSource('Una línea sin acordes'), 'Una línea sin acordes');
});

test('keeps both columns readable when a right-hand row starts two spaces early', () => {
  const left = ['C', 'Canta la primera frase', 'Canta la segunda frase', 'G', '[Refrán]'];
  const right = ['G', 'Suena la primera frase', 'Suena la segunda frase', 'Suena la tercera frase', '[Final] C  F6'];
  const rows = left.map((line, index) => line.padEnd(index === 3 ? 48 : 50) + right[index]);
  const draft = makeImportDraft(['Tono: C', ...rows].join('\n'));
  assert.equal(draft.chordCount, 5);
  const { layout, mobileLayout } = arrangeSong(draft);
  // «Refrán» se importa como «Coro» sin mover la columna derecha.
  assert.deepEqual(layout.map(textOf), rows.map((row) => row.replace('[Refrán]', '[Coro]  ')));
  assert.deepEqual(mobileLayout.map((row) => textOf(row).trim()), [...left.slice(0, -1), '[Coro]', '', ...right]);
  assert.deepEqual(arrangeSong(draft, 'D').mobileLayout.at(-1).parts.filter(({ chord }) => chord)
    .map(({ text }) => text), ['D', 'G6']);
});

test('finds a shared gutter when the OCR shifts the right column on every line', () => {
  const left = ['[Verso]', 'C', 'Canta la primera frase', 'Canta la segunda frase', 'Cierra el verso'];
  const right = ['[Puente]', 'G/B', 'Suena la primera frase', 'Suena la segunda frase', 'Cierra el puente'];
  const rows = left.map((line, index) => line.padEnd(48 + index) + right[index]);
  const draft = makeImportDraft(['Tono: C', ...rows].join('\n'));
  const { mobileLayout } = arrangeSong(draft);
  assert.deepEqual(mobileLayout.map((row) => textOf(row).trim()), [...left, '', ...right]);
  assert.equal(draft.chordCount, 2);
});

test('restores a chord stuck at the end of the preceding lyric in saved and newly imported sheets', () => {
  const lyric = 'Línea anterior de la letra';
  const next = 'Línea donde entra el acorde';
  const merged = lyric + ' '.repeat(32) + 'A';
  const otherColumn = ['[Verso]', 'Canta el primer verso', 'Canta el segundo verso', 'Canta el tercer verso', 'Canta el último verso'];
  const songColumn = ['[Puente 2]', 'E      C#m     B', merged, '', next];
  const sourceLines = otherColumn.map((text, index) => songColumn[index] ? text.padEnd(50) + songColumn[index] : text);
  const song = { tone: 'E', mode: 'major', source: '#!columnas\n' + sourceLines.join('\n') };
  const draft = makeImportDraft('Tono: E\n' + sourceLines.join('\n'));
  assert.equal(draft.chordCount, 4);
  assert.doesNotMatch(draft.source, /letra {32}A/u);
  for (const candidate of [song, draft]) {
    const { mobileLayout } = arrangeSong(candidate);
    assert.deepEqual(mobileLayout.slice(-3).map(textOf), [lyric, 'A', next]);
    assert.deepEqual(mobileLayout.at(-2).parts, [{ text: 'A', chord: true }]);
    assert.equal(textOf(arrangeSong(candidate, 'F').mobileLayout.at(-2)), 'A#');
  }
  const single = makeImportDraft(['Tono: E', 'E    B', merged, next].join('\n'));
  assert.deepEqual(arrangeSong(single).layout.map(textOf), ['E    B', lyric, 'A', next]);
});

test('keeps wide chord positions in a single-column sheet and removes a shared page margin on mobile', () => {
  const wide = ['A'.padEnd(36) + 'E', 'Primera línea', 'A'.padEnd(36) + 'E', 'Otra línea',
    'A'.padEnd(36) + 'E', 'Tercera línea', 'A'.padEnd(36) + 'E', 'Cuarta línea'];
  const song = { tone: 'A', mode: 'major', source: '#!columnas\n' + wide.join('\n') };
  assert.equal(arrangeSong(song).mobileLayout, undefined);
  const spaced = ['Capo: 4', ...wide.map((line) => ' '.repeat(80) + line)];
  assert.deepEqual(arrangeSong({ ...song, source: '#!columnas\n' + spaced.join('\n') }).mobileLayout.map(textOf),
    ['Capo: 4', ...wide]);
});

test('repairs Windows OCR slash chords in chord rows while keeping lyrics intact', () => {
  const text = ['Tono: A', '[Intro] AIC#  D  F#m  E', '         BID*    F#', 'Texto con BID* aquí'].join('\n');
  const read = makeImportDraft(text, {}, { repairOcr: true });
  assert.equal(read.chordCount, 6);
  const original = arrangeSong(read).layout;
  assert.equal(textOf(original[0]), '[Intro] A/C#  D  F#m  E');
  assert.equal(textOf(original[1]), '         B/D#    F#');
  assert.equal(textOf(original[2]), 'Texto con BID* aquí');
  assert.equal(textOf(arrangeSong(read, 'Bb').layout[1]), '         C/E     G');
  assert.match(makeImportDraft(text).source, /AIC#|BID\*/u);
});

test('preserves leading spaces, repeated rows and chord columns from Gemini through projection', async (t) => {
  const rows = ['Tonalidad: D', '[Intro] D    A', '', '      Dm    A#', 'Canta hoy    otra vez',
    '      Dm    A#', 'Canta hoy    otra vez', '                        G/B', '                        Canta'];
  const metadata = { title: 'Prueba', artist: 'Grupo', key: 'D' };
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const request = JSON.parse(options.body);
    assert.equal(request.generationConfig.responseJsonSchema.properties.rows.type, 'array');
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ ...metadata, rows }) }] } }] });
  });
  const result = await recognizeGeminiImage(Buffer.from([1]), 'png', 'test');
  assert.deepEqual(result, { ...metadata, chart: rows.join('\n') });
  const draft = makeGeminiDraft(result);
  assert.equal(draft.tone, 'D');
  assert.equal(draft.chordCount, 7);
  const { layout } = arrangeSong(draft);
  assert.deepEqual(layout.map(textOf), rows.slice(1));
  assert.deepEqual(arrangeSong(draft, 'E').layout[2].parts.filter(({ chord }) => chord).map(({ text }) => text),
    ['Em', 'C']);
});

test('rejects a long flattened song even when a key line and blank rows are present', () => {
  const flattened = 'D     F#m Prueba de letra E     A Otra frase '.repeat(15);
  assert.equal(makeGeminiDraft({ key: 'A', chart: '\nTono: A\n\n' + flattened }), null);
  assert.equal(makeGeminiDraft({ key: 'A', chart: flattened }), null);
  assert.ok(makeGeminiDraft({ key: 'A', chart: 'A     D     E' }));
});

test('checks the original image in a second request and imports the reviewed chords', async (t) => {
  let calls = 0;
  const image = Buffer.from([1, 2, 3]);
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const [prompt, attachment] = JSON.parse(options.body).contents[0].parts;
    assert.equal(attachment.inlineData.data, image.toString('base64'));
    if (calls) assert.match(prompt.text, /segunda lectura[\s\S]+\[Intro\] C/u);
    const rows = ['[Intro] C', 'G', 'Canta hoy'];
    if (calls++) rows[0] = '[Intro] C -F';
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{
      text: JSON.stringify({ title: 'Prueba', artist: 'Grupo', key: 'C', rows }),
    }] } }] });
  });
  const result = await readGeminiDraft(image, 'png', 'test');
  assert.equal(calls, 2);
  assert.equal(result.draft.chordCount, 3);
  assert.match(result.notice, /segunda lectura/u);
});

test('preserves the first Gemini chart when a partial review still contains some chords', async (t) => {
  const originalRows = ['[Intro] C    G', '    B/D#      Am', 'Canta hoy otra vez', '    F#m7', 'Sigue el canto'];
  const scans = [originalRows, ['[Intro] C', 'Canta hoy otra vez']];
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{
      text: JSON.stringify({ title: 'Prueba', artist: 'Grupo', key: 'C', rows: scans.shift() }),
    }] } }],
  }));

  const { draft, notice } = await readGeminiDraft(Buffer.from([1, 2, 3]), 'png', 'test');
  const { layout } = arrangeSong(draft);
  assert.equal(scans.length, 0);
  assert.equal(draft.chordCount, 5);
  assert.deepEqual(layout.map(textOf), originalRows);
  assert.match(notice, /primera lectura.*menos acordes/u);
});

test('imports Gemini columns from left to right and rejects a review that interleaves them', async (t) => {
  const rows = ['[Verso]', '    C       G', 'Primera estrofa', 'Sigue el verso'];
  const rightRows = ['', '[Puente]', '    B/D#', 'Ahora el puente'];
  const scans = [{ rows, rightRows }, {
    rows: ['[Verso]', '[Puente]', '    C       G', '    B/D#', 'Primera estrofa', 'Ahora el puente', 'Sigue el verso'],
    rightRows: [],
  }];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { generationConfig } = JSON.parse(options.body);
    assert.ok(generationConfig.responseJsonSchema.required.includes('rightRows'));
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{
      text: JSON.stringify({ title: 'Prueba', artist: 'Grupo', key: 'C', ...scans.shift() }),
    }] } }] });
  });

  const { draft, notice } = await readGeminiDraft(Buffer.from([1]), 'png', 'test');
  assert.equal(draft.chordCount, 3);
  const { layout } = arrangeSong(draft);
  assert.deepEqual(layout.map(textOf), [...rows, ...rightRows]);
  assert.match(notice, /orden de las columnas/u);
});

test('removes the banner above a printed key without removing chart rows', () => {
  const lines = ['MEGA', 'Precio regular 17.900', 'Compás: 4/4', 'Tonalidad: D', 'Intro (x3)', 'D    A    C    G', 'Canta hoy', 'Fin'];
  const draft = makeImportDraft(lines.slice(imageChartStart(lines)).join('\n'));
  assert.equal(draft.tone, 'D');
  assert.equal(draft.chordCount, 4);
  assert.match(draft.source, /Compás: 4\/4\nIntro \(x3\)/u);
  assert.doesNotMatch(draft.source, /MEGA|Precio regular/u);
  assert.equal(imageChartStart(['Intro: C', 'Tono: C', 'Canto', 'Letra']), 0);
  assert.equal(imageChartStart(['Suena la canción', 'D   A', 'Fin']), 0);
});

test('imports editable metadata separately from the chart and prefers the printed key', () => {
  const draft = makeImportDraft('Tonalidad: Si♭ menor\n  Fm\nCanta hoy', {
    title: ' Eres fiel ', artist: ' Coalo Zamorano ', key: 'D',
  });
  assert.equal(draft.title, 'Eres fiel');
  assert.equal(draft.artist, 'Coalo Zamorano');
  assert.equal(draft.tone, 'Bb');
  assert.equal(draft.mode, 'minor');
  assert.equal(draft.source, '#!columnas\n  Fm\nCanta hoy');
  assert.equal(makeImportDraft('Am  F\nCanta hoy', { key: 'F#m' }).mode, 'minor');
  assert.equal(makeImportDraft('Am  F\nCanta hoy').tone, null);
});

test('reads unlabeled image headings and keeps secondary credits out of the song', () => {
  assert.deepEqual(imageHeader(['Cristo    Eres Hermoso', '', 'Marcos   Brunet', '', 'Principal', 'A      B']).metadata,
    { title: 'Cristo Eres Hermoso', artist: 'Marcos Brunet' });
  const centered = ['    CRISTO', '   Americas Som do Reino & Toma tu Lugar', '', 'Intro : G G/B', 'Verso 1:', 'Canta hoy'];
  const header = imageHeader(centered);
  const draft = makeImportDraft(centered.slice(header.start).join('\n'), header.metadata);
  assert.equal(draft.title, 'CRISTO');
  assert.equal(draft.artist, 'Americas Som do Reino & Toma tu Lugar');
  assert.equal(draft.chordCount, 2);
  const page = ['Cristo eres hermoso', 'Marcos Brunet', 'Marcos Brunet', 'Día y Noche [2021]', '', 'Intro:', 'G      A', 'Canta hoy'];
  assert.deepEqual(imageHeader(page), { metadata: { title: 'Cristo eres hermoso', artist: 'Marcos Brunet' }, start: 5 });
  const rated = ['Eres fiel', '8.11/10(27)', 'Coalo Zamorano', 'Coalo Zamorano', 'Tonalidad: D', 'Compás: 4/4', 'Verso 1:', 'D   A', 'Canta hoy'];
  assert.deepEqual(imageHeader(rated).metadata, { title: 'Eres fiel', artist: 'Coalo Zamorano' });
  assert.deepEqual(imageHeader(['G     A', 'Canta hoy', 'Intro:']), { metadata: {}, start: 0 });
});

test('renames imported section labels to the names the team uses without moving chords', () => {
  const read = (text) => makeImportDraft(text).source.slice(alignedHeader.length);
  for (const [printed, expected] of [
    ['[Estribillo]', '[Coro]'], ['Estribillo', 'Coro'], ['ESTRIBILLO 2:', 'Coro 2:'], ['[Estribillo] (x2)', '[Coro] (x2)'],
    ['(Refrán)', '(Coro)'], ['[Refrão]', '[Coro]'], ['[Chorus]', '[Coro]'], ['{estribillo}', '{Coro}'],
    ['[Pre-Estribillo]', '[Pre-Coro]'], ['pre coro', 'Pre-Coro'], ['PRECORO:', 'Pre-Coro:'],
    ['[Introducción]', '[Intro]'], ['[Verse 1]', '[Verso 1]'], ['[Bridge]', '[Puente]'], ['[primera parte]', '[Primera Parte]'],
    ['(Repetir estribillo)', '(Repetir Coro)'], ['[Último Estribillo]', '[Último Coro]'], ['Estribillo final', 'Coro final'],
    ['[Estribillo]  C  G', '[Coro]        C  G'], ['Estribillo: C  G', 'Coro:       C  G'], ['Precoro  C  G', 'Pre-Coro C  G'],
  ]) assert.equal(read(printed + '\nCanta conmigo hoy').split('\n')[0], expected);
  for (const lyric of ['Canto el estribillo de tu amor', 'Solo tú eres santo', 'Eres   solo   mío', 'Coro de ángeles', 'Al final (coro)']) {
    assert.equal(read(lyric), lyric);
  }
  const { source, chordCount } = makeImportDraft('[Estribillo]\nAm       F\nCantamos juntos');
  assert.equal(source, alignedHeader + '[Coro]\nAm       F\nCantamos juntos');
  assert.equal(chordCount, 2);
  assert.equal(imageHeader(['Estribillo', 'Tono: C']).metadata.title, undefined);
});

test('renames section labels in pasted text when a song is saved', () => {
  const save = (source) => rescanSongSource(source, { preserveInline: true });
  assert.equal(save(alignedHeader + '[Coro]\nG\nCanta\n\n[Estribillo]\nC      G\nNuestro estribillo es Cristo'),
    alignedHeader + '[Coro]\nG\nCanta\n\n[Coro]\nC      G\nNuestro estribillo es Cristo');
  assert.equal(save('[Estribillo]\r\n[C]Santo'), '[Coro]\r\n[C]Santo');
  assert.equal(save('[Estribillo] [C]Santo [G]eres'), '[Coro] [C]Santo [G]eres');
  assert.equal(save('Pre-Estribillo\nLetra\tsin acordes'), 'Pre-Coro\nLetra\tsin acordes');
  assert.equal(save('[Estribillo]  C  G'), alignedHeader + '[Coro]        C  G');
  assert.equal(rescanSongSource('[Estribillo]\n[C]Santo'), alignedHeader + '[Coro]\nC\nSanto');
  const saved = save('[Estribillo]\nC  G\nSanto');
  assert.equal(save(saved), saved);
});

test('translates Portuguese section labels and leaves Portuguese and Spanish lyrics alone', () => {
  const save = (source) => rescanSongSource(source, { preserveInline: true });
  for (const [printed, expected] of [
    ['[Ponte 1]', '[Puente 1]'], ['Ponte 2:', 'Puente 2:'], ['[Refrão]', '[Coro]'], ['[Pré-Refrão]', '[Pre-Coro]'],
    ['PRE - CORO:', 'Pre-Coro:'], ['[Primeira Parte]', '[Primera Parte]'], ['[Terceira Parte]', '[Tercera Parte]'],
    ['[Quarta Parte]', '[Cuarta Parte]'], ['[Introdução]', '[Intro]'], ['[Estrofe 1]', '[Estrofa 1]'], ['[Interlúdio]', '[Interludio]'],
    ['[Último Refrão]', '[Último Coro]'], ['[Ponte Final]', '[Puente Final]'], ['[Ponte] C  G', '[Puente] C  G'],
  ]) assert.equal(save(alignedHeader + printed), alignedHeader + expected);
  for (const lyric of ['Ponte de pie', 'Ponte en pie y canta', 'Achei o filho!', 'És a ponte para o céu', 'Seu nome']) assert.equal(save(lyric), lyric);
});

test('migrates existing songs and saves artist edits without losing legacy data', () => {
  const db = openDatabase(':memory:');
  try {
    db.exec(`
      CREATE TABLE repertoire (id TEXT PRIMARY KEY, title TEXT NOT NULL, tone TEXT NOT NULL,
        mode TEXT NOT NULL, source TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1) STRICT;
      INSERT INTO repertoire (id, title, tone, mode, source) VALUES ('old', 'Eres fiel', 'D', 'major', '[D]Canta hoy');
    `);
    const store = createRepertoireStore(db);
    const old = store.get('old');
    assert.equal(old.artist, '');
    assert.equal(old.externalUrl, '');
    assert.equal(old.capo, 0);
    assert.equal(old.pad, '');
    assert.equal(old.source, '[D]Canta hoy');
    assert.equal(store.update(old.id, { ...old, artist: 'Coalo Zamorano', externalUrl: 'https://youtu.be/test', capo: 4, pad: 'F' }), true);
    assert.equal(store.list().find(({ id }) => id === old.id).artist, 'Coalo Zamorano');
    assert.equal(store.list().find(({ id }) => id === old.id).externalUrl, 'https://youtu.be/test');
    assert.equal(arrangeSong(store.get(old.id)).artist, 'Coalo Zamorano');
    const { artist, externalUrl, capo, pad, ...legacyEdit } = store.get(old.id);
    assert.equal(store.update(old.id, legacyEdit), true);
    assert.equal(createRepertoireStore(db).get(old.id).artist, artist);
    assert.equal(createRepertoireStore(db).get(old.id).externalUrl, externalUrl);
    assert.equal(store.get(old.id).capo, capo);
    assert.equal(pad, 'F');
    assert.equal(store.get(old.id).pad, pad);
  } finally {
    db.close();
  }
});

test('keeps sung syllables as lyrics while reading Spanish chord rows', () => {
  const lyrics = ['La la la la', 'La, la, la', 'Fa la la', 'Mi sol', 'do re mi', 'A la', 'La La La'];
  for (const lyric of lyrics) {
    const { source } = makeImportDraft('G      D\n' + lyric);
    assert.equal(source, alignedHeader + 'G      D\n' + lyric);
    const { layout } = arrangeSong({ id: 'silabas', title: 'Sílabas', tone: 'G', mode: 'major', source }, 'A');
    assert.equal(layout[1].parts.map(({ text }) => text).join(''), lyric);
    assert.equal(layout[1].parts.some(({ chord }) => chord), false);
  }

  const rows = [['DO SOL LAm FA', 'C  G   Am  F'], ['Do    Sol    Fa', 'C     G      F'], ['do    sol    fa', 'C     G      F'],
    ['Sol', 'G'], ['la re7', 'A  D7'], ['Intro: do re', 'Intro: C  D'], ['A A A', 'A A A']];
  for (const [row, expected] of rows) {
    assert.equal(makeImportDraft(row + '\nCanta hoy').source, alignedHeader + expected + '\nCanta hoy');
  }
});

test('reads and transposes chords with tensions while keeping repeats and lyrics apart', () => {
  const read = (line, tone = 'C') => {
    const { layout } = arrangeSong({ id: 1, title: 'Tensiones', source: alignedHeader + line, tone: 'C', capo: 0, mode: 'major' }, tone);
    return layout[0].parts.filter(({ chord }) => chord).map(({ text }) => text);
  };
  assert.deepEqual(read('              D         E7(4/9)  E'), ['D', 'E7(4/9)', 'E']);
  assert.deepEqual(read('D  E7(4/9)/G#  E', 'D'), ['E', 'F#7(4/9)/A#', 'F#']);
  for (const chord of ['C7(9/13)', 'C7(#9/b13)', 'Bm7(5-)', 'Bm7(b5/9)', 'C(add9)', 'C7(sus4)', 'Cm(maj7)', 'Cm(M7)', 'A6/9', 'E7/9',
    'E7/4(9)', 'C7(9)(13)', 'C7M(9)', 'C(9,11)', 'C#m7(11)/G#', 'Bº', 'G/B']) assert.deepEqual(read('D   ' + chord + '  E'), ['D', chord, 'E']);
  assert.deepEqual(read('(A7-D)  G(x2)  Am (4x)'), ['A7', 'D', 'G', 'Am']);
  assert.deepEqual(read('(F C Dm A)//2x'), ['F', 'C', 'Dm', 'A']);
  for (const lyric of ['A 4/9 voces', 'Salmo 23(4/9)', 'Dios(2)']) assert.deepEqual(read(lyric), [], lyric);
});

test('reads chord rows with a trailing name, a description or a separate repeat count', () => {
  const read = (line) => {
    const { layout } = arrangeSong({ id: 1, title: 'Etiquetas', source: alignedHeader + line, tone: 'C', capo: 0, mode: 'major' });
    assert.equal(layout[0].parts.map(({ text }) => text).join('').trimEnd(), line.trimEnd());
    return layout[0].parts.filter(({ chord }) => chord).map(({ text }) => text).join(' ');
  };
  assert.equal(read('( C#  D#  Fm  Cm) Instrumental'), 'C# D# Fm Cm');
  assert.equal(read('C  G  Am [Solo]'), 'C G Am');
  assert.equal(read('C  G  Piano'), 'C G');
  assert.equal(read('Intro (Final) X4 Am Am'), 'Am Am');
  assert.equal(read(' G D A Bm7 3 X'), 'G D A Bm7');
  assert.equal(read('(Figura del teclado antes del coro: F# A E C#)'), 'F# A E C#');
  for (const lyric of ['A mi solo', 'A Mi Solo', 'A final', 'Solo Instrumental', 'Tu amor es el final', 'Y el Señor nos dijo a todos: A Dios']) {
    assert.equal(read(lyric), '', lyric);
  }
});

test('reads chords joined by duration dots in new and saved songs without turning lyrics into chords', () => {
  const row = 'A#.... C/E - F....F/E';
  const song = (source, tone = 'F') => arrangeSong({ id: 1, title: 'Puntos', source, tone: 'F', capo: 0, mode: 'major' }, tone);
  const found = (layout) => layout[0].parts.filter(({ chord }) => chord).map(({ text }) => text);
  const printed = (layout) => layout[0].parts.map(({ text }) => text).join('');
  const saved = song(alignedHeader + row).layout;
  assert.deepEqual(found(saved), ['A#', 'C/E', 'F', 'F/E']);
  assert.equal(printed(saved), row);
  assert.deepEqual(found(song(alignedHeader + row, 'G').layout), ['C', 'D/F#', 'G', 'G/F#']);
  assert.equal(rescanSongSource(row), alignedHeader + row);
  assert.deepEqual(found(song(alignedHeader + 'Intro: Sib…Do/Mi..Fa').layout), ['A#', 'C/E', 'F']);
  const labeled = song(alignedHeader + 'Solo de Guitarra 2:  ' + row).layout;
  assert.deepEqual(found(labeled), ['A#', 'C/E', 'F', 'F/E']);
  assert.equal(printed(labeled), 'Solo de Guitarra 2:  ' + row);
  const single = '[Intro] Dm.E. F. A#  N.C.';
  assert.deepEqual(found(song(alignedHeader + single).layout), ['Dm', 'E', 'F', 'A#', 'N.C.']);
  assert.equal(printed(song(alignedHeader + single).layout), single);
  assert.deepEqual(found(song(alignedHeader + '   Gm   C   Dm.E. F. A#', 'G').layout), ['Am', 'D', 'Em', 'F#', 'G', 'C']);
  for (const lyric of ['La.la.la', 'Amén.Dios', 'La...la...la', 'A...Dios', 'Santo....Santo', 'Ven...a mi', 'Solo de Dios: A El', 'Hijo de la Luz A Dios']) {
    assert.deepEqual(found(song(alignedHeader + lyric).layout), [], lyric);
  }
});

test('recognizes labeled progressions and bracketed note runs joined by hyphens', () => {
  const rows = ['GUITARRA Am-G-F C G Am- G-Am (x2)', 'INTRUMENTAL Am-Am C-C G Am (PIANO)',
    '1 [A-A-E-G-A-C-C, G-A, A-E-G-A, C-D E G]', '2 [A-A-E-G-A-C-C, G-A, A-E-G-A, G-G#-A-C D]',
    '3 [A-A-E-G-A-C-C, G-A, A-E-G-A, C-C B-B]'];
  const draft = makeImportDraft(['Tono: Am', ...rows].join('\n'));
  const original = arrangeSong(draft).layout;
  assert.deepEqual(original.map(textOf), rows);
  const names = (row) => row.parts.filter(({ chord }) => chord).map(({ text }) => text).join(' ');
  assert.deepEqual(original.map(names), ['Am G F C G Am G Am', 'Am Am C C G Am',
    'A A E G A C C G A A E G A C D E G', 'A A E G A C C G A A E G A G G# A C D', 'A A E G A C C G A A E G A C C B B']);
  const changed = arrangeSong(draft, 'B').layout;
  assert.equal(names(changed[0]), 'Bm A G D A Bm A Bm');
  assert.equal(textOf(changed[1]), 'INTRUMENTAL Bm-Bm D-D A Bm (PIANO)');
  assert.equal(names(changed[3]), 'B B F# A B D D A B B F# A B A A# B D E');

  for (const lyric of ['Gloria a Dios', 'Bajo la', 'Piano', 'Canta la mi sol', 'Vitamina A E', 'Hoy A ti', '[Coro A]',
    '1 [Coro]', 'A Dios (coro)', '[la la la]', 'Santo Señor A']) {
    const { layout } = arrangeSong({ tone: 'C', mode: 'major', source: alignedHeader + lyric });
    assert.equal(names(layout[0]), '', lyric);
  }
  const [marker] = arrangeSong({ tone: 'C', mode: 'major', source: alignedHeader + '[Am]Canta [G]hoy' }).layout;
  assert.equal(names(marker), 'Am G');
});
