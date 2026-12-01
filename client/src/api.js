async function requestJson(url, options) {
  // Conserva el estado HTTP para distinguir sesión vencida, errores de validación y conflictos.
  const response = await fetch(url, options)
  if (response.status === 204) return null
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const error = new Error(data?.error ?? 'No se pudo comunicar con el servidor.')
    error.status = response.status
    throw error
  }
  return data
}

function post(url, body = {}, signal) {
  return requestJson(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
}

export function getSession(signal) {
  return requestJson('/api/session', { signal })
}

export function getChatMessages(cursor, signal) {
  const query = new URLSearchParams(cursor)
  return requestJson('/api/chat?' + query, { signal })
}

export function sendChatMessage(text, clientId) {
  return post('/api/chat', { text, clientId })
}

export function login(username, password) {
  return post('/api/login', { username, password })
}

export function logout() {
  return post('/api/logout')
}

export function sendAction(action, body, signal) {
  return post(`/api/service/${action}`, body, signal)
}

export function getSong(id, signal) {
  return requestJson(`/api/repertoire/songs/${id}`, { signal })
}

export function getSongDetails(id, signal) {
  return requestJson('/api/service/songs/' + encodeURIComponent(id), { signal })
}

export function getEventSetlist(eventId, signal) {
  return requestJson('/api/calendar/' + encodeURIComponent(eventId) + '/setlist', { signal })
}

export function saveEventSetlist(eventId, data) {
  return post('/api/calendar/' + encodeURIComponent(eventId) + '/setlist', data)
}

export function getEventSong(eventId, songId, signal) {
  return requestJson('/api/calendar/' + encodeURIComponent(eventId) + '/songs/' + encodeURIComponent(songId), { signal })
}

export function saveSong(id, song) {
  return post(`/api/repertoire/songs/${id}`, song)
}

export function importSongDocument(file, format) {
  return requestJson(`/api/repertoire/import?format=${format}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  })
}

export function saveImportedSong(importId, song) {
  return post(`/api/repertoire/imports/${importId}`, song)
}

export function previewSong(song) {
  return post('/api/repertoire/preview', song)
}

export function saveSetlist(setlist) {
  return post('/api/repertoire/setlist', setlist)
}

export function getCalendar(signal) {
  return requestJson('/api/calendar', { signal })
}

export function createCalendarEvent(event) {
  return post('/api/calendar', event)
}

export function updateCalendarEvent(id, event) {
  return post('/api/calendar/' + id, event)
}

export function deleteCalendarEvent(id, revision) {
  return post('/api/calendar/' + id + '/delete', { revision })
}

