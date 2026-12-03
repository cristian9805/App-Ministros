import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import ChordDialog from './ChordDialog.jsx'
import { findGuitarChord } from './guitar-chords.js'
import IconButton from './IconButton.jsx'
import { dismissWithMotion, motionAllowed } from './motion.js'
import { keepScreenAwake } from './screen-wake-lock.js'
import { useDefaultChordPiano } from './useDefaultChordPiano.js'

const defaultZoom = 100
const minimumZoom = 60
const maximumZoom = 200
const fullSheetClip = 'inset(0% 0% 0% 0% round 0px)'
const mobileScreen = window.matchMedia('(max-width: 767px), (hover: none) and (pointer: coarse)')

function subscribeToScreen(callback) {
  mobileScreen.addEventListener('change', callback)
  return () => mobileScreen.removeEventListener('change', callback)
}

function isMobileScreen() {
  return mobileScreen.matches
}

function sheetOrigin(element) {
  const { top, right, bottom, left } = element.getBoundingClientRect()
  const { clientWidth: width, clientHeight: height } = document.documentElement
  const inset = (distance, axis) => Math.max(0, Math.min(90, 100 * distance / axis)) + '%'
  return `inset(${inset(top, height)} ${inset(width - right, width)} ${inset(height - bottom, height)} ${inset(left, width)} round 14px)`
}

function legacyLayout(sections) {
  // Las canciones guardadas con acordes entre corchetes también usan el visor de filas alineadas.
  const rows = []
  for (const { name, lines } of sections) {
    if (rows.length) rows.push({ parts: [], columns: 0 })
    if (name) rows.push({ parts: [{ text: name }], columns: name.length })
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
  const [selectedChord, selectChord] = useState(null)
  const defaultPiano = useDefaultChordPiano()
  const currentZoom = useEffectEvent(() => zoom)
  // El gesto de zoom solo modifica la escala. La estructura de la partitura se mantiene.
  const columns = useMemo(() => layout.reduce((width, row) => Math.max(width, row.columns), 1), [layout])
  const chart = useMemo(() => layout.map(({ parts }, index) => (
    <div key={index}>
      {parts.length ? parts.map(({ text, chord }, partIndex) => chord && text !== 'N.C.' ? (
        <button type="button" className="aligned-chord" key={partIndex} aria-haspopup="dialog"
          aria-label={`Ver diagrama de ${text}`} onClick={() => selectChord({ symbol: text })}>{text}</button>
      ) : (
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
    <>
      <div ref={viewport} className="aligned-sheet" tabIndex={zoom > defaultZoom ? 0 : undefined} role="region" aria-label="Letra y acordes">
        <div className="aligned-chart" style={{ '--chart-columns': columns, '--chart-zoom': zoom / defaultZoom }}>
          {chart}
        </div>
      </div>
      {selectedChord && <ChordDialog chord={findGuitarChord(selectedChord.symbol)} symbol={selectedChord.symbol}
        piano={selectedChord.piano ?? defaultPiano} onInstrumentChange={(piano) => selectChord({ ...selectedChord, piano })}
        closeLabel="Volver a la canción" onClose={() => selectChord(null)} />}
    </>
  )
}

export default function SongSheet({ song, className = '', showFit = false, toneControl, allowFullscreen = false,
  reconnecting = false, fullscreenTools }) {
  const [zoom, setZoom] = useState(defaultZoom)
  const [nativeFullscreen, setNativeFullscreen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const fullscreen = nativeFullscreen || expanded
  const [expansionOrigin, setExpansionOrigin] = useState(fullSheetClip)
  const sheet = useRef(null)
  const dialog = useRef(null)
  const fullscreenButton = useRef(null)
  const restoreFocus = useRef(false)
  const mobile = useSyncExternalStore(subscribeToScreen, isMobileScreen)
  const alignedLayout = (mobile ? song.mobileLayout : null) ?? song.layout
  const layout = useMemo(() => alignedLayout ?? legacyLayout(song.sections), [alignedLayout, song.sections])

  useEffect(() => {
    if (!allowFullscreen) return

    function syncFullscreen() {
      setNativeFullscreen(document.fullscreenElement === sheet.current && Boolean(sheet.current))
    }

    document.addEventListener('fullscreenchange', syncFullscreen)
    return () => document.removeEventListener('fullscreenchange', syncFullscreen)
  }, [allowFullscreen])

  useEffect(() => {
    if (fullscreen) return keepScreenAwake()
  }, [fullscreen])

  useLayoutEffect(() => {
    if (expanded && !dialog.current.open) {
      dialog.current.showModal()
      fullscreenButton.current?.focus({ preventScroll: true })
    }
    if (!expanded && restoreFocus.current) {
      restoreFocus.current = false
      fullscreenButton.current?.focus({ preventScroll: true })
    }
  }, [expanded])

  async function toggleFullscreen() {
    const element = sheet.current
    if (expanded || document.fullscreenElement === element) {
      dismissWithMotion(element, [
        { clipPath: fullSheetClip },
        { clipPath: expansionOrigin },
      ], () => {
        if (expanded) dialog.current?.close()
        else if (document.fullscreenElement === element) document.exitFullscreen().catch(() => {})
      })
      return
    }
    if (motionAllowed()) setExpansionOrigin(sheetOrigin(element))
    if (document.fullscreenEnabled && element.requestFullscreen) {
      try {
        await element.requestFullscreen()
        return
      } catch {
        // Si el navegador rechaza la pantalla completa, usamos toda su área visible.
      }
    }
    if (element.isConnected) setExpanded(true)
  }

  function closeExpanded() {
    restoreFocus.current = true
    setExpanded(false)
  }

  const chart = (
    <article ref={sheet} className={`panel song-sheet ${className}${allowFullscreen ? ' expandable-sheet' : ''}${expanded ? ' song-sheet-expanded' : ''}`}
      style={allowFullscreen ? { '--sheet-origin': expansionOrigin } : undefined} aria-label={song.title}>
      <div className="sheet-header">
        <div>
          <h2>{song.title}</h2>
          {song.artist && <span className="meta">{song.artist}</span>}
        </div>
        <div className="sheet-tools">
          {toneControl ?? <span className="badge neutral" title="Tonalidad">{song.toneLabel}</span>}
          {!toneControl && song.capo > 0 && <span className="badge neutral">Capo {song.capo}</span>}
          {song.capo > 0 && song.shapeToneLabel && (
            <span className="badge neutral">Forma de {song.shapeToneLabel}</span>
          )}
          {showFit && <button type="button" className="button button-quiet" aria-label="Ajustar al ancho"
            onClick={() => setZoom(defaultZoom)}>Ajustar</button>}
        </div>
        {allowFullscreen && (
          <IconButton ref={fullscreenButton} className="button-quiet sheet-fullscreen-button"
            icon={fullscreen ? 'collapse' : 'expand'}
            label={fullscreen ? 'Salir de pantalla completa' : 'Ver canción a pantalla completa'}
            onClick={toggleFullscreen} />
        )}
        {fullscreen && <p className="sheet-reconnecting" role="status">{reconnecting ? 'Sin conexión. Reconectando…' : ''}</p>}
      </div>
      <AlignedChart key={`${song.id}:${song.revision}:${song.tone}:${song.capo}`} layout={layout} zoom={zoom} onZoom={setZoom} />
      {fullscreen && fullscreenTools}
    </article>
  )

  return expanded ? (
    <dialog ref={dialog} className="song-fullscreen-dialog" aria-label={song.title} onClose={closeExpanded}
      onCancel={(event) => {
        event.preventDefault()
        toggleFullscreen()
      }}>
      {chart}
    </dialog>
  ) : chart
}
