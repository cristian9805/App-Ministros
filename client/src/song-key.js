// Las canciones anteriores pueden traer bemoles. El selector usa un solo nombre por semitono.
const sharpEquivalents = new Map([['Db', 'C#'], ['Eb', 'D#'], ['Gb', 'F#'], ['Ab', 'G#'], ['Bb', 'A#']])

export function toSharpTone(tone) {
  return sharpEquivalents.get(tone) ?? tone
}

export function formatSongKey(tone, mode) {
  const label = toSharpTone(tone)
  return mode === 'minor' ? label + 'm' : label
}
