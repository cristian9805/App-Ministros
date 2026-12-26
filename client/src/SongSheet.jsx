// Visor de una canción: letra y acordes alineados, zoom, popurrís y pantalla completa.

import { useContext, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import ChordDialog from './ChordDialog.jsx'
import { findGuitarChord } from './guitar-chords.js'
import IconButton, { Icon } from './IconButton.jsx'
import { dismissWithMotion, motionAllowed } from './motion.js'
import { keepScreenAwake } from './screen-wake-lock.js'
import { markSongCues, trimSongLine } from './song-cues.js'
import { blinkLines, currentTheme, SongHighlightContext } from './song-highlight.js'
import { deviceId } from './song-parts.js'
import { findSongSections } from './song-sections.js'
import { useDefaultChordPiano } from './useDefaultChordPiano.js'
import VideoWindow from './VideoWindow.jsx'
import { readYoutubeVideo, youtubeHosts } from './youtube-video.js'

const defaultZoom = 100
const minimumZoom = 60
const maximumZoom = 200
const fullSheetClip = 'inset(0% 0% 0% 0% round 0px)'
const medleyColors = ['#d97706', '#266fe0', '#23865b', '#a949c1', '#d44765', '#008794', '#87663d']
// El teléfono usa mobileLayout, que muestra una sola columna.
const mobileScreen = window.matchMedia('(max-width: 767px), (hover: none) and (pointer: coarse)')

// El servidor ya valida el enlace. Aquí solo se elige el ícono de la plataforma.
// onShowVideo existe si el video se puede ver sobre la canción. Sin él, el enlace abre otra pestaña.
function SongExternalLink({ href, onShowVideo }) {
  if (!href) return null
  let platform
  try {
    const host = new URL(href).hostname.toLowerCase()
    if (host === 'open.spotify.com' || host === 'spotify.link') platform = 'Spotify'
    else if (youtubeHosts.includes(host)) platform = 'YouTube'
  } catch {
    return null
  }
  if (!platform) return null

  const label = onShowVideo ? 'Ver video de la canción aquí' : `Abrir canción en ${platform}`
  function showVideo(event) {
    // Con una tecla modificadora, el navegador abre el enlace como siempre.
    if (!onShowVideo || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    onShowVideo()
  }

  return (
    <a className={`song-external-link song-external-link-${platform.toLowerCase()}`} href={href}
      target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
      aria-label={label} title={label} onClick={showVideo}>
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

// Posición en la página sin contar el desplazamiento ni las animaciones de entrada, que mueven los elementos al abrir la app.
function layoutTop(element) {
  let top = 0
  for (let current = element; current; current = current.offsetParent) top += current.offsetTop
  return top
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
    if (name) rows.push({ parts: [{ text: name }], columns: name.length, heading: true, songPart })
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

// Separa las filas de cada bloque de las que quedan entre ellos.
function groupRows(rows, sections) {
  const groups = []
  let next = 0
  for (const section of sections) {
    if (section.row > next) groups.push({ row: next, rows: rows.slice(next, section.row) })
    groups.push({ section, row: section.row, rows: rows.slice(section.row, section.end) })
    next = section.end
  }
  if (next < rows.length) groups.push({ row: next, rows: rows.slice(next) })
  return groups
}

// Botones de partes. En un popurrí, los números eligen la canción y quedan marcados mientras se ven sus partes.
function SongPartsNav({ sections, destinations, selected, selectedSong, here, onSelect }) {
  const nav = useRef(null)
  const songs = sections.filter(({ title }) => title !== undefined)
  const parts = sections.filter(({ title, song }) => title === undefined && song === selectedSong)
  const colorOf = (row) => ({ '--medley-color': destinations.get(row)?.color })

  // Acerca el botón marcado sin mover la hoja, que scrollIntoView también desplazaría.
  useEffect(() => {
    for (const button of nav.current.querySelectorAll('[aria-pressed="true"]')) {
      const list = button.parentElement
      list.scrollTo({ left: button.offsetLeft - (list.clientWidth - button.offsetWidth) / 2, behavior: motionAllowed() ? 'smooth' : 'auto' })
    }
  }, [selected, selectedSong])

  return (
    <nav ref={nav} className="medley-nav song-parts-nav" aria-label="Partes de la canción" style={colorOf(songs[selectedSong]?.row)}>
      {songs.length > 0 && <div className="song-parts-list song-parts-songs" role="group" aria-label="Canciones del popurrí">
        {songs.map(({ row, song, title }) => (
          <button key={row} type="button" className="song-parts-song" style={colorOf(row)} aria-pressed={song === selectedSong}
            aria-label={`Canción ${destinations.get(row).number}: ${title}`} title={title}
            onClick={() => onSelect(row)}><span>{destinations.get(row).number}</span></button>
        ))}
      </div>}
      {parts.length > 0 && <div className="song-parts-list" role="group" aria-label="Partes">
        {parts.map((part) => (
          <button key={part.row} type="button" className="song-parts-button" aria-label={part.name} aria-pressed={part === selected}
            data-here={part === here || undefined} onClick={() => onSelect(part.row)}><span>{part.label}</span></button>
        ))}
      </div>}
    </nav>
  )
}

// leaving marca la canción anterior, que se desvanece sobre la nueva sin recibir toques.
function AlignedChart({ song, mobile, zoom, onZoom, leaving = false, onLeft, onSongPart, sendSongPart,
  songParts = false, songPart, followedPartRef, fullscreen }) {
  const { capo, sections } = song
  // Las partes se identifican por su fila. Con una sola columna, la fila es la misma en todos los dispositivos.
  const alignedLayout = (mobile || songParts ? song.mobileLayout : null) ?? song.layout
  // layout es una lista de filas. Cada fila tiene fragmentos de texto o acordes y su ancho en columnas.
  const layout = useMemo(() => alignedLayout ?? legacyLayout(sections), [alignedLayout, sections])
  const viewport = useRef(null)
  const medleyScroll = useRef(null)
  const stopBlinking = useRef(null)
  const highlight = useContext(SongHighlightContext)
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
  // La parte señalada parpadea para todos. Los botones son solo del coordinador, que es quien recibe sendSongPart.
  const canPoint = songParts && Boolean(sendSongPart)
  const songSections = useMemo(() => songParts ? findSongSections(layout) : [], [layout, songParts])
  const chart = useMemo(() => layout.map((row, index) => {
    const destination = destinations.get(index)
    const section = songSections.find(({ row }) => row === index)
    if (destination) return (
      <div key={index} id={destination.id} role="heading" aria-level={3} className="medley-heading"
        style={{ '--medley-color': destination.color }}>
        {section && canPoint ? <button type="button" className="song-part-mark" data-part-row={index}>
          <span className="song-line">{destination.title}</span>
        </button> : <span className="song-line">{destination.title}</span>}
      </div>
    )
    const { indent, parts } = trimSongLine(markSongCues(row))
    return <div key={index}>
      {parts.some(({ text }) => text) ? <>{indent}<span className="song-line">{parts.map(({ text, chord, cue }, partIndex) => !text ? null : chord && text !== 'N.C.' ? (
        <button type="button" className="aligned-chord" key={partIndex} aria-haspopup="dialog"
          aria-label={`Ver diagrama de ${text}`} onClick={() => selectChord({ symbol: text })}>{text}</button>
      ) : canPoint && section?.mark === partIndex ? (
        <button type="button" className="song-cue song-part-mark" key={partIndex} data-part-row={index}
          aria-label={`Ir a ${section.name}`}>{text}</button>
      ) : chord || cue ? (
        <span className={chord ? 'aligned-chord' : 'song-cue'} key={partIndex}>{text}</span>
      ) : text)}</span></> : '\u00a0'}
    </div>
  }), [canPoint, destinations, layout, selectChord, songSections])

  // here es la parte que ve todo el equipo. picked es la que se acaba de tocar y vale hasta que llega el aviso.
  const [picked, pick] = useState(null)
  const partId = songPart?.id
  const here = songSections.find(({ row }) => row === songPart?.row)
  const chosen = picked && picked.after === partId ? songSections.find(({ row }) => row === picked.row) : undefined
  const selected = chosen ?? here
  const selectedSong = selected?.song ?? 0

  function goToPart(row) {
    pick({ row, after: partId })
    scrollToSection(`${sectionId}-${row}`, blink)
    sendSongPart(song.id, { row })
  }

  // El parpadeo empieza cuando la hoja llega, para que se vea completo.
  function blink(section) {
    stopBlinking.current?.()
    stopBlinking.current = blinkLines(section, highlight[currentTheme()])
  }

  // La hoja a pantalla completa empieza arriba, así que al abrirla vuelve a la parte señalada.
  const followTeam = useEffectEvent(() => {
    if (!here) return
    const repeated = followedPartRef.current === partId
    followedPartRef.current = partId
    // Quien tocó la parte ya se desplazó al tocarla.
    const own = !repeated && songPart.origin === deviceId && picked?.row === here.row
    if (own || (repeated && !fullscreen)) return
    scrollToSection(`${sectionId}-${here.row}`, repeated ? undefined : blink)
  })

  useEffect(() => {
    if (!leaving && partId) followTeam()
  }, [leaving, partId, fullscreen])

  useEffect(() => () => medleyScroll.current?.(), [])

  // Sigue al coordinador cuando toca un punto en otro dispositivo. Los desplazamientos a mano no se comparten.
  const followSongPart = useEffectEvent(({ songId, part }) => {
    const destination = [...destinations.values()][part]
    if (songId === song.id && destination) scrollToSection(destination.id)
  })

  useEffect(() => {
    if (!leaving) return onSongPart?.((jump) => followSongPart(jump))
  }, [leaving, onSongPart])

  // Desplaza la hoja hasta una parte o una canción del popurrí. Cualquier gesto de la persona detiene la animación.
  // onArrive recibe el elemento al llegar o cuando la persona detiene el desplazamiento.
  function scrollToSection(id, onArrive) {
    medleyScroll.current?.()
    const heading = document.getElementById(id)
    if (!heading) return

    const sheet = viewport.current
    const container = medleyScrollContainer(sheet)
    const containerTop = container === document.scrollingElement ? 0 : layoutTop(container) + container.clientTop
    const start = container.scrollTop
    const margin = parseFloat(getComputedStyle(heading).scrollMarginBlockStart)
    const target = layoutTop(heading) - containerTop - margin
    const end = Math.max(0, Math.min(target, container.scrollHeight - container.clientHeight))
    const left = sheet.scrollLeft
    const distance = Math.max(Math.abs(end - start), Math.abs(left))

    if (!distance || !motionAllowed()) {
      sheet.scrollLeft = 0
      container.scrollTop = end
      onArrive?.(heading)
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

    function arrive() {
      stop()
      onArrive?.(heading)
    }

    function animate(now) {
      const progress = Math.min(1, Math.max(0, (now - started) / duration))
      const eased = progress * progress * (3 - 2 * progress)
      sheet.scrollLeft = left * (1 - eased)
      container.scrollTop = start + (end - start) * eased
      if (progress < 1) frame = requestAnimationFrame(animate)
      else arrive()
    }

    medleyScroll.current = stop
    for (const event of ['wheel', 'pointerdown', 'keydown']) {
      window.addEventListener(event, arrive, { capture: true, passive: true, signal: input.signal })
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
      {canPoint && songSections.length > 0 && (
        <SongPartsNav sections={songSections} destinations={destinations} selected={selected} selectedSong={selectedSong}
          here={here} onSelect={goToPart} />
      )}
      {!canPoint && destinations.size > 0 && (
        <nav className="medley-nav" aria-label="Saltar a una canción del popurrí">
          {[...destinations.values()].map(({ id, number, title, color }, part) => (
            <button key={id} type="button" className="medley-jump" aria-label={`Canción ${number}: ${title}`}
              title={`Canción ${number}: ${title}`} aria-controls={id} style={{ '--medley-color': color }}
              onClick={() => {
                scrollToSection(id)
                sendSongPart?.(song.id, { part })
              }} />
          ))}
        </nav>
      )}
      <div ref={viewport} className="aligned-sheet" tabIndex={zoom > defaultZoom ? 0 : undefined} role="region" aria-label="Letra y acordes">
        <div className="aligned-chart" style={{ '--chart-columns': columns, '--chart-zoom': zoom / defaultZoom }}
          onClick={canPoint ? (event) => {
            const mark = event.target.closest('[data-part-row]')
            if (mark) goToPart(Number(mark.dataset.partRow))
          } : undefined}>
          {songSections.length ? groupRows(chart, songSections).map(({ section, rows, row }) => section ? (
            <div key={row} id={section.title === undefined ? `${sectionId}-${row}` : undefined}
              className={section.title === undefined ? 'song-part' : undefined}>{rows}</div>
          ) : rows) : chart}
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
// padLabel reemplaza el pad de la canción: la partitura personal muestra el que suena en la proyección.
// songParts activa las partes, con botones solo para el coordinador, y songPart es la parte que señaló el coordinador.
export default function SongSheet({ song, className = '', showFit = false, toneControl, allowFullscreen = false,
  reconnecting = false, fullscreenTools, countdownNotice, onSongPart, sendSongPart, songParts, songPart,
  padLabel = song.padLabel }) {
  const [zoom, setZoom] = useState(defaultZoom)
  const [nativeFullscreen, setNativeFullscreen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const fullscreen = nativeFullscreen || expanded
  const [expansionOrigin, setExpansionOrigin] = useState(fullSheetClip)
  const sheet = useRef(null)
  const dialog = useRef(null)
  const fullscreenButton = useRef(null)
  const restoreFocus = useRef(false)
  const followedPart = useRef(null)
  const mobile = useSyncExternalStore(subscribeToScreen, isMobileScreen)
  // La canción nueva se muestra de inmediato. La anterior solo permanece mientras termina el fundido.
  const [charts, setCharts] = useState({ song, leaving: null })
  const [videoOpen, setVideoOpen] = useState(false)
  const playback = useRef(null)
  if (charts.song !== song) {
    const changed = charts.song.id !== song.id
    if (changed) setVideoOpen(false)
    setCharts({ song, leaving: changed ? (allowFullscreen && motionAllowed() ? charts.song : null) : charts.leaving })
  }
  const { leaving } = charts
  const video = allowFullscreen ? readYoutubeVideo(song.externalUrl) : null

  function toggleVideo() {
    playback.current = { time: video.start, playing: true }
    setVideoOpen(!videoOpen)
  }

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
            <SongExternalLink href={song.externalUrl} onShowVideo={video ? toggleVideo : undefined} />
          </div>
          {song.artist && <span className="meta">{song.artist}</span>}
        </div>
        <div className="sheet-tools">
          {toneControl ?? <span className="badge neutral" title="Tonalidad">{song.toneLabel}</span>}
          {!toneControl && song.capo > 0 && <span className="badge neutral">Capo {song.capo}</span>}
          {padLabel && <span className="badge neutral pad-badge" title="Pad de fondo"><Icon name="pad" />Pad {padLabel}</span>}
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
            onSongPart={onSongPart} sendSongPart={sendSongPart} songParts={songParts} songPart={shown === song ? songPart : undefined}
            followedPartRef={followedPart} fullscreen={fullscreen} leaving={shown !== song} onLeft={() => setCharts((current) => ({ ...current, leaving: null }))} />
        ))}
      </div>
      {fullscreen && fullscreenTools}
      {video && videoOpen && <VideoWindow key={video.id} videoId={video.id} href={song.externalUrl} title={song.title}
        playback={playback} onClose={() => setVideoOpen(false)} />}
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
