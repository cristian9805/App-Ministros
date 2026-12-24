// Combina el estado que llega del servidor con el que está en pantalla.

export function mergeLiveSnapshot(previous, incoming) {
  const displayed = previous?.service?.song
  const received = incoming.service?.song
  const sameProjection = displayed && received && Number.isSafeInteger(received.revision) &&
    displayed.id === received.id && displayed.revision === received.revision &&
    displayed.tone === received.tone && displayed.capo === received.capo && displayed.shapeTone === received.shapeTone
  // React conserva las filas si la canción y las formas de guitarra siguen siendo las mismas.
  const next = sameProjection
    ? { ...incoming, service: { ...incoming.service, song: displayed } }
    : incoming

  // Un guardado puede actualizar la lista antes de que llegue un evento anterior. Conserva la más reciente.
  if (next.setlist && previous?.setlist?.revision > next.setlist.revision) {
    return { ...next, setlist: previous.setlist, repertoire: previous.repertoire }
  }
  return next
}
