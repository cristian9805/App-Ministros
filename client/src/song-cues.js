// Reconoce lo que se escribe en la hoja y no se canta: partes como «[Coro 1]» y repeticiones como «//x2».
// La regla se aplica al dibujar la canción. El texto guardado no cambia.

import { instrumentWords, sectionNames } from '../../shared/section-names.js'

const sections = '(?:' + sectionNames.map(({ words }) => words).join('|') +
  '|intermedio|coda|[uú]ltima parte|parte(?= \\d))'
const count = '(?<![\\p{L}\\p{N}])(?:[x×] ?\\d{1,2}|\\d{1,2} ?[x×])(?![\\p{L}\\p{N}])'
// Un renglón que solo nombra una parte, como «CORO X2», «PRE - CORO:», «1 Solo guitarra» o «Coro tono arriba».
const sectionLine = new RegExp('^[/(]*\\s*(?:\\d+ )?' + sections + '(?: \\d+)?(?: (?:de )?' + instrumentWords + ')?(?: \\d+)?' +
  '(?: (?:(?:medio )?tono (?:arriba|abajo)|final))?\\s*[:.]?\\s*(?:\\(?' + count + '\\)?)?\\s*[/):.]*$', 'iu')
const sectionPrefix = new RegExp('^\\s*' + sections + '(?: \\d+)?\\s*:', 'iu')
const detailLine = /^\s*(?:tono|tonalidad|capo|cejilla|tempo|bpm|comp[aá]s)\s*:.*$/iu
// Una palabra entre corchetes siempre es una indicación. Los acordes entre corchetes ya llegan separados de la letra.
const bracketed = /\[[^[\]]*\p{L}{2}[^[\]]*\]:?/gu
// Una respuesta como «(Fuego)» se canta. «(x2)», «(2 veces)» y «(se repite)» no.
const repeatNote = new RegExp('_*\\([^()]*(?:' + count + '|\\d (?:veces|vueltas)|(?<!\\p{L})(?:bis\\b|repet|repite))[^()]*\\)', 'giu')
// Las barras dobles abren o cierran lo que se repite. Las de una dirección web no cuentan.
const repeatMark = new RegExp('/*\\s*' + count + '|(?<![:/])/{2,}|(?<!\\p{L})bis(?=[\\s.)/]*$)', 'giu')
const chordCue = /[^\s()][^()]*\p{L}{3}(?:[^()]*[^\s()])?|\([^()]*\p{L}{3}(?:[^()]*\)|[^()]*[^\s()])?/gu

function findCues(text, chords) {
  const cues = []
  const add = (start, end) => {
    if (end > start && !chords.some((chord) => start < chord.end && end > chord.start)) cues.push({ start, end })
  }
  const addMatches = (pattern, from = 0, to = text.length) => {
    for (const match of text.slice(from, to).matchAll(pattern)) {
      add(from + match.index + match[0].length - match[0].trimStart().length, from + match.index + match[0].length)
    }
  }
  for (const pattern of [bracketed, repeatNote, repeatMark]) addMatches(pattern)

  // Una hoja a dos columnas junta dos renglones distintos en la misma fila.
  for (const { index, 0: segment } of text.matchAll(/\S+(?:\s{1,6}\S+)*/gu)) {
    const end = index + segment.length
    const inside = chords.filter((chord) => chord.start >= index && chord.end <= end)
    if (inside.length) {
      // En una fila de acordes no hay letra: sus palabras son etiquetas, como «INTRO:» o «segunda vuelta».
      let from = index
      for (const chord of [...inside, { start: end }]) {
        addMatches(chordCue, from, chord.start)
        from = chord.end
      }
      continue
    }
    const plain = segment.replace(/\s*-\s*/gu, '-').replace(/\s+/gu, ' ')
    // Más a la derecha, una palabra suelta en minúscula puede ser el final de un verso con espacios amplios.
    if (detailLine.test(segment) || (sectionLine.test(plain) && (!text.slice(0, index).trim() || !/^\p{Ll}/u.test(plain)))) add(index, end)
    else add(index, index + (sectionPrefix.exec(segment)?.[0].length ?? 0))
  }
  return cues.sort((a, b) => a.start - b.start || b.end - a.end)
}

// Divide los fragmentos de una fila y marca con cue los que son indicaciones. El texto y las columnas quedan iguales.
export function markSongCues({ parts, heading }) {
  let text = ''
  const pieces = parts.map((part) => {
    const start = text.length
    text += part.text
    return { part, start, end: text.length }
  })
  if (!text.trim()) return parts
  const cues = heading ? [{ start: 0, end: text.length }] : findCues(text, pieces.filter(({ part }) => part.chord))
  if (!cues.length) return parts
  return pieces.flatMap(({ part, start, end }) => {
    if (part.chord) return [part]
    const result = []
    let offset = start
    for (const cue of cues) {
      const from = Math.max(offset, cue.start)
      const to = Math.min(end, cue.end)
      if (from >= to) continue
      if (from > offset) result.push({ text: text.slice(offset, from) })
      result.push({ text: text.slice(from, to), cue: true })
      offset = to
    }
    if (offset < end) result.push({ text: text.slice(offset, end) })
    return result
  })
}

// Separa la sangría y quita los espacios del final, para que el resaltado cubra el renglón de la primera a la última letra.
// Los fragmentos conservan su posición, aunque alguno quede vacío.
export function trimSongLine(parts) {
  const line = parts.map(({ text }) => text).join('')
  const start = line.length - line.trimStart().length
  const end = line.trimEnd().length
  let column = 0
  return {
    indent: line.slice(0, start),
    parts: parts.map((part) => {
      const from = column
      column += part.text.length
      return { ...part, text: part.text.slice(Math.max(0, start - from), Math.max(0, end - from)) }
    }),
  }
}
