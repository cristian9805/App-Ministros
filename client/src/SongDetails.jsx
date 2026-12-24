// Vista rápida de una canción de la lista con su tono y capo guardados.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { getSongDetails } from './api.js'
import { dismissToCard, growFromCard, isDialogBackdropClick } from './motion.js'
import SongSheet from './SongSheet.jsx'

// card es la tarjeta de la lista: la ventana crece desde ella y al cerrarse vuelve a su lugar.
export default function SongDetails({ id, title, card, onClose, onSessionChange }) {
  const dialog = useRef(null)
  const [song, setSong] = useState(null)
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    growFromCard(element, card)
    return () => element.close()
  }, [card])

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
    dismissToCard(dialog.current, card, onClose)
  }

  return (
    <dialog ref={dialog} className="song-editor detail-dialog song-details" aria-busy={!song && !error} aria-labelledby="song-details-title"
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
