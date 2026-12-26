// Calendario del equipo. El coordinador crea y edita eventos. Todos pueden copiarlos a su calendario.

import { useEffect, useMemo, useRef, useState } from 'react'
import { highlightedEvents, isPastEvent } from '../../shared/event-schedule.js'
import { createCalendarEvent, deleteCalendarEvent, getCalendar, updateCalendarEvent } from './api.js'
import { detectCalendarPlatform, googleCalendarUrl, openCalendarFile } from './calendar-export.js'
import { photoFileAccept, prepareEventCover } from './image-thumbnail.js'
import IconButton from './IconButton.jsx'
import { dismissDialog } from './motion.js'
import PinnedHeading from './PinnedHeading.jsx'
import './EventCalendar.css'

const reminderOptions = new Map([[15, '15 minutos antes'], [30, '30 minutos antes'],
  [60, '1 hora antes'], [1440, '1 día antes']])
const eventDate = new Intl.DateTimeFormat('es-CR', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Costa_Rica',
})
const highlightLabels = { current: 'En curso', next: 'Próximo evento' }
const calendarPlatform = detectCalendarPlatform(globalThis.navigator)

function searchable(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

// La portada se reduce en el teléfono antes de enviarla. Sin una foto nueva se conserva la anterior.
function EventForm({ original, onClose, onSave, onDelete }) {
  const dialog = useRef(null)
  const cancelDeleteButton = useRef(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  // Los campos de fecha y hora reciben los valores locales de Costa Rica.
  const startsAt = original ? new Date(original.startsAt - 6 * 60 * 60_000).toISOString() : ''

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    if (confirming) cancelDeleteButton.current?.focus()
  }, [confirming])

  function cancelDelete() {
    setError('')
    setConfirming(false)
  }

  function dismiss() {
    if (!pending) dismissDialog(dialog.current, onClose)
  }

  async function remove() {
    if (pending || dialog.current.hasAttribute('data-dismissing')) return
    setPending(true)
    setError('')
    try {
      await onDelete()
    } catch (error) {
      setError(error.message)
    } finally {
      setPending(false)
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (pending || dialog.current.hasAttribute('data-dismissing')) return
    const fields = new FormData(event.currentTarget)
    const cover = fields.get('cover')
    setPending(true)
    setError('')
    try {
      await onSave({
        name: fields.get('name'), location: fields.get('location'),
        date: fields.get('date'), time: fields.get('time'),
        reminderMinutes: fields.getAll('reminder').map(Number),
        cover: cover.size ? await prepareEventCover(cover) : undefined,
      })
    } catch (error) {
      setError(error.message)
    } finally {
      setPending(false)
    }
  }

  return (
    <dialog className="song-editor event-editor detail-dialog" ref={dialog} aria-labelledby="event-editor-title" onCancel={(event) => {
      event.preventDefault()
      if (pending) return
      if (confirming) cancelDelete()
      else dismiss()
    }}>
      <div className="panel-header">
        <h2 id="event-editor-title">{original ? 'Editar evento' : 'Crear evento'}</h2>
        <button type="button" className="button button-quiet" onClick={dismiss} disabled={pending}>Cerrar</button>
      </div>
      <form className="editor-form" onSubmit={submit} hidden={confirming}>
        <fieldset disabled={pending || confirming}>
          <label>Nombre del evento<input name="name" defaultValue={original?.name} maxLength={120} required /></label>
          <label>Ubicación<input name="location" defaultValue={original?.location} maxLength={180} required /></label>
          <label>Foto de portada <span className="meta">JPG, PNG, WebP, HEIC, HEIF o AVIF · Hasta 20 MB</span>
            <input type="file" name="cover" accept={photoFileAccept} />
          </label>
          <div className="editor-tone">
            <label>Fecha<input type="date" name="date" defaultValue={startsAt.slice(0, 10)} required /></label>
            <label>Hora<input type="time" name="time" defaultValue={startsAt.slice(11, 16)} required /></label>
          </div>
          <p className="meta">Hora de Costa Rica.</p>
          <fieldset className="event-options">
            <legend>Recordatorios</legend>
            <p className="meta">Se usan al agregar el evento al calendario del teléfono.</p>
            {[...reminderOptions].map(([minutes, label]) => (
              <label key={minutes}><input type="checkbox" name="reminder" value={minutes} defaultChecked={original?.reminderMinutes.includes(minutes)} />{label}</label>
            ))}
          </fieldset>
          {error && !confirming && <p className="error" role="alert">{error}</p>}
          <div className="editor-actions">
            <button type="submit" className="button button-main">{pending ? 'Guardando…' : 'Guardar evento'}</button>
            {original && (
              <button type="button" className="button button-quiet button-trash" onClick={() => {
                setError('')
                setConfirming(true)
              }}>Eliminar evento</button>
            )}
          </div>
        </fieldset>
      </form>
      {confirming && (
        <div className="editor-form event-delete-confirmation">
          <p>¿Quieres eliminar «{original.name}»? Se quitará del calendario de todo el grupo.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="editor-actions">
            <button ref={cancelDeleteButton} type="button" className="button button-quiet" onClick={cancelDelete} disabled={pending}>Cancelar</button>
            <button type="button" className="button button-danger" onClick={remove} disabled={pending}>{pending ? 'Eliminando…' : 'Sí, eliminar'}</button>
          </div>
        </div>
      )}
    </dialog>
  )
}

// Muestra solo el calendario del teléfono. En otros equipos permite elegir entre Apple y Google.
function CalendarAction({ event, reminderLabels }) {
  const buttonLabel = 'Agregar a mi calendario'
  const apple = (
    <button type="button" className="button button-quiet calendar-action" onClick={() => openCalendarFile(event)}>
      {calendarPlatform === 'apple' ? buttonLabel : 'Calendario de Apple (.ics)'}
    </button>
  )
  if (calendarPlatform === 'apple') return apple

  const google = (
    <a className="button button-quiet calendar-action" href={googleCalendarUrl(event, reminderLabels)} target="_blank" rel="noreferrer">
      {calendarPlatform === 'android' ? buttonLabel : 'Google Calendar'}
    </a>
  )
  if (calendarPlatform === 'android') return google

  return (
    <details className="event-calendar-export">
      <summary className="button button-quiet">{buttonLabel}</summary>
      <div className="event-calendar-links">{apple}{google}</div>
    </details>
  )
}

// highlight es current para un evento en curso, next para el próximo y undefined para los demás.
function EventCard({ event, highlight, onEdit, accent }) {
  const featured = Boolean(highlight)
  const reminderLabels = event.reminderMinutes.map((minutes) => reminderOptions.get(minutes)).join(', ')
  return (
    <li className={featured ? 'panel event-card event-card-featured' : 'panel event-card'} style={{ '--event-accent': accent }}>
      {event.hasCover && (
        <img className="event-cover" src={event.coverPreview ?? `/api/calendar/${event.id}/cover?v=${event.revision}`} alt=""
          loading={featured ? 'eager' : 'lazy'} fetchPriority={featured ? 'high' : undefined} decoding="async" />
      )}
      <div className="event-card-content">
        {featured && <p className="event-feature-label">{highlightLabels[highlight]}</p>}
        <div className="event-card-title">
          <h2>{event.name}</h2>
          {onEdit && <IconButton icon="edit" label={'Editar ' + event.name} onClick={() => onEdit(event)} />}
        </div>
        <time dateTime={new Date(event.startsAt).toISOString()}>{eventDate.format(event.startsAt)}</time>
        <p className="meta">{event.location}</p>
        <CalendarAction event={event} reminderLabels={reminderLabels} />
      </div>
    </li>
  )
}

export default function EventCalendar({ canManage = false, version, onSessionChange }) {
  const [events, setEvents] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState(null)
  const [now, setNow] = useState(Date.now)
  const term = searchable(query.trim())
  const ordered = useMemo(() => events && [...events].sort((a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id)), [events])
  const shown = useMemo(() => term ? ordered?.filter((event) =>
    searchable(event.name + ' ' + event.location).includes(term)) : ordered, [ordered, term])
  // La búsqueda conserva los colores asignados al calendario completo.
  const accents = useMemo(() => new Map((events ?? []).map(({ id }) => id).sort().map((id, index) =>
    [id, 'hsl(' + ((45 + index * 137.508) % 360) + ' 66% var(--event-accent-lightness))'])), [events])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    getCalendar(controller.signal).then((nextEvents) => {
      if (controller.signal.aborted) return
      setEvents(nextEvents)
      setError('')
    }).catch((error) => {
      if (controller.signal.aborted) return
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    })
    return () => controller.abort()
  }, [attempt, version, onSessionChange])

  async function save(event) {
    try {
      const saved = editor.id
        ? await updateCalendarEvent(editor.id, { ...event, revision: editor.revision })
        : await createCalendarEvent(event)
      setEvents((previous) => {
        if (!editor.id && !previous.some((item) => item.id === saved.id)) return [...previous, saved]
        return previous.map((item) => item.id === saved.id && item.revision < saved.revision ? saved : item)
      })
      if (!editor.id) setQuery('')
      setEditor(null)
    } catch (error) {
      handleEditError(error)
    }
  }

  async function remove() {
    try {
      await deleteCalendarEvent(editor.id, editor.revision)
      setEvents((previous) => previous.filter((item) => item.id !== editor.id))
      setEditor(null)
    } catch (error) {
      handleEditError(error)
    }
  }

  function handleEditError(error) {
    if (error.status === 401) onSessionChange(null)
    else {
      if (error.status === 409) setAttempt((value) => value + 1)
      throw error
    }
  }

  const upcoming = shown?.filter((event) => !isPastEvent(event, now))
  const past = shown?.filter((event) => isPastEvent(event, now)).reverse()
  const hasUpcoming = events?.some((event) => !isPastEvent(event, now))
  // Se calcula con el calendario completo para que una búsqueda no cambie cuál es el próximo evento.
  const highlighted = highlightedEvents(ordered ?? [], now)

  return (
    <section className="event-calendar" aria-labelledby="calendar-title">
      <PinnedHeading id="calendar-title" title="Eventos" action={canManage &&
        <IconButton icon="plus" label="Añadir evento" className="button-main" disabled={!events} onClick={() => setEditor({})} />} />
      <div className="setlist-search">
        <input type="search" aria-label="Buscar eventos" value={query} placeholder="Buscar por nombre o ubicación"
          onChange={(event) => setQuery(event.target.value)} />
      </div>
      {error ? (
        <div className="panel waiting">
          <p role="alert">{error}</p>
          <button type="button" className="button button-quiet" onClick={() => { setError(''); setAttempt((value) => value + 1) }}>Reintentar</button>
        </div>
      ) : !shown ? <p role="status" className="meta">Cargando eventos…</p> : (
        <>
          {upcoming.length > 0 ? (
            <ul className="event-list" aria-label="Próximos eventos">
              {upcoming.map((event) => (
                <EventCard key={event.id} event={event} highlight={highlighted.get(event.id)} onEdit={canManage ? setEditor : undefined}
                  accent={accents.get(event.id)} />
              ))}
            </ul>
          ) : !hasUpcoming && (
            <section className="event-empty" aria-labelledby="no-upcoming-title">
              <p className="event-feature-label">Próximo evento</p>
              <h2 id="no-upcoming-title">Aún no hay un próximo evento</h2>
            </section>
          )}
          {term && !shown.length && <p role="status" className="meta">No se encontraron eventos para esta búsqueda.</p>}
          <section className="event-history" aria-labelledby="past-events-title">
            <h2 id="past-events-title">Eventos pasados</h2>
            {past.length > 0 ? (
              <ul className="event-list">
                {past.map((event) => (
                  <EventCard key={event.id} event={event} onEdit={canManage ? setEditor : undefined}
                    accent={accents.get(event.id)} />
                ))}
              </ul>
            ) : !term && <p className="meta">Todavía no hay eventos pasados.</p>}
          </section>
        </>
      )}
      {canManage && editor && <EventForm original={editor.id ? editor : undefined} onClose={() => setEditor(null)}
        onSave={save} onDelete={remove} />}
    </section>
  )
}
