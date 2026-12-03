export const musicalPositions = [
  'Guitarrista', 'Bajista', 'Tecladista', 'Pianista', 'Baterista', 'Cantante',
  'Corista', 'Percusionista', 'Sonidista', 'Otro',
]

export function usesPianoForChords(position) {
  // También reconoce los nombres que los miembros escribieron antes del selector.
  return /\b(?:pianistas?|pianos?|tecladistas?|teclados?)\b/iu.test(position ?? '')
}
