// Pad de fondo de una canción: la nota del ambiente que suena detrás. Siempre es una nota mayor, porque el equipo no usa pads menores.

const spanishNotes = { do: 'C', re: 'D', mi: 'E', fa: 'F', sol: 'G', la: 'A', si: 'B' }
// Un renglón como «PAD en G», «Pad: Sol» o «[Pad Am]». Si es menor, se usa la misma nota en mayor.
const padLine = /^(\s*[[(]?\s*pads?(?: de fondo)?(?:\s+en\s+|\s*[:=-]\s*|\s+))((?:do|re|mi|fa|sol|la|si|[a-g])[#♯b♭]?)(\s*(?:m|menor|mayor|minor|major)?\s*[\])]?\s*[.:]?\s*)$/iu

// Nota escrita en la hoja, o una cadena vacía si no hay ninguna.
export function writtenPad(source) {
  for (const line of source.split(/\r\n?|\n/u)) {
    const match = padLine.exec(line)
    if (!match) continue
    const accidental = /[#♯]$/u.test(match[2]) ? '#' : match[2].length > 1 && /[b♭]$/u.test(match[2]) ? 'b' : ''
    const note = (accidental ? match[2].slice(0, -1) : match[2]).toLowerCase()
    return (spanishNotes[note] ?? note.toUpperCase()) + accidental
  }
  return ''
}

// Cambia la nota del renglón por la que suena, para que no contradiga la etiqueta al subir o bajar el tono.
export function replaceWrittenPad(line, pad) {
  return line.replace(padLine, (_, before, note, after) => before + pad + after.replace(/m(?:enor|ayor|inor|ajor)?/iu, ''))
}

// Manda la nota elegida, después la que está escrita en la hoja y, si no hay ninguna, la del tono.
export function songPad({ pad, source, tone }) {
  return pad || writtenPad(source) || tone
}
