import { useMemo, useState } from 'react'
import { searchGuitarChords } from './guitar-chords.js'
import PageHeading from './PageHeading.jsx'
import './ChordLibrary.css'

const strings = ['E', 'A', 'D', 'G', 'B', 'E']
const fretLines = [0, 1, 2, 3, 4, 5]
const stringX = (index) => 48 + index * 25
const fretY = (index) => 34 + index * 25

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
    <svg className="guitar-diagram" viewBox="0 0 220 192" role="img" aria-label={`${symbol}. ${description}.`}>
      {firstFret > 1 && <text className="guitar-diagram-note" x="23" y={fretY(.5)}>{firstFret}</text>}
      <g className="guitar-diagram-grid">
        {fretLines.map((index) => <line key={index} x1={stringX(0)} x2={stringX(5)} y1={fretY(index)} y2={fretY(index)}
          strokeWidth={firstFret === 1 && index === 0 ? 4 : 1} />)}
        {strings.map((_, index) => <line key={index} x1={stringX(index)} x2={stringX(index)} y1={fretY(0)} y2={fretY(5)} />)}
      </g>
      {[...frettingFingers].filter(([, { from, to }]) => from !== to).map(([finger, { fret, from, to }]) => (
        <line className="guitar-diagram-barre" key={finger} x1={stringX(from)} x2={stringX(to)}
          y1={fretY(fret - firstFret + .5)} y2={fretY(fret - firstFret + .5)} />
      ))}
      {position.map(({ fret, finger }, index) => {
        const x = stringX(index)
        const y = fretY(fret - firstFret + .5)
        return (
          <g key={index}>
            {fret === null && <text className="guitar-diagram-note" x={x} y="18">×</text>}
            {fret === 0 && <circle className="guitar-diagram-open" cx={x} cy="18" r="4.5" />}
            {fret > 0 && <>
              <circle className="guitar-diagram-dot" cx={x} cy={y} r="9.5" />
              <text className="guitar-diagram-finger" x={x} y={y}>{finger}</text>
            </>}
            <text className="guitar-diagram-note" x={x} y="178">{strings[index]}</text>
          </g>
        )
      })}
    </svg>
  )
}

function ChordPositions({ chord }) {
  const [positionIndex, setPositionIndex] = useState(0)
  return (
    <section className="panel chord-library-detail" aria-labelledby="chord-library-selection">
      <div className="chord-library-detail-heading">
        <h2 id="chord-library-selection">{chord.symbol}</h2>
        <p className="meta">{chord.name} · Afinación estándar</p>
      </div>
      {chord.positions.length > 1 && (
        <div className="chord-library-positions" role="group" aria-label="Posiciones del acorde">
          {chord.positions.map((_, index) => (
            <button className="button button-quiet" key={index} type="button" aria-pressed={positionIndex === index}
              onClick={() => setPositionIndex(index)}>Posición {index + 1}</button>
          ))}
        </div>
      )}
      <ChordDiagram symbol={chord.symbol} position={chord.positions[positionIndex]} />
      <p className="meta chord-library-legend">× Apagada · ○ Al aire · 1–4 Dedos</p>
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
