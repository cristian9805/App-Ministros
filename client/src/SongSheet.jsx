// Visor de una canción: letra y acordes alineados, zoom, popurrís y pantalla completa.

import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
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
const medleyColors = ['#d97706', '#266fe0', '#23865b', '#a949c1', '#d44765', '#008794', '#87663d']
// El teléfono usa mobileLayout, que muestra una sola columna.
const mobileScreen = window.matchMedia('(max-width: 767px), (hover: none) and (pointer: coarse)')

// El servidor ya valida el enlace. Aquí solo se elige el ícono de la plataforma.
function SongExternalLink({ href }) {
  if (!href) return null
  let platform
  try {
    const host = new URL(href).hostname.toLowerCase()
    if (host === 'open.spotify.com' || host === 'spotify.link') platform = 'Spotify'
    else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)) platform = 'YouTube'
  } catch {
    return null
  }
  if (!platform) return null

  return (
    <a className={`song-external-link song-external-link-${platform.toLowerCase()}`} href={href}
      target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
      aria-label={`Abrir canción en ${platform}`} title={`Abrir canción en ${platform}`}>
      {platform === 'Spotify' ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" />
          <path d="M5.5 9c4.5-1.3 9.3-.8 13 1.2M6.5 12c3.7-1 7.8-.5 10.8 1.1M7.5 15c2.9-.7 5.8-.3 8.2.9" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path className="youtube-mark" d="M23 7.2a3 3 0 0 0-2.1-2.1C19.1 4.6 12 4.6 12 4.6s-7.1 0-8.9.5A3 3 0 0 0 1 7.2 31 31 0 0 0 .5 12a31 31 0 0 0 .5 4.8 3 3 0 0 0 2.1 2.1c1.8.5 8.9.5 8.9.5s7.1 0 8.9-.5a3 3 0 0 0 2.1-2.1 31 31 0 0 0 .5-4.8 31 31 0 0 0-.5-4.8Z" />
          <path className="youtube-play" d="m9.8 15.4 5.8-3.4-5.8-3.4v6.8Z" />
        </svg>
      )}
    </a>
  )
}

function subscribeToScreen(callback) {
  mobileScreen.addEventListener('change', callback)
  return () => mobileScreen.removeEventListener('change', callback)
}

function isMobileScreen() {
  return mobileScreen.matches
}

// Encuentra qué elemento se desplaza: la página, un diálogo o la hoja en pantalla completa.
function medleyScrollContainer(sheet) {
  for (let element = sheet; element && element !== document.body; element = element.parentElement) {
    if (element.scrollHeight > element.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)) {
      return element
    }
    if (element === document.fullscreenElement || (element.tagName === 'DIALOG' && element.open)) return element
  }
  return document.scrollingElement
}

// Posición de la hoja en la pantalla. La animación de ampliar empieza desde ahí.
function sheetOrigin(element) {
  const { top, right, bottom, left } = element.getBoundingClientRect()
  const { clientWidth: width, clientHeight: height } = document.documentElement
  const inset = (distance, axis) => Math.max(0, Math.min(90, 100 * distance / axis)) + '%'
  return `inset(${inset(top, height)} ${inset(width - right, width)} ${inset(height - bottom, height)} ${inset(left, width)} round 14px)`
}

function legacyLayout(sections) {
  // Las canciones guardadas con acordes entre corchetes también usan el visor de filas alineadas.
  const rows = []
  for (const { name, lines, songPart } of sections) {
    if (rows.length) rows.push({ parts: [], columns: 0 })
    if (name) rows.push({ parts: [{ text: name }], columns: name.length, songPart })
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

// leaving marca la canción anterior, que se desvanece sobre la nueva sin recibir toques.
function AlignedChart({ song, mobile, zoom, onZoom, leaving = false, onLeft, onSongPart, sendSongPart }) {
  const { capo, sections } = song
  const alignedLayout = (mobile ? song.mobileLayout : null) ?? song.layout
  // layout es una lista de filas. Cada fila tiene fragmentos de texto o acordes y su ancho en columnas.
  const layout = useMemo(() => alignedLayout ?? legacyLayout(sections), [alignedLayout, sections])
  const viewport = useRef(null)
  const medleyScroll = useRef(null)
  const sectionId = useId()
  const [selectedChord, selectChord] = useState(null)
  const defaultPiano = useDefaultChordPiano()
  const currentZoom = useEffectEvent(() => zoom)
  // El gesto de zoom solo modifica la escala. La estructura de la partitura se mantiene.
  const columns = useMemo(() => layout.reduce((width, row) => row.songPart ? width : Math.max(width, row.columns), 1), [layout])
  const destinations = useMemo(() => {
    const sections = new Map()
    layout.forEach(({ songPart }, row) => {
      if (!songPart) return
      const index = sections.size
      const color = medleyColors[index] ?? `hsl(${Math.round(index * 137.508) % 360} 63% 43%)`
      sections.set(row, { ...songPart, id: `${sectionId}-${row}`, color })
    })
    return sections
  }, [layout, sectionId])
  const chart = useMemo(() => layout.map(({ parts }, index) => {
    const destination = destinations.get(index)
    if (destination) return (
      <div key={index} id={destination.id} role="heading" aria-level={3} className="medley-heading"
        style={{ '--medley-color': destination.color }}>{destination.title}</div>
    )
    return <div key={index}>
      {parts.length ? parts.map(({ text, chord }, partIndex) => chord && text !== 'N.C.' ? (
        <button type="button" className="aligned-chord" key={partIndex} aria-haspopup="dialog"
          aria-label={`Ver diagrama de ${text}`} onClick={() => selectChord({ symbol: text })}>{text}</button>
      ) : (
        <span className={chord ? 'aligned-chord' : undefined} key={partIndex}>{text}</span>
      )) : '\u00a0'}
    </div>
  }), [destinations, layout, selectChord])

  useEffect(() => () => medleyScroll.current?.(), [])

  // Sigue al coordinador cuando toca un punto en otro dispositivo. Los desplazamientos a mano no se comparten.
  const followSongPart = useEffectEvent(({ songId, part }) => {
    const destination = [...destinations.values()][part]
    if (songId === song.id && destination) scrollToMedleySong(destination.id)
  })

  useEffect(() => {
    if (!leaving) return onSongPart?.((jump) => followSongPart(jump))
  }, [leaving, onSongPart])

  // Desplaza la hoja hasta una canción del popurrí. Cualquier gesto de la persona detiene la animación.
  function scrollToMedleySong(id) {
    medleyScroll.current?.()
    const heading = document.getElementById(id)
    if (!heading) return

    const sheet = viewport.current
    const container = medleyScrollContainer(sheet)
    const containerTop = container === document.scrollingElement ? 0 : container.getBoundingClientRect().top + container.clientTop
    const start = container.scrollTop
    const margin = parseFloat(getComputedStyle(heading).scrollMarginBlockStart)
    const target = start + heading.getBoundingClientRect().top - containerTop - margin
    const end = Math.max(0, Math.min(target, container.scrollHeight - container.clientHeight))
    const left = sheet.scrollLeft
    const distance = Math.max(Math.abs(end - start), Math.abs(left))

    if (!distance || !motionAllowed()) {
      sheet.scrollLeft = 0
      container.scrollTop = end
      return
    }

    const duration = Math.max(650, Math.min(1600, distance * .85))
    const started = performance.now()
    const input = new AbortController()
    let frame

    function stop() {
      cancelAnimationFrame(frame)
      input.abort()
      medleyScroll.current = null
    }

    function animate(now) {
      const progress = Math.min(1, Math.max(0, (now - started) / duration))
      const eased = progress * progress * (3 - 2 * progress)
      sheet.scrollLeft = left * (1 - eased)
      container.scrollTop = start + (end - start) * eased
      if (progress < 1) frame = requestAnimationFrame(animate)
      else stop()
    }

    medleyScroll.current = stop
    for (const event of ['wheel', 'pointerdown', 'keydown']) {
      window.addEventListener(event, stop, { capture: true, passive: true, signal: input.signal })
    }
    frame = requestAnimationFrame(animate)
  }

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
    <div className="song-chart" data-leaving={leaving || undefined} inert={leaving}
      onAnimationEnd={(event) => {
        if (leaving && event.target === event.currentTarget) onLeft()
      }}>
      {destinations.size > 0 && (
        <nav className="medley-nav" aria-label="Saltar a una canción del popurrí">
          {[...destinations.values()].map(({ id, number, title, color }, part) => (
            <button key={id} type="button" className="medley-jump" aria-label={`Canción ${number}: ${title}`}
              title={`Canción ${number}: ${title}`} aria-controls={id} style={{ '--medley-color': color }}
              onClick={() => {
                scrollToMedleySong(id)
                sendSongPart?.(song.id, part)
              }} />
          ))}
        </nav>
      )}
      <div ref={viewport} className="aligned-sheet" tabIndex={zoom > defaultZoom ? 0 : undefined} role="region" aria-label="Letra y acordes">
        <div className="aligned-chart" style={{ '--chart-columns': columns, '--chart-zoom': zoom / defaultZoom }}>
          {chart}
        </div>
      </div>
      {selectedChord && !leaving && <ChordDialog chord={findGuitarChord(selectedChord.symbol)} symbol={selectedChord.symbol} capo={capo}
        piano={selectedChord.piano ?? defaultPiano} onInstrumentChange={(piano) => selectChord({ ...selectedChord, piano })}
        closeLabel="Volver a la canción" onClose={() => selectChord(null)} />}
    </div>
  )
}

// Cada arreglo conserva su partitura mientras no cambien la letra, el tono ni el capo.
function chartKey({ id, revision, tone, capo }) {
  return `${id}:${revision}:${tone}:${capo}`
}

// allowFullscreen identifica la proyección en vivo. toneControl reemplaza las etiquetas de tono y capo.
// onSongPart recibe los saltos del popurrí de otros dispositivos. sendSongPart comparte los de este y solo lo tiene el coordinador.
export default function SongSheet({ song, className = '', showFit = false, toneControl, allowFullscreen = false,
  reconnecting = false, fullscreenTools, countdownNotice, onSongPart, sendSongPart }) {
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
  // La canción nueva se muestra de inmediato. La anterior solo permanece mientras termina el fundido.
  const [charts, setCharts] = useState({ song, leaving: null })
  if (charts.song !== song) {
    const changed = charts.song.id !== song.id
    setCharts({ song, leaving: changed ? (allowFullscreen && motionAllowed() ? charts.song : null) : charts.leaving })
  }
  const { leaving } = charts

  useEffect(() => {
    if (!allowFullscreen) return

    function syncFullscreen() {
      setNativeFullscreen(document.fullscreenElement === sheet.current && Boolean(sheet.current))
    }

    document.addEventListener('fullscreenchange', syncFullscreen)
    return () => document.removeEventListener('fullscreenchange', syncFullscreen)
  }, [allowFullscreen])

  useEffect(() => {
    // El músico lee la canción proyectada sin tocar el teléfono, también fuera de la pantalla completa.
    if (allowFullscreen) return keepScreenAwake()
  }, [allowFullscreen])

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

  // Algunos navegadores, como el de iPhone, no permiten la pantalla completa. En ese caso la hoja se amplía dentro de un diálogo.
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
      data-changing-song={leaving ? '' : undefined}
      style={allowFullscreen ? { '--sheet-origin': expansionOrigin } : undefined} aria-label={song.title}>
      <div className="sheet-header">
        <div key={song.id} className="sheet-title">
          <div className="sheet-title-row">
            <h2>{song.title}</h2>
            <SongExternalLink href={song.externalUrl} />
          </div>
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
      {fullscreen && countdownNotice}
      <div className="song-charts">
        {[leaving, song].filter(Boolean).map((shown) => (
          <AlignedChart key={chartKey(shown)} song={shown} mobile={mobile} zoom={zoom} onZoom={setZoom}
            onSongPart={onSongPart} sendSongPart={sendSongPart} leaving={shown !== song} onLeft={() => setCharts((current) => ({ ...current, leaving: null }))} />
        ))}
      </div>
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
