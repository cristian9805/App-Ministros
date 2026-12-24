// Teclado con las notas del acorde. Muestra solo las teclas necesarias, más una a cada lado.

import { isBlackPianoKey, pianoChordNotes } from './piano-chords.js'

const whiteWidth = 30
const blackWidth = 18
const whiteHeight = 120
const blackHeight = 76

export default function PianoChord({ chord, symbol, titleId }) {
  const notes = pianoChordNotes(chord)
  const activePitches = new Set(notes.map(({ pitch }) => pitch))
  const before = notes[0].pitch - 1
  const after = notes.at(-1).pitch + 1
  const start = isBlackPianoKey(before) ? before - 1 : before
  const end = isBlackPianoKey(after) ? after + 1 : after
  const whiteKeys = []
  const blackKeys = []
  for (let pitch = start; pitch <= end; pitch++) {
    const edge = whiteKeys.length * whiteWidth
    if (isBlackPianoKey(pitch)) blackKeys.push({ pitch, x: edge - blackWidth / 2 })
    else whiteKeys.push({ pitch, x: edge })
  }

  return (
    <section className="panel chord-library-detail piano-chord-detail" aria-labelledby={titleId}>
      <h2 id={titleId}>{symbol}</h2>
      <p className="meta">{chord.name}</p>
      <svg className="piano-keyboard" viewBox={`0 0 ${whiteKeys.length * whiteWidth} ${whiteHeight}`}
        role="img" aria-label={`Teclas de ${symbol}: ${notes.map(({ name, bass }) => bass ? `${name} en el bajo` : name).join(', ')}`}>
        {whiteKeys.map(({ pitch, x }) => <rect key={pitch} className="piano-key-white" data-playing={activePitches.has(pitch)}
          x={x + .5} y=".5" width={whiteWidth - 1} height={whiteHeight - 1} rx="3" />)}
        {blackKeys.map(({ pitch, x }) => <rect key={pitch} className="piano-key-black" data-playing={activePitches.has(pitch)}
          x={x} y="0" width={blackWidth} height={blackHeight} rx="2.5" />)}
      </svg>
      <ul className="piano-chord-notes" aria-label="Notas de grave a agudo">
        {notes.map(({ pitch, name, bass }) => (
          <li className={`badge ${bass ? 'success' : 'neutral'}`} key={pitch}>{bass ? `Bajo ${name}` : name}</li>
        ))}
      </ul>
    </section>
  )
}
