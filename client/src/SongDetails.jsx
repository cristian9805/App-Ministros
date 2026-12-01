import { useEffect, useRef, useState } from 'react'
import { getEventSong, getSongDetails } from './api.js'
import SongSheet from './SongSheet.jsx'

export default function SongDetails({ id, title, eventId, onClose, onSessionChange }) {
  const dialog = useRef(null)
  const [song, setSong] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const request = eventId ? getEventSong(eventId, id, controller.signal) : getSongDetails(id, controller.signal)
    request.then(setSong).catch((error) => {
      if (controller.signal.aborted) return
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    })
    return () => controller.abort()
  }, [eventId, id, onSessionChange])

  return (
    <dialog ref={dialog} className="song-editor" aria-labelledby="song-details-title" onCancel={(event) => {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }}>
      <div className="panel-header">
        <h2 id="song-details-title">Detalles de la canción</h2>
        <button type="button" className="button button-quiet" onClick={onClose}>Cerrar</button>
      </div>
      {song ? <div className="editor-form"><SongSheet song={song} className="projected-sheet" /></div>
        : <p className="editor-loading" role={error ? 'alert' : 'status'}>{error || 'Cargando ' + title + '…'}</p>}
    </dialog>
  )
}
