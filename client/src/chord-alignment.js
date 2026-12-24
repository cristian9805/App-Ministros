// Mueve un acorde a otra columna de su fila sin desplazar los demás. Devuelve null si se superpone con otro.
export function moveChord(line, notes, from, to) {
  const current = notes.find(({ start }) => start === from)
  if (!current || !Number.isInteger(to) || to < 0) return null
  const moved = notes.map((note) => note === current ? { ...note, start: to } : note)
    .sort((a, b) => a.start - b.start)
  if (moved.some(({ start }, index) => index > 0 && moved[index - 1].start + moved[index - 1].length >= start)) {
    return null
  }
  const spelling = line.slice(from, from + current.length)
  const cleared = line.slice(0, from) + ' '.repeat(current.length) + line.slice(from + current.length)
  const updated = (cleared.padEnd(to).slice(0, to) + spelling + cleared.slice(to + current.length)).trimEnd()
  return { line: updated, notes: moved }
}
