// Panel lateral para cambiar de canción sin salir de la pantalla completa.

import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import IconButton, { Icon } from './IconButton.jsx'
import { isDialogBackdropClick } from './motion.js'
import { formatSongKey } from './song-key.js'
import { availableSongKeys, filterSongIds, songSearchTerms } from './song-search.js'
import './ProjectionSetlist.css'

export default function ProjectionSetlist({ songIds, todayIds, repertoire, activeSongId, disabled, reconnecting, onSelect, countdownSeconds }) {
  const id = useId()
  const dialog = useRef(null)
  const pointerStart = useRef(null)
  const ignoreClick = useRef(false)
  const songPress = useRef(null)
  const suppressSongClick = useRef(false)
  const actionTrigger = useRef(null)
  const timedButton = useRef(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [showKeys, setShowKeys] = useState(false)
  const [keyFilter, setKeyFilter] = useState('')
  // null muestra el repertorio de hoy si tiene canciones. Después se respeta lo que elija el coordinador.
  const [todayChoice, setTodayChoice] = useState(null)
  const [error, setError] = useState(false)
  const [actionSongId, setActionSongId] = useState(null)
  const songsById = useMemo(() => new Map(repertoire.map((song) => [song.id, song])), [repertoire])
  const availableIds = songIds.filter((songId) => songsById.has(songId))
  const showToday = todayChoice ?? todayIds.length > 0
  const listIds = showToday ? todayIds.filter((songId) => songsById.has(songId)) : availableIds
  const songKeys = open ? availableSongKeys(listIds, songsById, keyFilter) : []
  const visibleIds = open ? filterSongIds(listIds, songsById, songSearchTerms(query), keyFilter) : []

  useLayoutEffect(() => {
    const panel = dialog.current
    if (open && !panel.open) panel.showModal()
    if (!open && panel.open) panel.close()
  }, [open])

  useLayoutEffect(() => () => clearTimeout(songPress.current?.timer), [])

  useLayoutEffect(() => {
    if (actionSongId) timedButton.current?.focus()
    else if (open) actionTrigger.current?.focus()
  }, [actionSongId, open])

  function reveal() {
    setQuery('')
    setKeyFilter('')
    setShowKeys(false)
    setError(false)
    setActionSongId(null)
    actionTrigger.current = null
    setOpen(true)
  }

  // La pestaña del borde se puede tocar o arrastrar hacia el centro.
  function startSwipe(event) {
    if (!event.isPrimary || event.button !== 0) return
    pointerStart.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    ignoreClick.current = false
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function finishSwipe(event) {
    const start = pointerStart.current
    if (start?.id !== event.pointerId) return
    pointerStart.current = null
    const distance = start.x - event.clientX
    const vertical = Math.abs(start.y - event.clientY)
    ignoreClick.current = Math.abs(distance) > 10 || vertical > 10
    if (distance >= 32 && distance > vertical) reveal()
  }

  function cancelSwipe(event) {
    if (pointerStart.current?.id === event.pointerId) pointerStart.current = null
  }

  function cancelSongPress() {
    clearTimeout(songPress.current?.timer)
    songPress.current = null
  }

  function showSongActions(songId, trigger) {
    cancelSongPress()
    suppressSongClick.current = true
    actionTrigger.current = trigger
    setError(false)
    setActionSongId(songId)
  }

  // Mantener pulsada una canción muestra la opción de proyectarla con cuenta regresiva.
  function startSongPress(event, songId) {
    if (!event.isPrimary || event.button !== 0) return
    cancelSongPress()
    suppressSongClick.current = false
    const trigger = event.currentTarget
    songPress.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
      timer: setTimeout(() => showSongActions(songId, trigger), 500) }
  }

  function trackSongPress(event) {
    const press = songPress.current
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) {
      suppressSongClick.current = true
      cancelSongPress()
    }
  }

  async function project(songId, timed = false) {
    setError(false)
    if (await onSelect(songId, timed)) setOpen(false)
    else setError(true)
  }

  return (
    <>
      <IconButton icon="chevronLeft" label="Abrir lista de canciones" className="projection-setlist-handle"
        aria-haspopup="dialog" aria-controls={id} aria-expanded={open}
        onPointerDown={startSwipe} onPointerUp={finishSwipe} onPointerCancel={cancelSwipe} onLostPointerCapture={cancelSwipe}
        onClick={(event) => {
          if (!ignoreClick.current || event.detail === 0) reveal()
        }} />
      <dialog id={id} ref={dialog} className="projection-setlist" aria-labelledby={`${id}-title`} closedby="closerequest"
        onCancel={(event) => {
          event.preventDefault()
          event.stopPropagation()
          if (actionSongId) setActionSongId(null)
          else setOpen(false)
        }}
        onClose={(event) => {
          event.stopPropagation()
          if (!event.currentTarget.open) setOpen(false)
        }}
        onClick={(event) => {
          if (isDialogBackdropClick(event)) setOpen(false)
        }}>
        {open && <>
          <div className="panel-header">
            <h2 id={`${id}-title`}>{showToday ? 'Repertorio de hoy' : 'Todas las canciones'}</h2>
            <IconButton icon="close" label="Cerrar lista de canciones" onClick={() => setOpen(false)} />
          </div>
          <div className="setlist-search setlist-search-row">
            <input type="search" aria-label="Buscar canción, cantante o agrupación" placeholder="Canción o artista"
              value={query} onChange={(event) => setQuery(event.target.value)} />
            <IconButton icon="today" label="Ver solo el repertorio de hoy" className={showToday ? 'button-main' : 'button-quiet'}
              aria-pressed={showToday} onClick={() => {
                setTodayChoice(!showToday)
                setActionSongId(null)
              }} />
            <IconButton icon="filter" label={keyFilter ? `Filtrar por tonalidad, activa: ${keyFilter}` : 'Filtrar por tonalidad'}
              className={keyFilter ? 'button-main' : 'button-quiet'} aria-expanded={showKeys} aria-controls={`${id}-keys`}
              onClick={() => setShowKeys(!showKeys)} />
          </div>
          <div id={`${id}-keys`} className="projection-keys" role="group" aria-label="Tonalidad" hidden={!showKeys || !songKeys.length}>
            {songKeys.map((key) => (
              <button type="button" key={key} className={`button ${key === keyFilter ? 'button-main' : 'button-gold'}`}
                aria-pressed={key === keyFilter} onClick={() => setKeyFilter(key === keyFilter ? '' : key)}>{key}</button>
            ))}
          </div>
          {reconnecting && <p className="meta" role="status">Sin conexión. Reconectando.</p>}
          {error && <p className="error" role="alert">No se pudo proyectar la canción. Inténtalo de nuevo.</p>}
          {!actionSongId && visibleIds.length > 0 && <p className="meta">Mantén pulsada una canción para enviarla en {countdownSeconds} s.</p>}
          {actionSongId && (
            <div className="projection-song-actions">
              <strong>{songsById.get(actionSongId)?.title}</strong>
              <button type="button" ref={timedButton} className="button button-gold"
                disabled={disabled || actionSongId === activeSongId || !availableIds.includes(actionSongId)}
                onClick={() => project(actionSongId, true)}>Enviar en {countdownSeconds} s</button>
              <button type="button" className="button button-quiet" onClick={() => setActionSongId(null)}>Volver a la lista</button>
            </div>
          )}
          {visibleIds.length ? (
            <ol className="setlist-list projection-setlist-songs" aria-label={showToday ? 'Repertorio de hoy' : 'Lista del servicio'} hidden={Boolean(actionSongId)}>
              {visibleIds.map((songId) => {
                const { title, artist, tone, mode } = songsById.get(songId)
                const selected = songId === activeSongId
                return (
                  <li key={songId} aria-current={selected ? 'true' : undefined}>
                    <button type="button" className={`button projection-setlist-song${selected ? ' setlist-selected' : ' button-quiet'}`}
                      disabled={disabled || selected} aria-label={selected ? `${title}, en pantalla` : `Proyectar ${title}`}
                      onPointerDown={(event) => startSongPress(event, songId)} onPointerMove={trackSongPress}
                      onPointerUp={cancelSongPress} onPointerCancel={cancelSongPress} onPointerLeave={cancelSongPress}
                      onContextMenu={(event) => {
                        event.preventDefault()
                        if (songPress.current || event.button === 2) showSongActions(songId, event.currentTarget)
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
                        event.preventDefault()
                        showSongActions(songId, event.currentTarget)
                      }}
                      onClick={(event) => {
                        if (event.detail === 0 || !suppressSongClick.current) project(songId)
                      }}>
                      <span className="row-text">
                        <strong>{title}</strong>
                        <span className="setlist-song-meta">
                          <span className="badge setlist-tone" title="Tonalidad">{formatSongKey(tone, mode)}</span>
                          {artist && <small>{artist}</small>}
                          {selected && <span className="badge success">En pantalla</span>}
                        </span>
                      </span>
                      {!selected && <Icon name="project" />}
                    </button>
                  </li>
                )
              })}
            </ol>
          ) : !actionSongId && <p className="setlist-empty" role="status">{listIds.length ? 'No hay canciones que coincidan.'
            : showToday ? 'Agrega canciones desde Canciones: deslízalas hacia la izquierda.' : 'La lista del servicio está vacía.'}</p>}
        </>}
      </dialog>
    </>
  )
}
