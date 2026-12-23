import assert from 'node:assert/strict';
import test from 'node:test';
import { alignedHeader, isChordRow } from '../src/chords.js';
import { alignScanToImage } from '../src/image-alignment.js';
import { readGeminiDraft } from '../src/song-import.js';

const sheet = [
  'Am  G  F                C',
  'El Señor se ha levantado',
  ' E7                 Am',
  'A triunfado con poder',
  '',
  'Am  G  F      C       G        Am',
  '      Levántate, levántate Señor',
];

// Dibuja cada letra como un bloque. Así la prueba conoce la columna exacta sin depender de una fuente.
function draw(columns, { advance = 12.6, dark = true } = {}) {
  const width = 1000;
  const height = 40 + Math.max(...columns.map(({ rows }) => rows.length)) * 34;
  const pixels = Buffer.alloc(width * height * 4, dark ? 11 : 255);
  for (const { rows, left } of columns) {
    rows.forEach((row, line) => {
      const color = isChordRow(row) ? [14, 54, 102] : dark ? [100, 100, 100] : [40, 40, 40];
      [...row].forEach((letter, column) => {
        if (letter === ' ') return;
        const start = Math.round(left + column * advance + 1);
        for (let y = 20 + line * 34; y < 36 + line * 34; y++) {
          for (let x = start; x < start + 10; x++) pixels.set(color, (y * width + x) * 4);
        }
      });
    });
  }
  return { pixels, width, height };
}

const misplaced = (rows) => rows.map((row) => row.trim().replace(/\s+/gu, isChordRow(row) ? '     ' : ' '));

function answerWith(t, scans) {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{
      text: JSON.stringify({ title: 'Prueba', artist: 'Grupo', key: 'Am', rows: scans[calls++] }),
    }] } }],
  }));
  return () => calls;
}

test('restores the printed columns of chords and lyrics from the image pixels', () => {
  for (const dark of [true, false]) {
    const { scan, verified } = alignScanToImage({ chart: misplaced(sheet).join('\n') },
      draw([{ rows: sheet, left: 26 }], { dark }), isChordRow);
    assert.equal(scan.chart, sheet.join('\n'));
    assert.equal(verified, true);
  }
});

test('measures each column of a two-column sheet on its own', () => {
  const right = ['  C        G', 'Santo, santo eres', '', 'F           Am', 'Toda la tierra canta'];
  const { scan, verified } = alignScanToImage(
    { chart: misplaced(sheet).join('\n'), rightChart: misplaced(right).join('\n') },
    draw([{ rows: sheet, left: 26 }, { rows: right, left: 560 }]), isChordRow);
  assert.equal(scan.chart, sheet.join('\n'));
  assert.equal(scan.rightChart, right.join('\n'));
  assert.equal(verified, true);
});

test('leaves the transcription alone when it does not correspond to the image', () => {
  const chart = 'Otra letra\ncompletamente diferente\n\nsin relación alguna con esta hoja\nni con sus acordes\nfin';
  const result = alignScanToImage({ chart }, draw([{ rows: sheet, left: 26 }]), isChordRow);
  assert.deepEqual(result, { scan: { chart }, verified: false, aligned: 0 });
});

test('skips the second Gemini request when every word fits the image', async (t) => {
  const calls = answerWith(t, [misplaced(sheet)]);
  const result = await readGeminiDraft(Buffer.from([1]), 'png', 'test', Promise.resolve(draw([{ rows: sheet, left: 26 }])));
  assert.equal(calls(), 1);
  assert.equal(result.aligned, true);
  assert.equal(result.draft.source, alignedHeader + sheet.join('\n'));
});

test('asks for a second reading when Gemini omits a row or shortens a chord', async (t) => {
  for (const partial of [sheet.filter((_, index) => index !== 2), sheet.map((row) => row.replace('E7', 'E'))]) {
    const calls = answerWith(t, [misplaced(partial), misplaced(sheet)]);
    const result = await readGeminiDraft(Buffer.from([1]), 'png', 'test', Promise.resolve(draw([{ rows: sheet, left: 26 }])));
    assert.equal(calls(), 2);
    assert.equal(result.draft.source, alignedHeader + sheet.join('\n'));
    t.mock.restoreAll();
  }
});

test('measures chords joined by an underline and rows printed in another typeface', () => {
  const rows = ['F#      C#  D#m          B', 'Te alabaré, te glorificaré', 'F#       C#            B', 'Te alabaré, mi buen Jesús'];
  const image = draw([{ rows, left: 26 }]);
  const lines = [...rows, '', 'Solo  guitarra  suave'];
  // El corrector de Word subraya dos acordes con una sola línea.
  for (let x = 26 + Math.round(8 * 12.6); x < 26 + 15 * 12.6; x++) image.pixels.set([14, 54, 102], (37 * image.width + x) * 4);
  const other = draw([{ rows: ['', '', '', '', '', lines[5]], left: 26 }], { advance: 11.1 });
  const pixels = Buffer.concat([image.pixels, other.pixels.subarray(image.pixels.length)]);
  const { scan, aligned } = alignScanToImage({ chart: misplaced(lines).join('\n') }, { ...other, pixels }, isChordRow);
  assert.deepEqual(scan.chart.split('\n').slice(0, 4), rows);
  assert.equal(aligned, 5);
});

test('reads a progression that ends with a performance cue', () => {
  for (const row of ['Em7   C   D   Bm7  segunda vuelta', 'G  D  (última vez)', 'C  G  Am bis']) assert.equal(isChordRow(row), true, row);
  for (const row of ['A última vez', 'A la última vez', 'Canta segunda vez', 'segunda vuelta']) assert.equal(isChordRow(row), false, row);
});
