import { useLayoutEffect, useRef, useState } from 'react'
import IconButton from './IconButton.jsx'
import { dismissDialog, isDialogBackdropClick } from './motion.js'
import { formatSongKey } from './song-key.js'
import { filterSongIds, songSearchTerms } from './song-search.js'

// Reúne las canciones del repertorio que se quitaron de la lista del servicio.
export default function SavedSongs({ songs, disabled, onAdd, onDelete, onClose }) {
  const dialog = useRef(null)
  const [query, setQuery] = useState('')
  const confirmation = useRef(null)
  const [error, setError] = useState('')
  const [deletion, setDeletion] = useState(null)
  const songsById = new Map(songs.map((song) => [song.id, song]))
  const visibleIds = filterSongIds([...songsById.keys()], songsById, songSearchTerms(query))

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  useLayoutEffect(() => {
    if (!deletion) return
    const element = confirmation.current
    element.showModal()
    return () => element.close()
  }, [deletion])

  function dismiss() {
    dismissDialog(dialog.current, onClose)
  }

  async function add(id) {
    setError('')
    if (!await onAdd(id)) setError('No se pudo agregar la canción. La lista admite hasta 50. Inténtalo de nuevo.')
  }

  function cancelDeletion() {
    dismissDialog(confirmation.current, () => setDeletion(null))
  }

  async function confirmDeletion() {
    if (disabled || confirmation.current.hasAttribute('data-dismissing')) return
    setError('')
    setDeletion(null)
    if (!await onDelete(deletion.id)) setError('No se pudo eliminar la canción. Inténtalo de nuevo.')
  }

  return (
    <dialog ref={dialog} className="song-editor detail-dialog" aria-labelledby="saved-songs-title"
      onCancel={(event) => {
        event.preventDefault()
        dismiss()
      }}
      onClick={(event) => {
        if (isDialogBackdropClick(event)) dismiss()
      }}>
      <div className="panel-header">
        <h2 id="saved-songs-title">Canciones guardadas</h2>
        <IconButton icon="close" label="Cerrar canciones guardadas" onClick={dismiss} />
      </div>
      <div className="editor-form">
        <div className="setlist-search">
          <input type="search" aria-label="Buscar en canciones guardadas" placeholder="Canción, cantante o agrupación"
            value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {visibleIds.length ? (
          <ul className="setlist-list" aria-label="Canciones fuera de la lista">
            {visibleIds.map((id) => {
              const { title, artist, tone, mode } = songsById.get(id)
              return (
                <li key={id} className="setlist-entry">
                  <div className="row-text setlist-song">
                    <strong>{title}</strong>
                    <span className="setlist-song-meta">
                      <span className="badge setlist-tone" title="Tonalidad">{formatSongKey(tone, mode)}</span>
                      {artist && <small>{artist}</small>}
                    </span>
                  </div>
                  <div className="saved-song-actions">
                    <IconButton icon="trash" label={`Eliminar ${title}`} className="button-danger" disabled={disabled}
                      onClick={() => setDeletion({ id, title })} />
                    <IconButton icon="plus" label={`Agregar ${title} a la lista`} className="button-main" disabled={disabled}
                      onClick={() => add(id)} />
                  </div>
                </li>
              )
            })}
          </ul>
        ) : <p className="setlist-empty" role="status">{songs.length ? 'No hay canciones que coincidan.' : 'Todas las canciones están en la lista.'}</p>}
      </div>
      {deletion && (
        <dialog ref={confirmation} className="remove-dialog" aria-labelledby="delete-song-title" aria-describedby="delete-song-message"
          onCancel={(event) => {
            event.preventDefault()
            event.stopPropagation()
            cancelDeletion()
          }}>
          <h2 id="delete-song-title">Eliminar canción</h2>
          <p id="delete-song-message">¿Deseas eliminar «{deletion.title}»? Se borrará para todo el equipo y no se podrá recuperar.</p>
          <div className="editor-actions">
            <button type="button" className="button button-quiet" onClick={cancelDeletion}>Cancelar</button>
            <button type="button" className="button button-danger" disabled={disabled} onClick={confirmDeletion}>Eliminar</button>
          </div>
        </dialog>
      )}
    </dialog>
  )
}
