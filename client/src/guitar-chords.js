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
]

const openForms = {
  C: 'x32010/032010', D: 'xx0232/000132', E: '022100/023100', G: '320003/210003', A: 'x02220/001230',
  Am: 'x02210/002310', Dm: 'xx0231/000231', Em: '022000/023000',
  A7: 'x02020/002030', B7: 'x21202/021304', C7: 'x32310/032410', D7: 'xx0212/000213',
  E7: '020100/020100', G7: '320001/320001',
  Cmaj7: 'x32000/032000', Dmaj7: 'xx0222/000111', Gmaj7: '320002/320001',
  Am7: 'x02010/002010', Dm7: 'xx0211/000211', Em7: '020000/020000',
  Asus2: 'x02200/001200', Dsus2: 'xx0230/000130', Asus4: 'x02230/001230', Dsus4: 'xx0233/000134',
  Cadd9: 'x32033/021034',
}

const inversions = {
  'A/C#': 'x42220/041110', 'Am/G': '302210/402310', 'C/E': '032010/032010', 'C/G': '332010/342010',
  'D/F#': '2x0232/100243', 'E/G#': '4x2400/301400', 'G/B': 'x20033/010034', 'G/D': 'xx0003/000003',
}

function shape(code, offset = 0) {
  const [frets, fingers] = code.split('/')
  return Array.from(frets, (fret, string) => {
    if (fret === 'x') return { fret: null, finger: 0 }
    const position = Number(fret) + offset
    return { fret: position, finger: position ? Number(fingers[string]) : 0 }
  })
}

function createChord(symbol, name, shapes) {
  const seen = new Set()
  const positions = shapes.filter((strings) => {
    const key = strings.map(({ fret }) => fret ?? 'x').join(',')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const flats = symbol.replace(/[A-G]#/gu, (note) => flatNames[note] ?? note)
  const root = symbol.match(/^[A-G][#b]?/u)[0]
  return { symbol, name, positions, aliases: [symbol, flats, `${root} ${name}`, name].map(searchKey) }
}

function searchKey(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('♯', '#').replaceAll('♭', 'b')
    .replace(/^([A-G][#b]?)M7/u, '$1maj7').toLowerCase().replace(/\s+/gu, '')
}

export const guitarChords = [
  ...roots.flatMap((root, index) => qualities.map(([suffix, name, fromE, fromA]) => {
    const symbol = root + suffix
    const closed = [[fromE, (index + 8) % 12], [fromA, (index + 3) % 12]]
      .filter(([code]) => code).sort((a, b) => a[1] - b[1])
    const positions = closed.map(([code, offset]) => shape(code, offset))
    if (openForms[symbol]) positions.unshift(shape(openForms[symbol]))
    return createChord(symbol, name, positions)
  })),
  ...Object.entries(inversions).map(([symbol, code]) => createChord(symbol, 'Con bajo indicado', [shape(code)])),
]

const popularSymbols = ['C', 'D', 'E', 'G', 'A', 'Am', 'Em', 'Dm', 'F', 'Bm', 'F#m', 'Cadd9']
const popularChords = popularSymbols.map((symbol) => guitarChords.find((chord) => chord.symbol === symbol))

export function searchGuitarChords(query) {
  const term = searchKey(query.trim())
  if (!term) return popularChords
  const matches = guitarChords.filter(({ aliases }) =>
    aliases.slice(0, 2).some((alias) => alias.startsWith(term)) ||
    (term.length >= 3 && aliases.slice(2).some((alias) => alias.startsWith(term))))
  return matches.sort((first, second) => Number(second.aliases.slice(0, 2).includes(term)) - Number(first.aliases.slice(0, 2).includes(term)))
}
