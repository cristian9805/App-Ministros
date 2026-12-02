import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import IconButton, { Icon } from './IconButton.jsx'
import { isDialogBackdropClick } from './motion.js'
import { formatSongKey } from './song-key.js'
import { filterSongIds, songSearchTerms } from './song-search.js'
import './ProjectionSetlist.css'

export default function ProjectionSetlist({ songIds, repertoire, activeSongId, disabled, reconnecting, onSelect }) {
  const id = useId()
  const dialog = useRef(null)
  const pointerStart = useRef(null)
  const ignoreClick = useRef(false)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [error, setError] = useState(false)
  const songsById = useMemo(() => new Map(repertoire.map((song) => [song.id, song])), [repertoire])
  const availableIds = songIds.filter((songId) => songsById.has(songId))
  const visibleIds = open ? filterSongIds(availableIds, songsById, songSearchTerms(query)) : []

  useLayoutEffect(() => {
    const panel = dialog.current
    if (open && !panel.open) panel.showModal()
    if (!open && panel.open) panel.close()
  }, [open])

  function reveal() {
    setQuery('')
    setError(false)
    setOpen(true)
  }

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

  async function project(songId) {
    setError(false)
    if (await onSelect(songId)) setOpen(false)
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
          setOpen(false)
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
            <h2 id={`${id}-title`}>Canciones del servicio</h2>
            <IconButton icon="close" label="Cerrar lista de canciones" onClick={() => setOpen(false)} />
          </div>
          <div className="setlist-search">
            <input type="search" aria-label="Buscar canción, cantante o agrupación" placeholder="Buscar canción o agrupación"
              value={query} onChange={(event) => setQuery(event.target.value)} />
          </div>
          {reconnecting && <p className="meta" role="status">Sin conexión. Reconectando.</p>}
          {error && <p className="error" role="alert">No se pudo proyectar la canción. Inténtalo de nuevo.</p>}
          {visibleIds.length ? (
            <ol className="setlist-list projection-setlist-songs" aria-label="Lista del servicio">
              {visibleIds.map((songId) => {
                const { title, artist, tone, mode } = songsById.get(songId)
                const selected = songId === activeSongId
                return (
                  <li key={songId} aria-current={selected ? 'true' : undefined}>
                    <button type="button" className={`button projection-setlist-song${selected ? ' setlist-selected' : ' button-quiet'}`}
                      disabled={disabled || selected} aria-label={selected ? `${title}, en pantalla` : `Proyectar ${title}`}
                      onClick={() => project(songId)}>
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
          ) : <p className="setlist-empty" role="status">{availableIds.length ? 'No hay canciones que coincidan.' : 'La lista del servicio está vacía.'}</p>}
        </>}
      </dialog>
    </>
  )
}
