// Servicios musicales que comparten el registro, los ajustes y la validación del servidor.

export const musicalPositions = [
  'Guitarrista', 'Bajista', 'Tecladista', 'Pianista', 'Baterista', 'Cantante',
  'Corista', 'Percusionista', 'Sonidista', 'Otro',
]

// Decide si la ventana de un acorde se abre con piano o con guitarra.
export function usesPianoForChords(position) {
  // También reconoce los nombres que los miembros escribieron antes del selector.
  return /\b(?:pianistas?|pianos?|tecladistas?|teclados?)\b/iu.test(position ?? '')
}
