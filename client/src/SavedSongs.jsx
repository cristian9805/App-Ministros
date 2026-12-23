import { useLayoutEffect, useRef, useState } from 'react'
import IconButton from './IconButton.jsx'
import { dismissDialog, isDialogBackdropClick } from './motion.js'
import { formatSongKey } from './song-key.js'
import { filterSongIds, songSearchTerms } from './song-search.js'

// Reúne las canciones del repertorio que se quitaron de la lista del servicio.
export default function SavedSongs({ songs, disabled, onAdd, onClose }) {
  const dialog = useRef(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState(false)
  const songsById = new Map(songs.map((song) => [song.id, song]))
  const visibleIds = filterSongIds([...songsById.keys()], songsById, songSearchTerms(query))

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function dismiss() {
    dismissDialog(dialog.current, onClose)
  }

  async function add(id) {
    setError(false)
    if (!await onAdd(id)) setError(true)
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
        {error && <p className="error" role="alert">No se pudo agregar la canción. La lista admite hasta 50. Inténtalo de nuevo.</p>}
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
                  <IconButton icon="plus" label={`Agregar ${title} a la lista`} className="button-main" disabled={disabled}
                    onClick={() => add(id)} />
                </li>
              )
            })}
          </ul>
        ) : <p className="setlist-empty" role="status">{songs.length ? 'No hay canciones que coincidan.' : 'Todas las canciones están en la lista.'}</p>}
      </div>
    </dialog>
  )
}
