// Lista del servicio: búsqueda, favoritas, repertorio de hoy, orden y proyección. Sin onEdit es de solo lectura, para los músicos.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import BackToTop from './BackToTop.jsx'
import IconButton, { Icon } from './IconButton.jsx'
import { dismissDialog, isDialogBackdropClick, motionAllowed } from './motion.js'
import PinnedHeading from './PinnedHeading.jsx'
import { formatSongKey } from './song-key.js'
import { availableSongKeys, filterSongIds, songOrders, songSearchTerms, sortSongIds } from './song-search.js'
import SavedSongs from './SavedSongs.jsx'
import SongDetails from './SongDetails.jsx'
import { useSetlistDrag } from './useSetlistDrag.js'
import { useSongSwipe } from './useSongSwipe.js'

// today es el repertorio de hoy. Solo lo recibe el coordinador.
export default function ServiceSetlist({ service, setlist, today, repertoire, userId, onSessionChange, disabled, act,
  changeSetlist, changeToday, removeSong, onImport, onEdit, countdownSeconds }) {
  const [queuedOrder, setQueuedOrder] = useState(null)
  const [removal, setRemoval] = useState(null)
  const [details, setDetails] = useState(null)
  const [songActions, setSongActions] = useState(null)
  const [showSaved, setShowSaved] = useState(false)
  const [query, setQuery] = useState('')
  // La lupa de la barra fija reemplaza el campo de arriba, que queda fuera de la vista al bajar.
  const [searchOpen, setSearchOpen] = useState(false)
  const [showKeyFilter, setShowKeyFilter] = useState(false)
  const [keyFilter, setKeyFilter] = useState('')
  const keyFilterId = useId()
  const [section, setSection] = useState('all')
  const [clearingToday, setClearingToday] = useState(false)
  const favoritesKey = `ministros.songs.favorites.${userId}`
  const [favorites, setFavorites] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(favoritesKey))
      if (Array.isArray(saved)) return new Set(saved.filter((id) => typeof id === 'string'))
    } catch {
      // La lista funciona aunque el navegador bloquee el almacenamiento.
    }
    return new Set()
  })
  const orderKey = `ministros.songs.order.${userId}`
  const [order, setOrder] = useState(() => {
    try {
      const saved = localStorage.getItem(orderKey)
      if (songOrders.some(({ value }) => value === saved)) return saved
    } catch {
      // Sin almacenamiento se muestra el orden del servicio.
    }
    return 'service'
  })
  const confirmation = useRef(null)
  const clearConfirmation = useRef(null)
  const actionsDialog = useRef(null)
  const press = useRef(null)
  const suppressPreview = useRef(false)
  const readOnly = !onEdit
  const songsById = useMemo(() => new Map(repertoire.map((song) => [song.id, song])), [repertoire])
  const showingToday = section === 'today'
  const arranged = showingToday ? today : setlist
  // El orden optimista solo se aplica mientras el servidor conserve la misma revisión de esa lista.
  const optimisticOrder = queuedOrder?.today === showingToday && queuedOrder.revision === arranged.revision ? queuedOrder : null
  const orderedIds = (!showingToday && optimisticOrder?.ids) || setlist.songIds
  const songIds = orderedIds.filter((id) => songsById.has(id))
  // El repertorio completo solo llega al coordinador. Estas canciones están guardadas fuera de la lista.
  const listedIds = new Set(orderedIds)
  const savedSongs = readOnly ? [] : repertoire.filter(({ id }) => !listedIds.has(id))
  const songKeys = availableSongKeys(songIds, songsById, keyFilter)
  // Los contadores reflejan las listas completas. Los filtros solo cambian las tarjetas visibles.
  const favoriteSongIds = songIds.filter((id) => favorites.has(id))
  const todaySongIds = ((showingToday && optimisticOrder?.ids) || today?.songIds || []).filter((id) => songsById.has(id))
  const inToday = new Set(todaySongIds)
  const sectionIds = { all: songIds, favorites: favoriteSongIds, today: todaySongIds }[section]
  const terms = songSearchTerms(query)
  const filtering = terms.length > 0 || Boolean(keyFilter)
  const visibleIds = sortSongIds(filterSongIds(sectionIds, songsById, terms, keyFilter), songsById, order)
  // Las posiciones solo se pueden mover cuando se ve la lista completa en el orden del servicio.
  const canReorder = !readOnly && !filtering && order === 'service'

  function update(ids) {
    // El servidor valida esta revisión antes de escribir para proteger el orden compartido.
    return changeSetlist({ songIds: ids, revision: setlist.revision })
  }

  // Muestra el nuevo orden de inmediato y lo revierte si el servidor lo rechaza.
  async function move(from, to) {
    if (from === to || from < 0 || from >= sectionIds.length || to < 0 || to >= sectionIds.length) return
    const reordered = [...sectionIds]
    const [id] = reordered.splice(from, 1)
    reordered.splice(to, 0, id)
    // Al reordenar favoritas, las demás canciones conservan su posición original.
    let favoriteIndex = 0
    const ids = section === 'favorites'
      ? songIds.map((songId) => favorites.has(songId) ? reordered[favoriteIndex++] : songId) : reordered
    setQueuedOrder({ ids, today: showingToday, revision: arranged.revision })
    if (!await (showingToday ? changeToday({ songIds: ids, revision: today.revision }) : update(ids))) setQueuedOrder(null)
  }

  const { list, drag, start, follow, finish, offsetAt } = useSetlistDrag({
    revision: arranged.revision,
    disabled: !canReorder || disabled || Boolean(optimisticOrder), move,
  })
  const busy = disabled || Boolean(drag || optimisticOrder)
  const { swipe, start: startSwipe, follow: followSwipe, finish: finishSwipe, filterClick, close: closeSwipe } = useSongSwipe({
    disabled: readOnly || busy,
  })
  const canUseActions = songActions && !busy && songIds.includes(songActions.id)
  const canRemove = removal && !busy && service?.songId !== removal.id && service?.countdown?.songId !== removal.id && songIds.includes(removal.id)

  useEffect(() => {
    if (!removal) return
    const dialog = confirmation.current
    dialog.showModal()
    return () => dialog.close()
  }, [removal])

  useEffect(() => {
    if (!songActions) return
    const dialog = actionsDialog.current
    dialog.showModal()
    return () => dialog.close()
  }, [songActions])

  useEffect(() => {
    if (!clearingToday) return
    const dialog = clearConfirmation.current
    dialog.showModal()
    return () => dialog.close()
  }, [clearingToday])

  function toggleToday(id) {
    changeToday({ songId: id, included: !inToday.has(id) })
  }

  function cancelClearing() {
    dismissDialog(clearConfirmation.current, () => setClearingToday(false))
  }

  // Los botones siguen a la vista al bajar. La otra lista se muestra desde el inicio.
  function showSection(next) {
    if (next === section) return
    closeSwipe()
    setSection(next)
    window.scrollTo(0, 0)
  }

  function search(event) {
    setQuery(event.target.value)
    // Los resultados se muestran desde el primero aunque la búsqueda empiece a mitad de la lista.
    if (searchOpen) window.scrollTo(0, 0)
  }

  function toggleSearch() {
    if (searchOpen) setQuery('')
    setSearchOpen(!searchOpen)
  }

  const searchField = <input type="search" aria-label="Canción, cantante o agrupación" placeholder="Canción o artista"
    autoFocus={searchOpen} enterKeyHint="search" value={query} onChange={search} disabled={Boolean(drag)} />

  function changeOrder(value) {
    setOrder(value)
    try {
      localStorage.setItem(orderKey, value)
    } catch {
      // El orden elegido se conserva durante la vista si el almacenamiento está bloqueado.
    }
  }

  function toggleFavorite(id, icon) {
    const updated = new Set(favorites)
    const added = !updated.delete(id)
    if (added) updated.add(id)
    setFavorites(updated)
    if (icon?.animate && motionAllowed()) {
      icon.getAnimations().forEach((animation) => animation.cancel())
      icon.animate([
        { transform: 'none' },
        { transform: added ? 'scale(1.24, .82)' : 'scale(1.1, .84)', offset: .28 },
        { transform: added ? 'scale(.94, 1.26)' : 'scale(.97, 1.05)', offset: .58 },
        { transform: added ? 'scale(1.06, .95)' : 'none', offset: .82 },
        { transform: 'none' },
      ], { duration: added ? 400 : 260, easing: 'ease-out' })
    }
    try {
      localStorage.setItem(favoritesKey, JSON.stringify([...updated]))
    } catch {
      // Las marcas se conservan durante la vista si el almacenamiento está bloqueado.
    }
  }

  // Mantener pulsada una canción durante medio segundo abre sus opciones.
  function rememberPress(event) {
    if (!event.isPrimary || event.button !== 0) return
    suppressPreview.current = false
    press.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, startedAt: event.timeStamp }
  }

  function trackPress(event) {
    const active = press.current
    // Si el dedo se mueve para desplazar la página, se cancela la pulsación larga.
    if (active?.pointerId === event.pointerId && Math.hypot(event.clientX - active.x, event.clientY - active.y) > 10) {
      press.current = null
    }
  }

  function openSongActions(song) {
    press.current = null
    // El toque que termina la pulsación larga puede generar un clic en la tarjeta.
    suppressPreview.current = true
    setSongActions(song)
  }

  function closeSongActions() {
    actionsDialog.current.close()
    suppressPreview.current = false
    setSongActions(null)
  }

  function finishPress(event, song) {
    const active = press.current
    if (active?.pointerId !== event.pointerId) return
    press.current = null
    if (event.timeStamp - active.startedAt >= 500) openSongActions(song)
  }

  function confirmRemoval() {
    if (!canRemove || confirmation.current.hasAttribute('data-dismissing')) return
    setRemoval(null)
    update(songIds.filter((id) => id !== removal.id))
  }

  function confirmDeletion() {
    if (!canRemove || confirmation.current.hasAttribute('data-dismissing')) return
    setRemoval(null)
    removeSong(removal.id)
  }

  function cancelRemoval() {
    dismissDialog(confirmation.current, () => setRemoval(null))
  }

  const sections = [
    { id: 'all', icon: 'music', label: 'Todas', count: songIds.length },
    { id: 'favorites', icon: 'heart', label: 'Favoritas', count: favoriteSongIds.length },
    ...(readOnly ? [] : [{ id: 'today', icon: 'today', label: 'Repertorio de hoy', count: todaySongIds.length }]),
  ]

  return (
    <section className="setlist-panel" aria-labelledby="setlist-title">
      <PinnedHeading id="setlist-title" title="Canciones" action={<>
        {searchOpen && <div className="setlist-search pinned-search" role="search" aria-label="Buscar canciones">{searchField}</div>}
        <IconButton icon={searchOpen ? 'close' : 'search'} label={searchOpen ? 'Cerrar búsqueda' : 'Buscar canción'} className="button-quiet pinned-search-toggle"
          aria-expanded={searchOpen} disabled={Boolean(drag)} onClick={toggleSearch} />
        {!readOnly && <IconButton icon="plus" label="Añadir canción" className="button-main" disabled={busy} onClick={onImport} />}
      </>}>
        <div className="view-switch view-switch-icons" role="group" aria-label="Filtrar canciones"
          data-secondary={section === 'favorites'} data-tertiary={showingToday}>
          {sections.map(({ id, icon, label, count }) => (
            <button key={id} type="button" className="view-switch-option" aria-pressed={section === id}
              aria-label={`${label}, ${count}`} title={label} onClick={() => showSection(id)}>
              <Icon name={icon} />
              {count > 0 && <span className="setlist-filter-count">{count}</span>}
            </button>
          ))}
        </div>
      </PinnedHeading>
      <div className="setlist-search setlist-song-search" role="search" aria-label="Buscar canciones">
        <div className="setlist-search-row">
          {!searchOpen && searchField}
          {keyFilter && !showKeyFilter && <span className="badge setlist-tone" aria-hidden="true">{keyFilter}</span>}
          <IconButton icon="filter" label={keyFilter ? `Filtrar por tonalidad, activa: ${keyFilter}` : 'Filtrar por tonalidad'}
            className={keyFilter ? 'button-main' : 'button-quiet'} aria-expanded={showKeyFilter} aria-controls={keyFilterId}
            disabled={Boolean(drag)} onClick={() => setShowKeyFilter((open) => !open)} />
          {/* El selector cubre el ícono sin verse. Al tocarlo se abre la lista propia del dispositivo. */}
          <span className={`button icon-button setlist-order ${order === 'service' ? 'button-quiet' : 'button-main'}`}>
            <Icon name="sort" />
            <select aria-label="Ordenar canciones" title={`Ordenar: ${songOrders.find(({ value }) => value === order).label}`}
              value={order} onChange={(event) => changeOrder(event.target.value)} disabled={Boolean(drag)}>
              {songOrders.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </span>
          {showingToday && todaySongIds.length > 0 && <IconButton icon="todayRemove" label="Vaciar repertorio de hoy" disabled={busy}
            onClick={() => setClearingToday(true)} />}
        </div>
        <label className="setlist-key-filter" id={keyFilterId} hidden={!showKeyFilter}>
          Tonalidad
          <select value={keyFilter} onChange={(event) => setKeyFilter(event.target.value)} disabled={Boolean(drag)}>
            <option value="">Todos los tonos</option>
            {songKeys.map((key) => <option key={key} value={key}>{key}</option>)}
          </select>
        </label>
      </div>
      {visibleIds.length ? (
        <ol ref={list} className={drag ? 'setlist-list setlist-reordering' : 'setlist-list'}
          aria-label={{ all: 'Lista del servicio', favorites: 'Canciones favoritas', today: 'Repertorio de hoy' }[section]}>
          {visibleIds.map((id, index) => {
            const song = songsById.get(id)
            const selected = service?.songId === id
            const dragging = drag?.index === index
            const swiped = swipe?.id === id ? swipe : null
            const todayLabel = `${inToday.has(id) ? 'Quitar del' : 'Agregar al'} repertorio de hoy: ${song.title}`
            return (
              <li key={id} className={`setlist-entry${selected ? ' setlist-selected' : ''}${dragging ? ' setlist-dragging' : ''}`}
                style={{ '--setlist-offset': `${offsetAt(index)}px`, ...(swiped && { '--setlist-swipe': `${swiped.offset}px` }) }}
                data-swiped={swiped ? (swiped.dragging ? 'dragging' : 'resting') : undefined}
                {...(!readOnly && {
                  onPointerDown: (event) => startSwipe(event, id), onPointerMove: followSwipe, onPointerUp: finishSwipe,
                  onPointerCancel: finishSwipe, onLostPointerCapture: finishSwipe, onClickCapture: filterClick,
                })}>
                <button type="button" className={`row-text setlist-song setlist-song-open${readOnly ? '' : ' setlist-song-manage'}`}
                  aria-haspopup="dialog" aria-keyshortcuts={readOnly ? undefined : 'Shift+F10'}
                  onClick={(event) => {
                    if (!suppressPreview.current) setDetails({ id: song.id, title: song.title, card: event.currentTarget.closest('li') })
                    suppressPreview.current = false
                  }}
                  {...(!readOnly && {
                    onPointerDown: rememberPress,
                    onPointerMove: trackPress,
                    onPointerUp: (event) => finishPress(event, song),
                    onPointerCancel: () => { press.current = null },
                    onPointerLeave: () => { press.current = null },
                    onContextMenu: (event) => {
                      event.preventDefault()
                      if (press.current || event.button === 2) openSongActions(song)
                    },
                    onKeyDown: (event) => {
                      suppressPreview.current = false
                      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
                      event.preventDefault()
                      openSongActions(song)
                    },
                  })}>
                  <strong>{song.title}</strong>
                  <span className="setlist-song-meta">
                    <span className="badge setlist-tone" title="Tonalidad">{formatSongKey(song.tone, song.mode)}</span>
                    {song.artist && <small>{song.artist}</small>}
                    {inToday.has(id) && !showingToday && <span className="setlist-today-mark" role="img" aria-label="En el repertorio de hoy"
                      title="En el repertorio de hoy"><Icon name="today" /></span>}
                  </span>
                </button>
                <div className="setlist-actions">
                  <div className="setlist-controls">
                    <IconButton icon="heart" label={`Marcar como favorita: ${song.title}`} className="setlist-favorite"
                      aria-pressed={favorites.has(id)} onClick={(event) => toggleFavorite(id, event.currentTarget.querySelector('svg'))} />
                    {!readOnly && <>
                      <IconButton icon="project" label={`Proyectar ${song.title}`} disabled={busy || !service || selected} onClick={() => act('song', { songId: id })} />
                      {canReorder && <IconButton icon="grip" label={`Reordenar ${song.title}`} className="button-quiet setlist-grip"
                        disabled={disabled || Boolean(optimisticOrder) || sectionIds.length < 2}
                        aria-keyshortcuts="ArrowUp ArrowDown"
                        onPointerDown={(event) => start(event, index)} onPointerMove={follow}
                        onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
                        onKeyDown={(event) => {
                          const step = { ArrowUp: -1, ArrowDown: 1 }[event.key]
                          if (step === undefined || drag) return
                          event.preventDefault()
                          move(index, index + step)
                        }} />}
                    </>}
                  </div>
                  {selected && <span className="badge success setlist-projection-status">En pantalla</span>}
                </div>
                {swiped && <IconButton icon={inToday.has(id) ? 'todayRemove' : 'todayAdd'} label={todayLabel} inert={!swiped.offset} disabled={busy}
                  className={`setlist-swipe-action ${inToday.has(id) ? 'button-danger' : 'button-main'}`}
                  onClick={() => {
                    closeSwipe()
                    toggleToday(id)
                  }} />}
              </li>
            )
          })}
        </ol>
      ) : <p className="setlist-empty" role="status">{section === 'favorites' && !sectionIds.length ? 'Todavía no tienes favoritas en la lista del servicio.'
        : showingToday && !sectionIds.length ? 'En Todas, desliza una canción hacia la izquierda para agregarla aquí.'
        : filtering ? 'No hay canciones que coincidan.'
        : readOnly ? 'Todavía no hay canciones en la lista del servicio.' : 'Añade una canción para preparar el servicio.'}</p>}
      {savedSongs.length > 0 && (
        <button type="button" className="button button-quiet" aria-haspopup="dialog" disabled={busy}
          onClick={() => setShowSaved(true)}>Canciones guardadas ({savedSongs.length})</button>
      )}
      {!drag && <BackToTop label="Volver al inicio de las canciones" />}
      {showSaved && <SavedSongs songs={savedSongs} disabled={busy} onAdd={(id) => update([...orderedIds, id])} onDelete={removeSong}
        onClose={() => setShowSaved(false)} />}
      {details && <SongDetails key={details.id} id={details.id} title={details.title} card={details.card}
        onClose={() => setDetails(null)} onSessionChange={onSessionChange} />}
      {songActions && (
        <dialog ref={actionsDialog} className="remove-dialog setlist-actions-dialog" aria-labelledby="song-actions-title"
          closedby="closerequest" onCancel={(event) => { event.preventDefault(); closeSongActions() }}
          onClick={(event) => {
            if (isDialogBackdropClick(event)) closeSongActions()
          }}>
          <div className="setlist-actions-heading">
            <h2 id="song-actions-title">{songActions.title}</h2>
            <IconButton icon={inToday.has(songActions.id) ? 'todayRemove' : 'todayAdd'} disabled={!canUseActions}
              label={inToday.has(songActions.id) ? 'Quitar del repertorio de hoy' : 'Agregar al repertorio de hoy'} onClick={() => {
                closeSongActions()
                toggleToday(songActions.id)
              }} />
          </div>
          <div className="setlist-song-actions">
            {service && service.songId !== songActions.id && (
              <button type="button" className="button button-gold setlist-timed-action"
                disabled={!canUseActions || service.countdown?.songId === songActions.id} onClick={async () => {
                  if (await act('countdown', { songId: songActions.id })) closeSongActions()
                }}>Enviar en {countdownSeconds} s</button>
            )}
            <button type="button" className="button button-quiet" disabled={!canUseActions} onClick={() => {
              closeSongActions()
              onEdit(songActions.id)
            }}>Editar</button>
            <button type="button" className="button button-danger"
              disabled={!canUseActions || service?.songId === songActions.id || service?.countdown?.songId === songActions.id}
              onClick={() => {
                closeSongActions()
                setRemoval({ id: songActions.id, title: songActions.title })
              }}>Quitar o eliminar</button>
          </div>
        </dialog>
      )}
      {clearingToday && (
        <dialog ref={clearConfirmation} className="remove-dialog" aria-labelledby="clear-today-title" aria-describedby="clear-today-message"
          onCancel={(event) => { event.preventDefault(); cancelClearing() }}>
          <h2 id="clear-today-title">Vaciar repertorio de hoy</h2>
          <p id="clear-today-message">Las canciones seguirán en Todas.</p>
          <div className="editor-actions">
            <button type="button" className="button button-quiet" onClick={cancelClearing}>Cancelar</button>
            <button type="button" className="button button-danger" disabled={busy} onClick={() => {
              setClearingToday(false)
              changeToday({ songIds: [], revision: today.revision })
            }}>Vaciar</button>
          </div>
        </dialog>
      )}
      {removal && (
        <dialog ref={confirmation} className="remove-dialog" aria-labelledby="remove-song-title" aria-describedby="remove-song-message"
          onCancel={(event) => { event.preventDefault(); cancelRemoval() }}>
          <h2 id="remove-song-title">Quitar canción</h2>
          <p id="remove-song-message">¿Deseas quitar «{removal.title}» de la lista del servicio? Podrás volver a agregarla desde Canciones guardadas. Si la eliminas, se borrará para todo el equipo y no se podrá recuperar.</p>
          <div className="editor-actions">
            <button type="button" className="button button-quiet" onClick={cancelRemoval}>Cancelar</button>
            <button type="button" className="button button-quiet" disabled={!canRemove} onClick={confirmRemoval}>Quitar de la lista</button>
            <button type="button" className="button button-danger" disabled={!canRemove} onClick={confirmDeletion}>Eliminar canción</button>
          </div>
        </dialog>
      )}
    </section>
  )
}
