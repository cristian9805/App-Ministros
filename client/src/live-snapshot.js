export function mergeLiveSnapshot(previous, incoming) {
  const displayed = previous?.service?.song
  const received = incoming.service?.song
  const sameProjection = displayed && received && Number.isSafeInteger(received.revision) &&
    displayed.id === received.id && displayed.revision === received.revision &&
    displayed.tone === received.tone && displayed.capo === received.capo
  // React conserva las filas de la partitura cuando solo cambia la asistencia.
  const next = sameProjection
    ? { ...incoming, service: { ...incoming.service, song: displayed } }
    : incoming

  if (next.setlist && previous?.setlist?.revision > next.setlist.revision) {
    return { ...next, setlist: previous.setlist, repertoire: previous.repertoire }
  }
  return next
}
