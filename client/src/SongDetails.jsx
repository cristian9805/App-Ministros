import { useEffect, useRef, useState } from 'react'
import { getSongDetails } from './api.js'
import { dialogExit, dismissWithMotion, isDialogBackdropClick } from './motion.js'
import SongSheet from './SongSheet.jsx'

export default function SongDetails({ id, title, onClose, onSessionChange }) {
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
    getSongDetails(id, controller.signal).then((details) => {
      if (!controller.signal.aborted) setSong(details)
    }).catch((error) => {
      if (controller.signal.aborted) return
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    })
    return () => controller.abort()
  }, [id, onSessionChange])

  function dismiss() {
    const element = dialog.current
    if (!element?.open || element.hasAttribute('data-dismissing')) return
    const { opacity, transform } = getComputedStyle(element)
    dismissWithMotion(element, [{ opacity, transform }, dialogExit[1]], () => {
      // Cierra el diálogo antes de soltar el último fotograma de la animación para evitar el parpadeo.
      element.close()
      onClose()
    })
  }

  return (
    <dialog ref={dialog} className="song-editor detail-dialog" aria-labelledby="song-details-title"
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        dismiss()
      }}
      onClick={(event) => {
        if (isDialogBackdropClick(event)) dismiss()
      }}>
      <div className="panel-header">
        <h2 id="song-details-title">Detalles de la canción</h2>
        <button type="button" className="button button-quiet" onClick={dismiss}>Cerrar</button>
      </div>
      {song ? <div className="editor-form"><SongSheet song={song} className="projected-sheet" /></div>
        : <p className="editor-loading" role={error ? 'alert' : 'status'}>{error || `Cargando ${title}.`}</p>}
    </dialog>
  )
}
