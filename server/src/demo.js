// El piloto usa una convocatoria fija. Estas canciones inicializan el repertorio de SQLite.
export const leader = 'Cristian';

export const musicians = [
  { id: 'ana', name: 'Ana Morales', role: 'Voz' },
  { id: 'daniel', name: 'Daniel Vega', role: 'Guitarra' },
];

export const songs = [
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
