// Calcula más digitaciones de un acorde a partir de una conocida, a lo largo de todo el mástil.
// Solo acepta posiciones con las mismas notas y el mismo bajo que se puedan tocar con cuatro dedos.

// Afinación estándar en notas MIDI, de la sexta cuerda a la primera.
const tuning = [40, 45, 50, 55, 59, 64]
export const lastGuitarFret = 22
const fretSpan = 3
const targetPositions = 14

// Cada nota de la octava ocupa un bit. Así se comparan conjuntos de notas sin importar la octava.
const noteBit = (pitch) => 1 << (pitch % 12)
const signature = (position) => position.map(({ fret }) => fret ?? 'x').join(',')
const isOpen = (position) => position.some(({ fret }) => fret === 0)
const firstFret = (position) => Math.min(...position.filter(({ fret }) => fret > 0).map(({ fret }) => fret))

// Asigna los dedos y la cejilla. Devuelve null si la posición no se puede tocar.
function fretFingers(frets) {
  const stops = frets.flatMap((fret, string) => fret > 0 ? [{ fret, string }] : [])
    .sort((first, second) => first.fret - second.fret || first.string - second.string)
  const fingers = Array(tuning.length).fill(0)
  let barre = []
  if (stops.length > 4) {
    const lowest = stops[0].fret
    // Una cejilla de índice puede pasar por encima de notas que se pisan en trastes superiores.
    const sameFret = stops.filter(({ fret }) => fret === lowest).map(({ string }) => string)
    const span = frets.slice(sameFret[0], sameFret.at(-1) + 1)
    if (stops.length - sameFret.length + 1 > 4 || span.some((fret) => fret === null || fret < lowest)) return null
    barre = sameFret
    for (const string of barre) fingers[string] = 1
  }
  let next = barre.length ? 2 : 1
  const individual = stops.filter(({ string }) => !fingers[string])
  for (const [index, { fret, string }] of individual.entries()) {
    const preferred = 1 + fret - stops[0].fret
    const lastAvailable = 4 - (individual.length - index - 1)
    fingers[string] = Math.max(next, Math.min(preferred, lastAvailable))
    next = fingers[string] + 1
  }
  return frets.map((fret, string) => ({ fret, finger: fingers[string] }))
}

// Prueba las combinaciones de cada grupo de cuatro trastes y las agrupa por zona del mástil.
function findPositions(reference, seen, optionalNotes) {
  const referencePitches = reference.flatMap(({ fret }, string) => fret === null ? [] : [tuning[string] + fret])
  const wanted = referencePitches.reduce((mask, pitch) => mask | noteBit(pitch), 0)
  const required = optionalNotes.reduce((mask, pitch) => mask & ~noteBit(pitch), wanted)
  const bass = noteBit(Math.min(...referencePitches))
  const open = []
  const regions = Array.from({ length: Math.ceil(lastGuitarFret / 4) }, () => [])
  const frets = Array(tuning.length).fill(null)

  for (let start = 1; start <= lastGuitarFret; start++) {
    const end = Math.min(start + fretSpan, lastGuitarFret)
    const options = tuning.map((pitch) => {
      const choices = []
      if (start <= 5 && (wanted & noteBit(pitch))) choices.push(0)
      for (let fret = start; fret <= end; fret++) {
        if (wanted & noteBit(pitch + fret)) choices.push(fret)
      }
      return choices
    })

    function visit(string, mask, lowest, count, highest) {
      if (string === tuning.length) {
        if ((mask & required) !== required || noteBit(lowest) !== bass || !frets.includes(start)) return
        const continuity = frets.slice(frets.findIndex((fret) => fret !== null), frets.findLastIndex((fret) => fret !== null) + 1)
        const gaps = continuity.length - count
        if (gaps > 1) return
        const position = fretFingers(frets)
        if (!position || seen.has(signature(position))) return
        const fingers = new Set(position.map(({ finger }) => finger).filter(Boolean)).size
        const omission = mask === wanted ? 0 : 2
        // Un valor menor es mejor: pocos dedos, sin cuerdas saltadas, trastes juntos y más cuerdas sonando.
        const score = fingers * 3 + gaps * 7 + (highest - start) * 2 + (6 - count) + omission + start * .1
        const group = isOpen(position) ? open : regions[Math.floor((start - 1) / 4)]
        group.push({ position, score })
        return
      }
      frets[string] = null
      visit(string + 1, mask, lowest, count, highest)
      for (const fret of options[string]) {
        frets[string] = fret
        const pitch = tuning[string] + fret
        visit(string + 1, mask | noteBit(pitch), Math.min(lowest, pitch), count + 1, Math.max(highest, fret))
      }
    }
    visit(0, 0, Infinity, 0, 0)
  }

  for (const group of [open, ...regions]) group.sort((first, second) => first.score - second.score)
  return { open, regions }
}

// Completa la lista hasta 14 digitaciones. Las que tienen cuerdas al aire van primero.
export function expandGuitarPositions(initial, optionalNotes) {
  const seen = new Set(initial.map(signature))
  const { open, regions } = findPositions(initial.at(-1), seen, optionalNotes)
  const openPositions = [...initial.filter(isOpen), ...open.slice(0, 3).map(({ position }) => position)]
  const closedPositions = initial.filter((position) => !isOpen(position))
  // Alterna zonas del mástil para que la lista no repita solamente digitaciones de los primeros trastes.
  for (let index = 0; openPositions.length + closedPositions.length < targetPositions; index++) {
    const variants = regions.flatMap((region) => region[index] ? [region[index].position] : [])
    if (!variants.length) break
    closedPositions.push(...variants.slice(0, targetPositions - openPositions.length - closedPositions.length))
  }
  return [...openPositions, ...closedPositions.sort((first, second) => firstFret(first) - firstFret(second))]
}
