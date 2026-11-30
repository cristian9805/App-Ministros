import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'

const defaultZoom = 100
const minimumZoom = 60
const maximumZoom = 200
const mobileScreen = window.matchMedia('(max-width: 767px), (hover: none) and (pointer: coarse)')

function subscribeToScreen(callback) {
  mobileScreen.addEventListener('change', callback)
  return () => mobileScreen.removeEventListener('change', callback)
}

function isMobileScreen() {
  return mobileScreen.matches
}

function legacyLayout(sections) {
  // Las canciones guardadas con acordes entre corchetes también usan el visor de filas alineadas.
  const rows = []
  for (const { name, lines } of sections) {
    if (rows.length) rows.push({ parts: [], columns: 0 })
    if (name) rows.push({ parts: [{ text: name }], columns: name.length, heading: true })
    for (const line of lines) {
      const parts = []
      let lyrics = ''
      let columns = 0
      for (const { chord, lyric } of line) {
        if (chord) {
          const padding = Math.max(parts.length ? 1 : 0, lyrics.length - columns)
          if (padding) parts.push({ text: ' '.repeat(padding) })
          parts.push({ text: chord, chord: true })
          columns += padding + chord.length
        }
        lyrics += lyric
      }
      if (parts.length) rows.push({ parts, columns })
      if (lyrics) rows.push({ parts: [{ text: lyrics }], columns: lyrics.length })
    }
  }
  return rows
}

function AlignedChart({ layout, zoom, onZoom }) {
  const viewport = useRef(null)
  const currentZoom = useEffectEvent(() => zoom)
  // El gesto de zoom solo modifica la escala. La estructura de la partitura se mantiene.
  const columns = useMemo(() => layout.reduce((width, row) => Math.max(width, row.columns), 1), [layout])
  const chart = useMemo(() => layout.map(({ parts, heading }, index) => (
    <div key={index} className={heading ? 'aligned-heading' : undefined}>
      {parts.length ? parts.map(({ text, chord }, partIndex) => (
        <span className={chord ? 'aligned-chord' : undefined} key={partIndex}>{text}</span>
      )) : '\u00a0'}
    </div>
  )), [layout])

  useEffect(() => {
    const sheet = viewport.current
    let pinch = null

    function handleTouch(event) {
      const touches = Array.from(event.touches).filter((touch) => sheet.contains(touch.target))
      if (touches.length !== 2) {
        pinch = null
        return
      }

      if (event.cancelable) event.preventDefault()
      const [first, second] = touches
      const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)
      if (!distance) return

      // Calcula el zoom desde la escala al inicio del gesto y evita acumular cada movimiento.
      if (!pinch) pinch = { distance, zoom: currentZoom() }
      const nextZoom = Math.round(pinch.zoom * distance / pinch.distance)
      onZoom(Math.max(minimumZoom, Math.min(maximumZoom, nextZoom)))
    }

    function endPinch() {
      pinch = null
    }

    sheet.addEventListener('touchstart', handleTouch, { passive: false })
    sheet.addEventListener('touchmove', handleTouch, { passive: false })
    sheet.addEventListener('touchend', endPinch)
    sheet.addEventListener('touchcancel', endPinch)
    return () => {
      sheet.removeEventListener('touchstart', handleTouch)
      sheet.removeEventListener('touchmove', handleTouch)
      sheet.removeEventListener('touchend', endPinch)
      sheet.removeEventListener('touchcancel', endPinch)
    }
  }, [onZoom])

  return (
    <div ref={viewport} className="aligned-sheet" tabIndex={zoom > defaultZoom ? 0 : undefined} role="region" aria-label="Letra y acordes">
      <div className="aligned-chart" style={{ '--chart-columns': columns, '--chart-zoom': zoom / defaultZoom }}>
        {chart}
      </div>
    </div>
  )
}

export default function SongSheet({ song, className = '', showFit = false, toneControl }) {
  const [zoom, setZoom] = useState(defaultZoom)
  const mobile = useSyncExternalStore(subscribeToScreen, isMobileScreen)
  const alignedLayout = (mobile ? song.mobileLayout : null) ?? song.layout
  const layout = useMemo(() => alignedLayout ?? legacyLayout(song.sections), [alignedLayout, song.sections])
  return (
    <article className={`panel song-sheet ${className}`} aria-label={song.title}>
      <div className="sheet-header">
        <div>
          <h2>{song.title}</h2>
          {song.artist && <span className="meta">{song.artist}</span>}
        </div>
        <div className="sheet-tools">
          {toneControl ?? <span className="badge neutral">Tono {song.toneLabel}</span>}
          {!toneControl && song.capo > 0 && <span className="badge neutral">Capo {song.capo}</span>}
          {song.capo > 0 && song.shapeToneLabel && (
            <span className="badge neutral">Acordes {song.shapeToneLabel}</span>
          )}
          {showFit && <button type="button" className="button button-quiet" aria-label="Ajustar al ancho"
            onClick={() => setZoom(defaultZoom)}>Ajustar</button>}
        </div>
      </div>
      <AlignedChart key={song.id} layout={layout} zoom={zoom} onZoom={setZoom} />
    </article>
  )
}
