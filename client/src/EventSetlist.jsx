import { useEffect, useRef, useState } from 'react'
import { getEventSetlist, saveEventSetlist, sendAction } from './api.js'
import IconButton from './IconButton.jsx'
import SongDetails from './SongDetails.jsx'

export default function EventSetlist({ event, canEdit, startDisabled, onClose, onStarted, onSessionChange }) {
  const dialog = useRef(null)
  const [saved, setSaved] = useState(null)
  const [songIds, setSongIds] = useState([])
  const [selected, setSelected] = useState('')
  const [details, setDetails] = useState(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const dirty = saved && (songIds.length !== saved.songIds.length || songIds.some((id, index) => id !== saved.songIds[index]))

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    getEventSetlist(event.id, controller.signal).then((result) => {
      if (controller.signal.aborted) return
      setSaved(result)
      setSongIds(result.songIds)
    }).catch((error) => {
      if (controller.signal.aborted) return
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    })
    return () => controller.abort()
  }, [event.id, onSessionChange])

  async function run(action) {
    setPending(true)
    setError('')
    try {
      await action()
    } catch (error) {
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    } finally {
      setPending(false)
    }
  }

  function move(index, offset) {
    const next = index + offset
    setSongIds((current) => {
      if (next < 0 || next >= current.length) return current
      const order = [...current]
      order[index] = current[next]
      order[next] = current[index]
      return order
    })
  }

  function add() {
    setSongIds((current) => current.includes(selected) ? current : [...current, selected])
    setSelected('')
  }

  function save() {
    return run(async () => {
      const result = await saveEventSetlist(event.id, { songIds, revision: saved.revision })
      setSaved(result)
      setSongIds(result.songIds)
    })
  }

  function start() {
    return run(async () => {
      await sendAction('start', { eventId: event.id, setlistRevision: saved.revision })
      onStarted()
    })
  }

  const songs = new Map(saved?.repertoire.map((song) => [song.id, song]))
  const available = saved?.repertoire.filter((song) => !songIds.includes(song.id))

  return (
    <dialog className="song-editor" ref={dialog} aria-labelledby="event-setlist-title" onCancel={(event) => {
      event.preventDefault()
      if (!pending) onClose()
    }}>
      <header className="panel-header">
        <h2 id="event-setlist-title">Canciones · {event.name}</h2>
        <button type="button" className="button button-quiet" onClick={onClose} disabled={pending}>Cerrar</button>
      </header>
      <div className="editor-form event-setlist">
        {error && <p className="error" role="alert">{error}</p>}
        {!saved && !error && <p role="status">Cargando canciones…</p>}
        {canEdit && saved && (
          <fieldset disabled={pending || songIds.length >= 50} className="event-song-picker">
            <label>Agregar canción
              <select value={selected} onChange={(event) => setSelected(event.target.value)}>
                <option value="">Selecciona una canción del repertorio</option>
                {available.map(({ id, title, artist }) => (
                  <option key={id} value={id}>{title}{artist && ' · ' + artist}</option>
                ))}
              </select>
            </label>
            <button type="button" className="button button-quiet" onClick={add} disabled={!selected}>Agregar</button>
          </fieldset>
        )}
        {saved && songIds.length === 0 && <p className="meta">Todavía no hay canciones para este evento.</p>}
        {songIds.length > 0 && (
          <ol className="panel-list">
            {songIds.map((id, index) => {
              const song = songs.get(id)
              if (!song) return null
              return (
                <li key={id} className="list-row event-song-row">
                  <span className="row-text"><strong>{index + 1}. {song.title}</strong>{song.artist && <small>{song.artist}</small>}</span>
                  <div className="editor-actions">
                    <IconButton icon="details" label={'Ver acordes de ' + song.title} disabled={pending || !saved.songIds.includes(id)}
                      onClick={() => setDetails(song)} />
                    {canEdit && (
                      <>
                        <IconButton icon="up" label={'Subir ' + song.title} disabled={pending || index === 0} onClick={() => move(index, -1)} />
                        <IconButton icon="down" label={'Bajar ' + song.title} disabled={pending || index === songIds.length - 1} onClick={() => move(index, 1)} />
                        <IconButton icon="trash" className="button-quiet button-trash" label={'Quitar ' + song.title}
                          disabled={pending} onClick={() => setSongIds((ids) => ids.filter((value) => value !== id))} />
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
        )}
        {canEdit && saved && (
          <div className="editor-actions">
            <button type="button" className="button button-quiet" onClick={save} disabled={pending || !dirty}>Guardar lista</button>
            <button type="button" className="button button-main" onClick={start}
              disabled={pending || dirty || !songIds.length || startDisabled}>Iniciar servicio</button>
          </div>
        )}
      </div>
      {details && <SongDetails eventId={event.id} id={details.id} title={details.title}
        onClose={() => setDetails(null)} onSessionChange={onSessionChange} />}
    </dialog>
  )
}
