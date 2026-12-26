// Divide la hoja en las canciones de un popurrí y sus partes, para mostrarlas como botones y resaltar cada bloque.
// Usa las mismas indicaciones que song-cues.js muestra en dorado. Una parte llega hasta la siguiente marca.
// Las instrumentales terminan en la primera línea vacía después de sus acordes, porque la letra que sigue suele ir sin marca.

import { sectionNames } from '../../shared/section-names.js'
import { markSongCues } from './song-cues.js'

const names = [...sectionNames, { words: 'intermedio', name: 'Intermedio' }, { words: 'coda', name: 'Coda' },
  { words: '[uú]ltima parte', name: 'Última Parte' }, { words: 'parte(?= \\d)', name: 'Parte' }]
  .map(({ words, name }) => ({ name, pattern: new RegExp(`^(?:(\\d{1,2}) )?(?:${words})(?!\\p{L})(.*)$`, 'iu') }))
const instrumental = /^(?:Intro|Interludio|Instrumental|Solo)\b/u
const repeats = /(?<![\p{L}\p{N}])(?:[x×] ?\d{1,2}|\d{1,2} ?(?:[x×]|veces|vueltas))(?![\p{L}\p{N}])/giu
const shortNames = { 'Primera Parte': '1ª parte', 'Segunda Parte': '2ª parte', 'Tercera Parte': '3ª parte',
  'Cuarta Parte': '4ª parte', 'Quinta Parte': '5ª parte' }

const isBlank = ({ parts }) => !parts.some(({ text }) => text.trim())

// «CORO X2» es Coro y «1 Solo guitarra» es Solo 1. Devuelve null si la indicación no nombra una parte.
export function readSectionName(text) {
  const plain = text.replace(repeats, ' ').replace(/\s*-\s*/gu, '-').replace(/[^\p{L}\p{N}-]+/gu, ' ').trim()
  for (const { name, pattern } of names) {
    const match = pattern.exec(plain)
    if (!match) continue
    const number = match[1] ?? /(?<!\p{L})\d{1,2}(?!\p{L})/u.exec(match[2])?.[0]
    return { name, number }
  }
  return null
}

// Devuelve los bloques en orden. row es la fila donde empieza cada uno y end, la siguiente a la última con contenido.
// Los que tienen title son canciones del popurrí. song indica a cuál pertenece cada parte, desde 0.
export function findSongSections(rows) {
  const sections = []
  const times = new Map()
  let song = 0
  let songs = 0
  rows.forEach((row, index) => {
    if (row.songPart) {
      song = songs++
      sections.push({ row: index, song, title: row.songPart.title })
      return
    }
    const parts = markSongCues(row)
    for (let mark = 0; mark < parts.length; mark++) {
      const found = parts[mark].cue && readSectionName(parts[mark].text)
      if (!found) continue
      const suffix = found.number ? ' ' + found.number : ''
      const name = found.name + suffix
      const time = (times.get(`${song}:${name}`) ?? 0) + 1
      times.set(`${song}:${name}`, time)
      sections.push({ row: index, song, mark, label: (shortNames[found.name] ?? found.name) + suffix,
        name: time > 1 ? `${name}, vez ${time}` : name })
      break
    }
  })
  return sections.map((section, index) => {
    let end = section.title === undefined ? sections[index + 1]?.row ?? rows.length : section.row + 1
    if (instrumental.test(section.name)) {
      const chords = rows.findIndex(({ parts }, row) => row >= section.row && row < end && parts.some(({ chord }) => chord))
      const blank = rows.findIndex((row, index) => index > chords && index < end && isBlank(row))
      if (chords >= 0 && blank >= 0) end = blank
    }
    while (end > section.row + 1 && isBlank(rows[end - 1])) end--
    return { ...section, end }
  })
}
