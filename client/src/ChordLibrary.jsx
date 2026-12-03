import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { findGuitarChordRoot, guitarChordRoots, searchGuitarChords } from './guitar-chords.js'
import IconButton from './IconButton.jsx'
import { dialogExit, dismissWithMotion, isDialogBackdropClick } from './motion.js'
import PageHeading from './PageHeading.jsx'
import PianoChord from './PianoChord.jsx'
import './ChordLibrary.css'

const fretLines = [0, 1, 2, 3, 4]
const stringX = (index) => 32.5 + index * 27
const fretY = (index) => 12 + index * 37
const markerY = 222
const instrumentStorageKey = 'ministros.chords.instrument'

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
  const position = chord.positions[positionIndex]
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
      <ChordDiagram symbol={chord.symbol} position={position} />
      <div className="meta chord-library-legend">
        <p>{chord.name} · {position.some(({ fret }) => fret === 0) ? 'Posición abierta' : 'Afinación estándar'}</p>
        <p>× Apagada · ○ Al aire · ● Pisada · 1–4 Dedos</p>
      </div>
    </section>
  )
}

function ChordDialog({ chord, piano, instrumentSwitch, onClose }) {
  const dialog = useRef(null)

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function dismiss() {
    const element = dialog.current
    if (!element.open || element.hasAttribute('data-dismissing')) return
    const { opacity, transform } = getComputedStyle(element)
    dismissWithMotion(element, [{ opacity, transform }, dialogExit[1]], () => {
      element.close()
      onClose()
    })
  }

  return (
    <dialog ref={dialog} className="song-editor detail-dialog chord-detail-dialog" aria-labelledby="chord-library-selection"
      onCancel={(event) => {
        event.preventDefault()
        dismiss()
      }}
      onClick={(event) => {
        if (isDialogBackdropClick(event)) dismiss()
      }}>
      <div className="panel-header chord-dialog-header">
        {instrumentSwitch}
        <IconButton icon="close" label="Volver a las variantes" onClick={dismiss} />
      </div>
      {piano ? <PianoChord chord={chord} /> : <ChordPositions chord={chord} />}
    </dialog>
  )
}

export default function ChordLibrary() {
  const [query, setQuery] = useState('')
  const [piano, setPiano] = useState(() => {
    try { return localStorage.getItem(instrumentStorageKey) === 'piano' } catch { return false }
  })
  const [root, setRoot] = useState(null)
  const [selected, selectChord] = useState(null)
  const backButton = useRef(null)
  const trigger = useRef(null)
  const results = useMemo(() => searchGuitarChords(query, root), [query, root])
  const exactRoot = !root && findGuitarChordRoot(query)
  const matchingRoots = new Set(results.map((chord) => chord.root))
  const visibleRoots = guitarChordRoots.filter(({ symbol }) => exactRoot ? symbol === exactRoot : matchingRoots.has(symbol))
  const items = root ? results : visibleRoots

  useLayoutEffect(() => {
    window.scrollTo(0, 0)
    backButton.current?.focus({ preventScroll: true })
  }, [root])

  function openRoot(symbol) {
    if (exactRoot) setQuery('')
    setRoot(symbol)
  }

  function chooseInstrument(showPiano) {
    setPiano(showPiano)
    try {
      localStorage.setItem(instrumentStorageKey, showPiano ? 'piano' : 'guitar')
    } catch {
      // La biblioteca sigue disponible si el navegador bloquea el almacenamiento.
    }
  }

  function closeChord() {
    selectChord(null)
    trigger.current?.focus({ preventScroll: true })
  }

  const instrumentSwitch = (
    <div className="view-switch" role="group" aria-label="Instrumento" data-secondary={piano}>
      <button type="button" className="view-switch-option" aria-pressed={!piano} onClick={() => chooseInstrument(false)}>Guitarra</button>
      <button type="button" className="view-switch-option" aria-pressed={piano} onClick={() => chooseInstrument(true)}>Piano</button>
    </div>
  )

  return (
    <section className="chord-library" aria-labelledby="chord-library-title">
      <PageHeading id="chord-library-title" title={root ? `Acordes de ${root}` : 'Acordes'}>
        {root && <IconButton ref={backButton} icon="chevronLeft" label="Volver a las notas" onClick={() => {
          setQuery('')
          setRoot(null)
        }} />}
      </PageHeading>
      {instrumentSwitch}
      <div className="chord-library-search">
        <div className="setlist-search" role="search" aria-label="Biblioteca de acordes">
          <input type="search" aria-label={root ? 'Buscar una variante' : 'Buscar una nota o acorde'}
            placeholder={root ? `Buscar variante de ${root}` : 'Buscar nota o acorde'}
            value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        {items.length ? (
          <ul className={`chord-library-results ${root ? 'chord-library-variants' : 'chord-library-roots'}`}
            aria-label={root ? `Variantes de ${root}` : 'Notas raíz'}>
            {items.map((item) => {
              const description = item.name ?? item.flat
              return (
                <li key={item.symbol}>
                  <button className="button button-quiet" type="button" aria-haspopup={root ? 'dialog' : undefined} onClick={(event) => {
                    if (root) {
                      trigger.current = event.currentTarget
                      selectChord(item)
                    } else openRoot(item.symbol)
                  }}>
                    <strong>{item.symbol}</strong>{description && <small>{description}</small>}
                  </button>
                </li>
              )
            })}
          </ul>
        ) : <p className="meta" role="status">No se encontraron acordes para esa búsqueda.</p>}
      </div>
      {selected && <ChordDialog key={selected.symbol} chord={selected} piano={piano}
        instrumentSwitch={instrumentSwitch} onClose={closeChord} />}
    </section>
  )
}
