// Biblioteca de acordes: primero se elige la nota raíz y después la variante.

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import ChordDialog, { ChordInstrumentSwitch } from './ChordDialog.jsx'
import { findGuitarChordRoot, guitarChordRoots, searchGuitarChords } from './guitar-chords.js'
import IconButton from './IconButton.jsx'
import PageHeading from './PageHeading.jsx'
import { useDefaultChordPiano } from './useDefaultChordPiano.js'

export default function ChordLibrary() {
  const [query, setQuery] = useState('')
  const defaultPiano = useDefaultChordPiano()
  const [instrumentChoice, chooseInstrument] = useState(null)
  const piano = instrumentChoice ?? defaultPiano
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

  function closeChord() {
    selectChord(null)
    trigger.current?.focus({ preventScroll: true })
  }

  return (
    <section className="chord-library" aria-labelledby="chord-library-title">
      <PageHeading id="chord-library-title" title={root ? `Acordes de ${root}` : 'Acordes'}>
        {root && <IconButton ref={backButton} icon="chevronLeft" label="Volver a las notas" onClick={() => {
          setQuery('')
          setRoot(null)
        }} />}
      </PageHeading>
      <ChordInstrumentSwitch piano={piano} onChange={chooseInstrument} />
      <div className="chord-library-search">
        <div className="setlist-search" role="search" aria-label="Biblioteca de acordes">
          <input type="search" autoCorrect="off" spellCheck={false} aria-label={root ? 'Buscar una variante' : 'Buscar una nota o acorde'}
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
        onInstrumentChange={chooseInstrument} closeLabel="Volver a las variantes" onClose={closeChord} />}
    </section>
  )
}
