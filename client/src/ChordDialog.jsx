// Ventana de un acorde con sus digitaciones de guitarra o sus teclas de piano.

import { useId, useLayoutEffect, useRef, useState } from 'react'
import IconButton from './IconButton.jsx'
import { lastGuitarFret } from './guitar-voicings.js'
import { dismissDialog, isDialogBackdropClick } from './motion.js'
import PianoChord from './PianoChord.jsx'
import './ChordLibrary.css'

const fretLines = [0, 1, 2, 3, 4]
// Medidas del dibujo: columna de cada cuerda y altura de cada traste.
const stringX = (index) => 32.5 + index * 27
const fretY = (index) => 12 + index * 37
const markerY = 222

// Dibuja cinco trastes. El número de la izquierda indica el primero cuando no empieza en la cejuela.
function ChordDiagram({ symbol, position, capo }) {
  const fretted = position.filter(({ fret }) => fret > 0).map(({ fret }) => fret)
  const firstFret = Math.max(...fretted) > 5 ? Math.min(...fretted) : 1
  const openString = capo ? 'al aire con capo' : 'al aire'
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
    return fret === 0 ? `${string} ${openString}` : `${string} en traste ${fret + capo}, dedo ${finger}`
  }).join('. ')

  return (
    <svg className="guitar-diagram" viewBox={capo ? '0 -28 200 262' : '0 0 200 234'} role="img"
      aria-label={`${symbol}. ${capo ? `Capo en traste ${capo}. ` : ''}${description}.`}>
      {firstFret > 1 && <text className="guitar-diagram-note" x="13" y={fretY(.5)}>{firstFret + capo}</text>}
      <g className="guitar-diagram-grid">
        {fretLines.map((index) => <line key={index} x1={stringX(0)} x2={stringX(5)} y1={fretY(index)} y2={fretY(index)}
          strokeWidth={!capo && firstFret === 1 && index === 0 ? 7 : 2} />)}
        {position.map((_, index) => <line key={index} x1={stringX(index)} x2={stringX(index)}
          y1={capo && firstFret === 1 ? -22 : fretY(0)} y2={fretY(5)} />)}
      </g>
      {capo > 0 && <g aria-hidden="true">
        <text className="guitar-diagram-note" x="13" y="-10">{capo}</text>
        <rect className="guitar-diagram-capo" x={stringX(0) - 7} y="-21"
          width={stringX(5) - stringX(0) + 14} height="22" rx="4" />
        <text className="guitar-diagram-capo-label" x="100" y="-10">CAPO</text>
      </g>}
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

// El capo sube toda la digitación. Se descartan las que quedarían fuera del mástil.
function ChordPositions({ chord, symbol, titleId, capo }) {
  const [positionIndex, setPositionIndex] = useState(0)
  const positions = capo ? chord.positions.filter((position) =>
    position.every(({ fret }) => fret === null || fret + capo <= lastGuitarFret)) : chord.positions
  const position = positions[positionIndex]
  return (
    <section className="panel chord-library-detail" aria-labelledby={titleId}>
      <h2 id={titleId}>{symbol}</h2>
      {position ? <>
        <div className="chord-library-positions" role="group" aria-label="Posiciones del acorde">
          {positions.length > 1 && <IconButton icon="chevronLeft" label="Posición anterior" className="chord-library-previous"
            disabled={positionIndex === 0} onClick={() => setPositionIndex((index) => index - 1)} />}
          <span role="status" className="chord-library-position-count">{positionIndex + 1} de {positions.length}</span>
          {positions.length > 1 && <IconButton icon="chevronLeft" label="Posición siguiente" className="chord-library-next"
            disabled={positionIndex === positions.length - 1} onClick={() => setPositionIndex((index) => index + 1)} />}
        </div>
        <ChordDiagram symbol={symbol} position={position} capo={capo} />
        <div className="meta chord-library-legend">
          <p>{chord.name} · {position.some(({ fret }) => fret === 0) ? 'Posición abierta' : 'Afinación estándar'}</p>
          <p>× Apagada · ○ {capo ? 'Al aire con capo' : 'Al aire'} · ● Pisada · 1–4 Dedos</p>
        </div>
      </> : <p className="meta" role="status">No hay una digitación disponible con capo en el traste {capo}.</p>}
    </section>
  )
}

export function ChordInstrumentSwitch({ piano, onChange }) {
  return (
    <div className="view-switch" role="group" aria-label="Instrumento" data-secondary={piano}>
      <button type="button" className="view-switch-option" aria-pressed={!piano} onClick={() => onChange(false)}>Guitarra</button>
      <button type="button" className="view-switch-option" aria-pressed={piano} onClick={() => onChange(true)}>Piano</button>
    </div>
  )
}

export default function ChordDialog({ chord, symbol = chord?.symbol, capo = 0, piano, onInstrumentChange, closeLabel, onClose }) {
  const dialog = useRef(null)
  const titleId = useId()

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function dismiss() {
    dismissDialog(dialog.current, onClose)
  }

  return (
    <dialog ref={dialog} className="song-editor detail-dialog chord-detail-dialog" aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        dismiss()
      }}
      onClick={(event) => {
        if (isDialogBackdropClick(event)) dismiss()
      }}>
      <div className="panel-header chord-dialog-header">
        {chord && <ChordInstrumentSwitch piano={piano} onChange={onInstrumentChange} />}
        <IconButton icon="close" label={closeLabel} onClick={dismiss} />
      </div>
      {chord ? (piano ? <PianoChord chord={chord} symbol={symbol} titleId={titleId} /> :
        <ChordPositions key={capo} chord={chord} symbol={symbol} titleId={titleId} capo={capo} />) : (
        <section className="panel chord-library-detail">
          <h2 id={titleId}>{symbol}</h2>
          <p className="meta" role="status">Todavía no hay un diagrama para este acorde.</p>
        </section>
      )}
    </dialog>
  )
}
