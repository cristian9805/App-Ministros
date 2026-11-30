import { useEffect, useRef, useState } from 'react'
import { createCalendarEvent, deleteCalendarEvent, getCalendar, getCalendarReminders, updateCalendarEvent } from './api.js'
import { detectCalendarPlatform, googleCalendarUrl, openCalendarFile } from './calendar-export.js'
import { eventCoverAccept, eventCoverLimit, prepareEventCover } from './event-cover.js'
import IconButton from './IconButton.jsx'
import './EventCalendar.css'

const reminderOptions = new Map([[15, '15 minutos antes'], [30, '30 minutos antes'],
  [60, '1 hora antes'], [1440, '1 día antes']])
const eventDate = new Intl.DateTimeFormat('es-CR', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Costa_Rica',
})
const calendarPlatform = detectCalendarPlatform(globalThis.navigator)

function searchable(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function EventForm({ musicians, original, onClose, onSave, onDelete }) {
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

  async function remove() {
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
    const fields = new FormData(event.currentTarget)
    const cover = fields.get('cover')
    if (cover.size > eventCoverLimit) {
      setError('El archivo original supera el límite de 20 MB.')
      return
    }
    setPending(true)
    setError('')
    try {
      await onSave({
        name: fields.get('name'), location: fields.get('location'),
        date: fields.get('date'), time: fields.get('time'),
        participantIds: fields.getAll('participant'),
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
    <dialog className="song-editor event-editor" ref={dialog} aria-labelledby="event-editor-title" onCancel={(event) => {
      event.preventDefault()
      if (pending) return
      if (confirming) cancelDelete()
      else onClose()
    }}>
      <div className="panel-header">
        <h2 id="event-editor-title">{original ? 'Editar evento' : 'Crear evento'}</h2>
        <button type="button" className="button button-quiet" onClick={onClose} disabled={pending}>Cerrar</button>
      </div>
      <form className="editor-form" onSubmit={submit} hidden={confirming}>
        <fieldset disabled={pending || confirming}>
          <label>Nombre del evento<input name="name" defaultValue={original?.name} maxLength={120} required /></label>
          <label>Ubicación<input name="location" defaultValue={original?.location} maxLength={180} required /></label>
          <label>Foto de portada <span className="meta">JPG, PNG, WebP, HEIC, HEIF o AVIF · Hasta 20 MB</span>
            <input type="file" name="cover" accept={eventCoverAccept} />
          </label>
          <div className="editor-tone">
            <label>Fecha<input type="date" name="date" defaultValue={startsAt.slice(0, 10)} required /></label>
            <label>Hora<input type="time" name="time" defaultValue={startsAt.slice(11, 16)} required /></label>
          </div>
          <p className="meta">Hora de Costa Rica.</p>
          <fieldset className="event-options">
            <legend>Participantes</legend>
            {musicians.map(({ id, name }) => (
              <label key={id}><input type="checkbox" name="participant" value={id} defaultChecked={original?.participantIds.includes(id)} />{name}</label>
            ))}
          </fieldset>
          <fieldset className="event-options">
            <legend>Recordatorios</legend>
            <p className="meta">Los participantes los verán al abrir la app.</p>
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
          <p>¿Quieres eliminar «{original.name}»? Se quitará de Ministros para todos los participantes.</p>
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

function EventCard({ event, musicians, featured = false, onEdit, accent }) {
  const participants = musicians?.filter(({ id }) => event.participantIds.includes(id))
  const reminderLabels = event.reminderMinutes.map((minutes) => reminderOptions.get(minutes)).join(', ')
  return (
    <li className={featured ? 'panel event-card event-card-featured' : 'panel event-card'} style={{ '--event-accent': accent }}>
      {event.hasCover && (
        <img className="event-cover" src={event.coverPreview ?? '/api/calendar/' + event.id + '/cover'} alt=""
          loading={featured ? 'eager' : 'lazy'} decoding="async" />
      )}
      <div className="event-card-content">
        {featured && <p className="event-feature-label">Próximo evento</p>}
        <div className="event-card-title">
          <h2>{event.name}</h2>
          {musicians && <IconButton icon="edit" label={'Editar ' + event.name} onClick={() => onEdit(event)} />}
        </div>
        <time dateTime={new Date(event.startsAt).toISOString()}>{eventDate.format(event.startsAt)}</time>
        <p className="meta">{event.location}</p>
        {participants?.length > 0 && <p className="meta">{participants.map(({ name }) => name).join(', ')}</p>}
        {reminderLabels && <p className="meta">Recordatorios · {reminderLabels}</p>}
        <CalendarAction event={event} reminderLabels={reminderLabels} />
      </div>
    </li>
  )
}

export default function EventCalendar({ musicians, onSessionChange }) {
  const [events, setEvents] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState(null)
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    getCalendar(controller.signal).then(setEvents).catch((error) => {
      if (controller.signal.aborted) return
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    })
    return () => controller.abort()
  }, [attempt, onSessionChange])

  async function save(event) {
    try {
      const saved = editor.id
        ? await updateCalendarEvent(editor.id, { ...event, revision: editor.revision })
        : await createCalendarEvent(event)
      setEvents((previous) => editor.id
        ? previous.map((item) => item.id === saved.id ? saved : item)
        : [...previous, saved])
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

  const term = searchable(query.trim())
  // El filtro por texto se aplica a las dos listas. El estado vacío depende del calendario completo.
  const shown = events?.filter((event) => searchable(event.name + ' ' + event.location).includes(term))
    .sort((a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id))
  const upcoming = shown?.filter((event) => event.startsAt >= now)
  const past = shown?.filter((event) => event.startsAt < now).reverse()
  const hasUpcoming = events?.some((event) => event.startsAt >= now)
  // Asigna colores antes de filtrar para que el buscador no cambie el color de las tarjetas.
  const accents = new Map((events ?? []).map(({ id }) => id).sort().map((id, index) =>
    [id, 'hsl(' + ((45 + index * 137.508) % 360) + ' 66% 71%)']))

  return (
    <section className="event-calendar" aria-labelledby="calendar-title">
      <header className="event-header">
        <h1 id="calendar-title">Eventos</h1>
        {musicians && hasUpcoming && (
          <button type="button" className="button button-main" onClick={() => setEditor({})}>Crear evento</button>
        )}
      </header>
      <div className="setlist-search event-search">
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
              {upcoming.map((event, index) => (
                <EventCard key={event.id} event={event} musicians={musicians} featured={index === 0} onEdit={setEditor}
                  accent={accents.get(event.id)} />
              ))}
            </ul>
          ) : !hasUpcoming && (
            <section className="event-empty" aria-labelledby="no-upcoming-title">
              <p className="event-feature-label">Próximo evento</p>
              <h2 id="no-upcoming-title">Aún no hay un próximo evento</h2>
              {musicians && <button type="button" className="button button-main" onClick={() => setEditor({})}>Crear evento</button>}
            </section>
          )}
          {term && !shown.length && <p role="status" className="meta">No se encontraron eventos para esta búsqueda.</p>}
          <section className="event-history" aria-labelledby="past-events-title">
            <h2 id="past-events-title">Eventos pasados</h2>
            {past.length > 0 ? (
              <ul className="event-list">
                {past.map((event) => (
                  <EventCard key={event.id} event={event} musicians={musicians} onEdit={setEditor} accent={accents.get(event.id)} />
                ))}
              </ul>
            ) : !term && <p className="meta">Todavía no hay eventos pasados.</p>}
          </section>
        </>
      )}
      {editor && <EventForm musicians={musicians} original={editor.id ? editor : undefined} onClose={() => setEditor(null)}
        onSave={save} onDelete={remove} />}
    </section>
  )
}

export function EventReminders() {
  const [reminders, setReminders] = useState([])

  useEffect(() => {
    const controller = new AbortController()
    let timer
    async function refresh() {
      // Programa la siguiente consulta después de la actual para que nunca se superpongan.
      try {
        const next = await getCalendarReminders(controller.signal)
        if (!controller.signal.aborted) setReminders(next)
      } catch {
        if (!controller.signal.aborted) setReminders([])
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 30_000)
      }
    }
    refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [])

  return (
    <div aria-live="polite" className="event-reminders">
      {reminders.map(({ id, name, startsAt, minutes }) => (
        <p key={id} className="panel event-reminder">
          <strong>Recordatorio · {name}</strong>
          <span className="meta">{eventDate.format(startsAt)} · {reminderOptions.get(minutes)}</span>
        </p>
      ))}
    </div>
  )
}
