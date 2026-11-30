import { useEffect, useMemo, useRef, useState } from 'react'
import IconButton from './IconButton.jsx'
import { useSetlistDrag } from './useSetlistDrag.js'

function searchText(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

export default function ServiceSetlist({ service, setlist, repertoire, disabled, act, changeSetlist, onImport, onEdit, searchable }) {
  const [queuedOrder, setQueuedOrder] = useState(null)
  const [removal, setRemoval] = useState(null)
  const [query, setQuery] = useState('')
  const confirmation = useRef(null)
  const songsById = useMemo(() => new Map(repertoire.map((song) => [song.id, song])), [repertoire])
  // El orden optimista solo se aplica mientras el servidor conserve la misma revisión.
  const optimisticOrder = queuedOrder?.revision === setlist.revision ? queuedOrder : null
  const orderedIds = optimisticOrder?.ids ?? setlist.songIds
  const songIds = orderedIds.filter((id) => songsById.has(id))
  const terms = searchable ? searchText(query).trim().split(/\s+/u).filter(Boolean) : []
  const visibleIds = terms.length ? songIds.filter((id) => {
    const { title, artist } = songsById.get(id)
    const searchableText = searchText(`${title} ${artist ?? ''}`)
    return terms.every((term) => searchableText.includes(term))
  }) : songIds

  function update(ids) {
    // El servidor valida esta revisión antes de escribir para proteger el orden compartido.
    return changeSetlist({ songIds: ids, revision: setlist.revision })
  }

  async function move(from, to) {
    if (from === to || from < 0 || from >= songIds.length || to < 0 || to >= songIds.length) return
    const ids = [...songIds]
    const [id] = ids.splice(from, 1)
    ids.splice(to, 0, id)
    setQueuedOrder({ ids, revision: setlist.revision })
    if (!await update(ids)) setQueuedOrder(null)
  }

  const { list, drag, start, follow, finish, offsetAt } = useSetlistDrag({
    revision: setlist.revision, disabled: disabled || searchable || Boolean(optimisticOrder), move,
  })
  const busy = disabled || Boolean(drag || optimisticOrder)
  const canRemove = removal && !busy && service?.songId !== removal.id && songIds.includes(removal.id)

  useEffect(() => {
    if (!removal) return
    const dialog = confirmation.current
    dialog.showModal()
    return () => dialog.close()
  }, [removal])

  function confirmRemoval() {
    if (!canRemove) return
    setRemoval(null)
    update(songIds.filter((id) => id !== removal.id))
  }

  return (
    <section className="panel setlist-panel" aria-label={searchable ? 'Buscar canciones' : 'Lista del servicio'}>
      <div className="panel-header">
        <h2>{searchable ? 'Buscar canciones' : 'Lista del servicio'}</h2>
        {!searchable && <IconButton icon="upload" label="Importar canción" className="button-main" disabled={busy} onClick={onImport} />}
      </div>
      {searchable && (
        <div className="setlist-search">
          <input type="search" aria-label="Canción, cantante o agrupación" placeholder="Canción, cantante o agrupación"
            value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
      )}
      {visibleIds.length ? (
        <ol ref={list} className={drag ? 'panel-list setlist-reordering' : 'panel-list'}>
          {visibleIds.map((id, index) => {
            const song = songsById.get(id)
            const selected = service?.songId === id
            const dragging = drag?.index === index
            return (
              <li key={id} className={`setlist-entry${selected ? ' setlist-selected' : ''}${dragging ? ' setlist-dragging' : ''}`}
                style={{ '--setlist-offset': `${offsetAt(index)}px` }}>
                <div className="row-text setlist-song">
                  <strong>{song.title}</strong>
                  <small>{song.artist && `${song.artist} · `}{song.tone} {song.mode === 'minor' ? 'menor' : 'mayor'}</small>
                  {selected && <span className="badge success">En pantalla</span>}
                </div>
                <div className="setlist-controls">
                  <IconButton icon="project" label={`Proyectar ${song.title}`} disabled={busy || !service || selected} onClick={() => act('song', { songId: id })} />
                  <IconButton icon="edit" label={`Editar ${song.title}`} disabled={busy} onClick={() => onEdit(id)} />
                  <IconButton icon="trash" label={`Quitar ${song.title} de la lista`} className="button-quiet button-trash"
                    disabled={busy || selected} onClick={() => setRemoval({ id, title: song.title })} />
                  {!searchable && <IconButton icon="grip" label={`Reordenar ${song.title}`} className="button-quiet setlist-grip"
                    disabled={disabled || Boolean(optimisticOrder) || songIds.length < 2}
                    aria-keyshortcuts="ArrowUp ArrowDown"
                    onPointerDown={(event) => start(event, index)} onPointerMove={follow}
                    onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
                    onKeyDown={(event) => {
                      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key]
                      if (step === undefined || drag) return
                      event.preventDefault()
                      move(index, index + step)
                    }} />}
                </div>
              </li>
            )
          })}
        </ol>
      ) : <p className="setlist-empty" role="status">{terms.length ? 'No hay canciones que coincidan.' : 'Importa una canción para preparar el servicio.'}</p>}
      {removal && (
        <dialog ref={confirmation} className="remove-dialog" aria-labelledby="remove-song-title" aria-describedby="remove-song-message"
          onCancel={(event) => { event.preventDefault(); setRemoval(null) }}>
          <h2 id="remove-song-title">Quitar canción</h2>
          <p id="remove-song-message">¿Deseas quitar «{removal.title}» de la lista del servicio?</p>
          <div className="editor-actions">
            <button type="button" className="button button-quiet" onClick={() => setRemoval(null)}>Cancelar</button>
            <button type="button" className="button button-danger" disabled={!canRemove} onClick={confirmRemoval}>Quitar</button>
          </div>
        </dialog>
      )}
    </section>
  )
}
