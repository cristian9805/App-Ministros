import { createRepertoireStore } from '../src/repertoire-store.js';

// Repertorio inventado para las pruebas. La app se instala sin canciones.
const songs = [
  {
    id: 'nuevo-dia', title: 'Un nuevo día', key: 'Sol', sections: [
      { name: 'Verso', lines: [
        { chords: 'G               D', lyric: 'Amanece y puedo ver' },
        { chords: 'Em              C', lyric: 'Tu bondad al despertar' },
      ] },
      { name: 'Coro', lines: [
        { chords: 'G               D', lyric: 'Hoy levantamos nuestra voz' },
        { chords: 'Em              C', lyric: 'Tu esperanza nos sostiene, Dios' },
      ] },
    ],
  },
  {
    id: 'en-tu-presencia', title: 'En tu presencia', key: 'Re', sections: [
      { name: 'Verso', lines: [
        { chords: 'D               A', lyric: 'Aquí venimos a escuchar' },
        { chords: 'Bm              G', lyric: 'En tu presencia hay lugar' },
      ] },
      { name: 'Coro', lines: [
        { chords: 'D               A', lyric: 'Tu paz descansa sobre mí' },
        { chords: 'Bm              G', lyric: 'Y en tu luz vuelvo a sonreír' },
      ] },
    ],
  },
  {
    id: 'caminamos-en-tu-luz', title: 'Caminamos en tu luz', key: 'Do', sections: [
      { name: 'Verso', lines: [
        { chords: 'C               G', lyric: 'En cada paso estás aquí' },
        { chords: 'Am              F', lyric: 'Guías la senda al caminar' },
      ] },
      { name: 'Coro', lines: [
        { chords: 'C               G', lyric: 'Caminamos en tu luz' },
        { chords: 'Am              F', lyric: 'Con alegría cantamos a Jesús' },
      ] },
    ],
  },
];

const demoTones = { Sol: 'G', Re: 'D', Do: 'C' };

function demoChart(sections) {
  return sections.map(({ name, lines }) => [
    `{${name}}`,
    ...lines.map(({ chords, lyric }) => {
      let source = '';
      let previous = 0;
      for (const chord of chords.matchAll(/\S+/g)) {
        const position = Math.min(chord.index, lyric.length);
        source += lyric.slice(previous, position) + `[${chord[0]}]`;
        previous = position;
      }
      return source + lyric.slice(previous);
    }),
  ].join('\n')).join('\n\n');
}

export function addDemoSongs(db) {
  createRepertoireStore(db);
  const insert = db.prepare("INSERT INTO repertoire (id, title, tone, mode, source) VALUES (?, ?, ?, 'major', ?)");
  for (const song of songs) insert.run(song.id, song.title, demoTones[song.key], demoChart(song.sections));
  db.prepare('UPDATE service_setlist SET song_ids = ?').run(JSON.stringify(songs.map(({ id }) => id)));
}
