// Notas de cada acorde para el teclado de piano. Las alturas usan números MIDI: 60 es el do central.

const pitchClasses = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const letters = ['C', 'D', 'E', 'F', 'G', 'A', 'B']
const naturalPitches = [0, 2, 4, 5, 7, 9, 11]
const middleC = 60

// El grado conserva el nombre musical de la nota. Su intervalo determina qué tecla se pulsa.
const formulas = {
  '': [[1, 0], [3, 4], [5, 7]],
  m: [[1, 0], [3, 3], [5, 7]],
  7: [[1, 0], [3, 4], [5, 7], [7, 10]],
  maj7: [[1, 0], [3, 4], [5, 7], [7, 11]],
  m7: [[1, 0], [3, 3], [5, 7], [7, 10]],
  sus2: [[1, 0], [2, 2], [5, 7]],
  sus4: [[1, 0], [4, 5], [5, 7]],
  add9: [[1, 0], [3, 4], [5, 7], [9, 14]],
  dim: [[1, 0], [3, 3], [5, 6]],
  dim7: [[1, 0], [3, 3], [5, 6], [7, 9]],
  m7b5: [[1, 0], [3, 3], [5, 6], [7, 10]],
  aug: [[1, 0], [3, 4], [5, 8]],
  5: [[1, 0], [5, 7]],
  6: [[1, 0], [3, 4], [5, 7], [6, 9]],
  m6: [[1, 0], [3, 3], [5, 7], [6, 9]],
  'm(maj7)': [[1, 0], [3, 3], [5, 7], [7, 11]],
  madd9: [[1, 0], [3, 3], [5, 7], [9, 14]],
  add11: [[1, 0], [3, 4], [5, 7], [11, 17]],
  9: [[1, 0], [3, 4], [5, 7], [7, 10], [9, 14]],
  maj9: [[1, 0], [3, 4], [5, 7], [7, 11], [9, 14]],
  m9: [[1, 0], [3, 3], [5, 7], [7, 10], [9, 14]],
  m11: [[1, 0], [3, 3], [5, 7], [7, 10], [9, 14], [11, 17]],
  // La posición de 13 omite la onceava natural, como en el diagrama de guitarra.
  13: [[1, 0], [3, 4], [5, 7], [7, 10], [9, 14], [13, 21]],
  '7sus4': [[1, 0], [4, 5], [5, 7], [7, 10]],
  '9sus4': [[1, 0], [4, 5], [5, 7], [7, 10], [9, 14]],
  '7b5': [[1, 0], [3, 4], [5, 6], [7, 10]],
  '7#5': [[1, 0], [3, 4], [5, 8], [7, 10]],
  '7b9': [[1, 0], [3, 4], [5, 7], [7, 10], [9, 13]],
  '7#9': [[1, 0], [3, 4], [5, 7], [7, 10], [9, 15]],
}

// Escribe la nota según su grado. Por ejemplo, la tercera menor de C es E♭ y no D♯.
function noteName(root, degree, pitch) {
  const letterIndex = letters.indexOf(root[0]) + degree - 1
  const letter = letterIndex % 7
  const naturalPitch = middleC + naturalPitches[letter] + Math.floor(letterIndex / 7) * 12
  const alteration = pitch - naturalPitch
  return letters[letter] + (alteration < 0 ? '♭' : '♯').repeat(Math.abs(alteration))
}

export function pianoChordNotes({ root, symbol }) {
  const [quality, bass] = symbol.slice(root.length).split('/')
  const rootIndex = pitchClasses.indexOf(root)
  const notes = formulas[quality].map(([degree, interval]) => {
    const pitch = middleC + rootIndex + interval
    return { pitch, name: noteName(root, degree, pitch) }
  })
  if (!bass) return notes

  const bassIndex = pitchClasses.indexOf(bass)
  const bassPitch = middleC + bassIndex
  // Coloca la nota de bajo debajo del resto y conserva una sola tecla para esa nota.
  const upper = notes.filter(({ pitch }) => pitch % 12 !== bassIndex)
    .map((note) => note.pitch < bassPitch ? { ...note, pitch: note.pitch + 12 } : note)
    .sort((first, second) => first.pitch - second.pitch)
  return [{ pitch: bassPitch, name: bass.replace('#', '♯'), bass: true }, ...upper]
}

export function isBlackPianoKey(pitch) {
  return pitchClasses[pitch % 12].endsWith('#')
}
