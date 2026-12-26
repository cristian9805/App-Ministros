// Biblioteca de acordes de guitarra: digitaciones, búsqueda por símbolo y búsqueda por nombre.

import { expandGuitarPositions, lastGuitarFret } from './guitar-voicings.js'
import { toSharpTone } from './song-key.js'

const roots = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const flatNames = { 'C#': 'Db', 'D#': 'Eb', 'F#': 'Gb', 'G#': 'Ab', 'A#': 'Bb' }

// De la sexta cuerda a la primera, cada posición indica trastes/dedos. x apaga la cuerda y 0 la deja al aire.
// Las dos plantillas de cada calidad parten de una tónica en la sexta cuerda (E) o en la quinta (A).
const qualities = [
  ['', 'Mayor', '022100/134211', 'x02220/013241'],
  ['m', 'Menor', '022000/134111', 'x02210/013421'],
  ['7', 'Séptima dominante', '020100/131211', 'x02020/013141'],
  ['maj7', 'Séptima mayor', '021100/142311', 'x02120/013241'],
  ['m7', 'Séptima menor', '020000/131111', 'x02010/013121'],
  ['sus2', 'Suspendido de segunda', null, 'x02200/013411'],
  ['sus4', 'Suspendido de cuarta', '022200/123411', 'x02230/012341'],
  ['add9', 'Novena añadida', null, 'x02420/012431'],
  ['dim', 'Disminuido', null, 'x0121x/012430'],
  ['dim7', 'Séptima disminuida', null, 'x01212/012324'],
  ['m7b5', 'Semidisminuido', null, 'x0101x/012130'],
  ['aug', 'Aumentado', null, 'x0322x/014230'],
  ['5', 'Quinta', null, 'x022xx/013400'],
  ['6', 'Sexta mayor', null, 'x02222/013333'],
  ['m6', 'Sexta menor', null, 'x02212/013324'],
  ['m(maj7)', 'Menor con séptima mayor', '021000/132111'],
  ['madd9', 'Menor con novena añadida', '022002/123114'],
  ['add11', 'Onceava añadida', null, 'x00220/011231'],
  ['9', 'Novena dominante', null, 'x02423/012423'],
  ['maj9', 'Novena mayor', null, 'x02424/012324'],
  ['m9', 'Novena menor', '020002/131114'],
  ['m11', 'Onceava menor', '020203/131214'],
  ['13', 'Treceava dominante', '020122/131244'],
  ['7sus4', 'Séptima suspendida', null, 'x02030/012131'],
  ['9sus4', 'Novena suspendida', '020202/121314', 'x00000/011111'],
  ['7b5', 'Séptima con quinta bemol', null, 'x0102x/012130'],
  ['7#5', 'Séptima con quinta sostenida', null, 'x0302x/013120'],
  ['7b9', 'Séptima con novena bemol', null, 'x02323/012324'],
  ['7#9', 'Séptima con novena sostenida', '0x0103/101214'],
]

// Digitaciones abiertas propias de cada acorde. Se muestran antes que las formas con cejilla.
const openForms = {
  C: ['x32010/032010', 'x32013/032014', 'x35050/012030'],
  Cm: ['x3101x/031020'],
  C6: ['x32055/021034'],
  C7: ['x32310/032410', 'x35350/013240'],
  Cmaj7: ['x32000/032000', 'x32003/021003', 'x35000/012000'],
  Cadd9: ['x32033/021034', 'x30030/010020', 'x32030/021030'],
  Csus2: ['x30033/010023', 'x30013/020013'],
  Csus4: ['x33011/034011'],
  Cmaj9: ['x30000/010000'],
  Cadd11: ['x33010/023010'],
  'C/D': ['xx0010/000010'],
  'C/A#': ['x12010/013020'],
  'C/E': ['032010/032010', '032013/032014'],
  'C/G': ['332010/342010', '33201x/342010'],

  D: ['xx0232/000132', 'x50232/040132'],
  Dm: ['xx0231/000231'],
  D6: ['xx0202/000102'],
  D7: ['xx0212/000213'],
  Dmaj7: ['xx0222/000111'],
  Dm7: ['xx0211/000211'],
  Dsus2: ['xx0230/000130', 'x50230/030120'],
  Dsus4: ['xx0233/000134', 'xx0035/000013'],
  D7sus4: ['xx0213/000213'],
  Dadd9: ['x54230/043120', 'xx0252/000142'],
  Dmadd9: ['x53230/042130'],
  'D/A': ['x00232/000132'],
  'D/F#': ['2x0232/100243', '200232/100243'],
  'D/C': ['x30232/030142'],
  'D7/F#': ['200212/200314'],

  E: ['022100/023100', '022404/012304'],
  Em: ['022000/023000', '022003/012003'],
  E6: ['022120/023140'],
  E7: ['020100/020100', '020130/020130'],
  Emaj7: ['021100/031200', '021104/031204'],
  Em7: ['020000/020000', '020033/010023'],
  Eadd9: ['022102/023104', '024404/012304'],
  Esus2: ['024400/012300'],
  Esus4: ['002200/001200'],
  E7sus4: ['000200/000100'],
  Emadd9: ['xx2002/001002'],
  E9: ['020102/020103'],
  'E/G#': ['4x2400/301400', '422400/312400'],
  'E/B': ['x22100/023100'],
  'E/D': ['xx0100/000100'],

  F: ['10321x/104320'],
  Fmaj7: ['xx3210/003210'],
  Fsus2: ['xx3011/003011'],
  Fadd9: ['10301x/103020'],
  'F#m': ['20422x/104230'],
  'F#m7': ['202220/103330'],
  'F#7': ['xx4320/003210'],

  G: ['320003/210003', '320033/210034'],
  Gm: ['310033/210034'],
  G6: ['320000/210000', '320030/210030'],
  G7: ['320001/320001', '320031/320041'],
  Gmaj7: ['320002/320001', '320032/310042'],
  Gadd9: ['300003/100002', '320203/310204'],
  Gsus2: ['300033/100023'],
  Gsus4: ['330033/120034'],
  G7sus4: ['330011/340011'],
  Gmaj9: ['300002/200001'],
  'G/B': ['x20033/010034', 'x20003/010002'],
  'G/A': ['x05433/004312', 'x00003/000003'],
  'G/F': ['1x0003/100004'],
  'G7/B': ['x20001/020001'],
  'G/D': ['xx0003/000003', 'xx0403/000201'],

  A: ['x02220/001230', 'x02225/001114'],
  Am: ['x02210/002310', 'x02550/001230'],
  A6: ['x04220/003120'],
  Am6: ['x04210/003210'],
  A7: ['x02020/002030', 'x02023/001023'],
  Amaj7: ['x02120/002130', 'x02224/001234'],
  Am7: ['x02010/002010', 'x02013/002013'],
  Asus2: ['x02200/001200', 'x02400/001200'],
  Asus4: ['x02230/001230', 'x00230/000120'],
  A7sus4: ['x00030/000010', 'x02033/001023'],
  Aadd9: ['542200/431200'],
  Amadd9: ['x02410/002310'],
  A9: ['545000/213000'],
  'A/C#': ['x42220/041110', 'x42250/031240'],
  'A/B': ['x22220/011110'],
  'A/G': ['3x2220/201110'],
  'A/E': ['002220/001230'],
  'Am/E': ['032210/042310'],
  'Am/G': ['302210/402310', '302010/302010'],

  B: ['x21402/021403'],
  Bm: ['x20432/010432'],
  B7: ['x21202/021304'],
  Bm7: ['x20202/010203'],
  Bsus4: ['x24400/012300'],
  B7sus4: ['x24200/013200'],
}

// Tónica de la forma, tipo de acorde, distancia al bajo y digitación transportable.
const inversions = [
  ['C', '', 4, '032010/143121'],
  ['G', '', 7, 'xx0003/001114'],
  ['G', '', 2, 'x00003/011114'],
  ['C', '', 10, 'x12010/024131'],
  ['C', '7', 4, 'xx2313/002314'],
  ['A', 'm', 3, 'x3221x/042310'],
  ['A', 'm', 7, '002210/113421'],
  ['A', 'm', 10, '302210/413321'],
]

// Convierte «022100/023100» en una posición por cuerda, desplazada offset trastes.
function shape(code, offset = 0) {
  const [frets, fingers] = code.split('/')
  return Array.from(frets, (fret, string) => {
    if (fret === 'x') return { fret: null, finger: 0 }
    const position = Number(fret) + offset
    return { fret: position, finger: position ? Number(fingers[string]) : 0 }
  })
}

// Añade la misma forma una octava más arriba si cabe en el mástil.
function transportedPositions(code, offset) {
  const positions = [shape(code, offset)]
  const octave = shape(code, offset + 12)
  if (octave.every(({ fret }) => fret === null || fret <= lastGuitarFret)) positions.push(octave)
  return positions
}

// Las digitaciones adicionales se calculan la primera vez que se abre el acorde.
function createChord(root, symbol, name, shapes, optionalNotes = []) {
  const seen = new Set()
  const positions = shapes.filter((strings) => {
    const key = strings.map(({ fret }) => fret ?? 'x').join(',')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const flats = symbol.replace(/[A-G]#/gu, (note) => flatNames[note] ?? note)
  const suffix = searchKey(symbol.slice(root.length))
  let expanded
  return {
    root, symbol, name, suffix, aliases: [symbol, flats, `${root} ${name}`, name].map(searchKey),
    get positions() { return expanded ??= expandGuitarPositions(positions, optionalNotes) },
  }
}

// Ignora tildes, espacios y mayúsculas, salvo la M de séptima mayor.
function searchKey(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('♯', '#').replaceAll('♭', 'b')
    .replace(/^([A-G][#b]?)M7/u, '$1maj7').toLowerCase().replace(/\s+/gu, '')
}

export const guitarChordRoots = roots.map((symbol) => ({ symbol, flat: flatNames[symbol] }))

export const guitarChords = roots.flatMap((root, index) => [
  ...qualities.map(([suffix, name, fromE, fromA]) => {
    const symbol = root + suffix
    const closed = [[fromE, (index + 8) % 12], [fromA, (index + 3) % 12]]
      .filter(([code]) => code).sort((a, b) => a[1] - b[1])
    const positions = [...(openForms[symbol] ?? []).map((code) => shape(code)),
      ...closed.flatMap(([code, offset]) => transportedPositions(code, offset))]
    // En la 13.ª dominante se pueden omitir la quinta y la novena para tocarla con menos cuerdas.
    const optionalNotes = suffix === '13' ? [index + 7, index + 2] : []
    return createChord(root, symbol, name, positions, optionalNotes)
  }),
  ...inversions.map(([base, suffix, interval, code]) => {
    const bass = roots[(index + interval) % 12]
    const symbol = `${root}${suffix}/${bass}`
    const positions = [...(openForms[symbol] ?? []).map((form) => shape(form)),
      ...transportedPositions(code, (index - roots.indexOf(base) + 12) % 12)]
    return createChord(root, symbol, 'Con bajo indicado', positions)
  }),
])

const chordsBySymbol = new Map(guitarChords.map((chord) => [chord.symbol, chord]))
const enharmonicNotes = { 'B#': 'C', Cb: 'B', 'E#': 'F', Fb: 'E' }
const alternateQualities = {
  maj: '', min: 'm', M7: 'maj7', M9: 'maj9', 'Δ7': 'maj7', 'Δ9': 'maj9',
  min7: 'm7', min9: 'm9', sus: 'sus4', '7sus': '7sus4',
  '°': 'dim', '°7': 'dim7', 'ø': 'm7b5', 'ø7': 'm7b5', '+': 'aug', 4: 'sus4',
  // Las hojas suelen escribir las extensiones entre paréntesis, con la alteración delante o detrás.
  '7(9)': '9', '7(13)': '13', '7(4)': '7sus4', '4(7)': '7sus4',
  '7(4/9)': '9sus4', '7(9/4)': '9sus4', '7(4,9)': '9sus4', '7/4(9)': '9sus4', '7sus4(9)': '9sus4', '9(4)': '9sus4',
  '7/9': '9', '7/4': '7sus4', '/9': 'add9',
  '7(b9)': '7b9', '7(9-)': '7b9', '7(#9)': '7#9', '7(9+)': '7#9',
  '7(b5)': '7b5', '7(5-)': '7b5', '7(#5)': '7#5', '7(5+)': '7#5',
  'm7(b5)': 'm7b5', 'm7(5-)': 'm7b5', 'min7(b5)': 'm7b5',
  'm7(9)': 'm9', 'min7(9)': 'm9', 'm7(11)': 'm11', 'maj7(9)': 'maj9', 'M7(9)': 'maj9', '7M(9)': 'maj9',
  '(9)': 'add9', '(add9)': 'add9', 'm(9)': 'madd9', 'm(add9)': 'madd9', '(4)': 'sus4',
}

// Encuentra el acorde de una partitura, aunque use bemoles u otra escritura, como «Dbmin7».
export function findGuitarChord(symbol) {
  const match = /^([A-G][#b]?)((?:[^/]|\/(?=[#b]?\d))*)(?:\/([A-G][#b]?))?$/u.exec(
    symbol.trim().replaceAll('♯', '#').replaceAll('♭', 'b'),
  )
  if (!match) return undefined
  const [, root, suffix, bass] = match
  const note = (value) => enharmonicNotes[value] ?? toSharpTone(value)
  const quality = Object.hasOwn(alternateQualities, suffix) ? alternateQualities[suffix] : suffix
  return chordsBySymbol.get(note(root) + quality + (bass ? '/' + note(bass) : ''))
}

export function findGuitarChordRoot(query) {
  const term = searchKey(query.trim())
  return guitarChordRoots.find(({ symbol, flat }) => searchKey(symbol) === term || flat && searchKey(flat) === term)?.symbol
}

// Las coincidencias exactas aparecen primero.
export function searchGuitarChords(query, root) {
  const available = root ? guitarChords.filter((chord) => chord.root === root) : guitarChords
  const term = searchKey(query.trim())
  if (!term) return available
  const matches = available.filter(({ aliases, suffix }) =>
    suffix.startsWith(term) || aliases.slice(0, 2).some((alias) => alias.startsWith(term)) ||
    (term.length >= 3 && aliases.slice(2).some((alias) => alias.startsWith(term))))
  const rank = ({ aliases, suffix }) => aliases.slice(0, 2).includes(term) ? 2 : Number(suffix === term)
  return matches.sort((first, second) => rank(second) - rank(first))
}
