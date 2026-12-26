// Nombres de las partes de una canción. El servidor los unifica al importar y la app los resalta en la letra.

export const chorusWords = '(?:coro|estribillo|refr[aá]n|refr[aã]o|chorus)';
// Palabras que se reconocen y nombre con el que se guarda la sección. Cifra Club escribe «Estribillo» donde el grupo usa «Coro»
// y a veces deja nombres en portugués, como «Ponte» o «Primeira Parte».
export const sectionNames = [
  ['intro(?:ducci[oó]n|du[cç][aã]o)?', 'Intro'], ['pr[eé] ?-? ?' + chorusWords, 'Pre-Coro'], [chorusWords, 'Coro'],
  ['vers[oe]', 'Verso'], ['estrof[ae]', 'Estrofa'], ['puente|ponte|bridge', 'Puente'], ['interl[uú]dio|interlude', 'Interludio'],
  ['instrumental', 'Instrumental'], ['solo', 'Solo'], ['final', 'Final'], ['outro', 'Outro'],
  ['prime(?:i)?ra parte', 'Primera Parte'], ['segunda parte', 'Segunda Parte'], ['terce(?:i)?ra parte', 'Tercera Parte'],
  ['(?:cuarta|quarta) parte', 'Cuarta Parte'], ['quinta parte', 'Quinta Parte'],
].map(([words, name]) => ({ words, name }));
export const instrumentWords = '(?:guitarra|piano|teclado|bajo|bater[ií]a|viol[ií]n|saxo|trompeta)';
