import { useMemo, useState } from 'react'
import { searchGuitarChords } from './guitar-chords.js'
import IconButton from './IconButton.jsx'
import PageHeading from './PageHeading.jsx'
import './ChordLibrary.css'

const fretLines = [0, 1, 2, 3, 4]
const stringX = (index) => 32.5 + index * 27
const fretY = (index) => 12 + index * 37
const markerY = 222

function ChordDiagram({ symbol, position }) {
  const fretted = position.filter(({ fret }) => fret > 0).map(({ fret }) => fret)
  const firstFret = Math.max(...fretted) > 5 ? Math.min(...fretted) : 1
  const frettingFingers = new Map()
  position.forEach(({ fret, finger }, index) => {
    if (!finger) return
    const span = frettingFingers.get(finger)
    if (span) span.to = index
    else frettingFingers.set(finger, { fret, from: index, to: index })
  })
  const description = position.map(({ fret, finger }, index) => {
    const string = `${6 - index}.ª cuerda`
    if (fret === null) return `${string} apagada`
    return fret === 0 ? `${string} al aire` : `${string} en traste ${fret}, dedo ${finger}`
  }).join('. ')

  return (
    <svg className="guitar-diagram" viewBox="0 0 200 234" role="img" aria-label={`${symbol}. ${description}.`}>
      {firstFret > 1 && <text className="guitar-diagram-note" x="13" y={fretY(.5)}>{firstFret}</text>}
      <g className="guitar-diagram-grid">
        {fretLines.map((index) => <line key={index} x1={stringX(0)} x2={stringX(5)} y1={fretY(index)} y2={fretY(index)}
          strokeWidth={firstFret === 1 && index === 0 ? 7 : 2} />)}
        {position.map((_, index) => <line key={index} x1={stringX(index)} x2={stringX(index)} y1={fretY(0)} y2={fretY(5)} />)}
      </g>
      {[...frettingFingers].map(([finger, { fret, from, to }]) => {
        const x = stringX(from)
        const end = stringX(to)
        const y = fretY(fret - firstFret + .5)
        return (
          <g key={finger}>
            {from === to ? <circle className="guitar-diagram-dot" cx={x} cy={y} r="13" /> :
              <line className="guitar-diagram-barre" x1={x} x2={end} y1={y} y2={y} />}
            <text className="guitar-diagram-finger" x={(x + end) / 2} y={y}>{finger}</text>
          </g>
        )
      })}
      {position.map(({ fret, finger }, index) => {
        const x = stringX(index)
        return fret === null ? <text className="guitar-diagram-note" key={index} x={x} y={markerY}>×</text> :
          <circle className={finger ? 'guitar-diagram-dot' : 'guitar-diagram-open'} key={index} cx={x} cy={markerY} r="5.4" />
      })}
    </svg>
  )
}

function ChordPositions({ chord }) {
  const [positionIndex, setPositionIndex] = useState(0)
  return (
    <section className="panel chord-library-detail" aria-labelledby="chord-library-selection">
      <h2 id="chord-library-selection">{chord.symbol}</h2>
      <div className="chord-library-positions" role="group" aria-label="Posiciones del acorde">
        {chord.positions.length > 1 && <IconButton icon="chevronLeft" label="Posición anterior" className="chord-library-previous"
          disabled={positionIndex === 0} onClick={() => setPositionIndex((index) => index - 1)} />}
        <span role="status" className="chord-library-position-count">{positionIndex + 1} de {chord.positions.length}</span>
        {chord.positions.length > 1 && <IconButton icon="chevronLeft" label="Posición siguiente" className="chord-library-next"
          disabled={positionIndex === chord.positions.length - 1} onClick={() => setPositionIndex((index) => index + 1)} />}
      </div>
      <ChordDiagram symbol={chord.symbol} position={chord.positions[positionIndex]} />
      <div className="meta chord-library-legend">
        <p>{chord.name} · Afinación estándar</p>
        <p>× Apagada · ○ Al aire · ● Pisada · 1–4 Dedos</p>
      </div>
    </section>
  )
}

export default function ChordLibrary() {
  const [query, setQuery] = useState('')
  const [selectedSymbol, selectSymbol] = useState(null)
  const results = useMemo(() => searchGuitarChords(query), [query])
  const selected = results.find(({ symbol }) => symbol === selectedSymbol) ?? results[0]

  return (
    <section className="chord-library" aria-labelledby="chord-library-title">
      <PageHeading id="chord-library-title" title="Acordes" />
      <div className="chord-library-layout">
        <div className="chord-library-search">
          <div className="setlist-search" role="search" aria-label="Biblioteca de acordes">
            <input type="search" aria-label="Buscar acorde" placeholder="Busca por nombre, por ejemplo Bm7"
              value={query} onChange={(event) => {
                setQuery(event.target.value)
                selectSymbol(null)
              }} />
          </div>
          {results.length ? (
            <ul className="chord-library-results" aria-label={query.trim() ? 'Resultados de búsqueda' : 'Acordes comunes'}>
              {results.map(({ symbol }) => (
                <li key={symbol}>
                  <button type="button" className="button button-quiet" aria-pressed={selected.symbol === symbol}
                    onClick={() => selectSymbol(symbol)}>{symbol}</button>
                </li>
              ))}
            </ul>
          ) : <p className="meta" role="status">No se encontraron acordes con ese nombre.</p>}
        </div>
        {selected && <ChordPositions key={selected.symbol} chord={selected} />}
      </div>
    </section>
  )
}
