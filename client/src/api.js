// Solicitudes a la API del servidor. Las rutas y sus permisos están descritos en server/README.md.
// Con error.status 401, cada pantalla cierra la sesión llamando a onSessionChange(null).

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

export function register(details) {
  return post('/api/register', details)
}

// cursor es uno de estos campos: before, after, unreadAfter o countAfter. Sin él llegan los últimos mensajes.
export function getChatMessages(cursor, signal) {
  const query = new URLSearchParams(cursor)
  return requestJson('/api/chat?' + query, { signal })
}

export function clearChatHistory(everyone) {
  return post('/api/chat/clear', { everyone })
}

// minutes es uno de los plazos de shared/chat-lifetime.js, o 0 para desactivar los mensajes temporales.
export function saveChatLifetime(minutes) {
  return post('/api/chat/lifetime', { minutes })
}

export function sendChatMessage(text, clientId, subscription) {
  return post('/api/chat', { text, clientId, subscription })
}

// action es edit, hide (eliminar para mí) o delete (eliminar para todos).
export function changeChatMessage(id, action, text) {
  return post(`/api/chat/messages/${id}/${action}`, { text })
}

export function getChatNotificationKey(signal) {
  return requestJson('/api/chat/notifications', { signal })
}

// settings.action es enable, reconcile, status o disable.
export function updateChatNotifications(settings, signal) {
  return post('/api/chat/notifications', settings, signal)
}

export function login(username, password) {
  return post('/api/login', { username, password })
}

export function logout() {
  return post('/api/logout')
}

export function getProfile(signal) {
  return requestJson('/api/profile', { signal })
}

export function saveProfilePhoto(photo) {
  return post('/api/profile', { photo })
}

export function getMembers(signal) {
  return requestJson('/api/members', { signal })
}

// action es update o delete. El servidor también admite access, position y password.
export function updateMember(action, id, details) {
  return post(`/api/members/${action}`, { id, ...details })
}

export function saveCountdownSeconds(seconds) {
  return post('/api/settings/countdown', { seconds })
}

// Muestra u oculta los botones de partes en la canción proyectada de todo el equipo.
export function saveSongParts(enabled) {
  return post('/api/settings/song-parts', { enabled })
}

// Cambia el parpadeo de la parte señalada. Lleva el estilo del tema oscuro y el del claro.
export function saveSongHighlight(highlight) {
  return post('/api/settings/song-highlight', highlight)
}

// Órdenes del servicio en vivo: start, join, song, countdown, cancel-countdown, tone, capo, reset-song, part y end.
export function sendAction(action, body, signal) {
  return post(`/api/service/${action}`, body, signal)
}

export function getSong(id, signal) {
  return requestJson(`/api/repertoire/songs/${id}`, { signal })
}

// Canción de la lista ya transpuesta. A diferencia de getSong, también la pueden pedir los músicos.
export function getSongDetails(id, signal, capo, tone) {
  const params = new URLSearchParams()
  if (capo != null) params.set('capo', capo)
  if (tone != null) params.set('tone', tone)
  const query = params.toString()
  return requestJson('/api/service/songs/' + encodeURIComponent(id) + (query ? '?' + query : ''), { signal })
}

export function saveSong(id, song) {
  return post(`/api/repertoire/songs/${id}`, song)
}

export function deleteSong(id) {
  return post(`/api/repertoire/songs/${id}/delete`)
}

export function importSongDocument(file, format) {
  return requestJson(`/api/repertoire/import?format=${format}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  })
}

// El editor crea el ID, de modo que repetir un guardado no duplica la canción.
export function saveNewSong(id, song) {
  return post(`/api/repertoire/imports/${id}`, song)
}

// rescan vuelve a buscar los acordes en el texto y devuelve la fuente corregida.
export function previewSong(song, rescan = false) {
  return post('/api/repertoire/preview', rescan ? { ...song, rescan } : song)
}

export function saveSetlist(setlist) {
  return post('/api/repertoire/setlist', setlist)
}

// Repertorio de hoy: { songId, included } agrega o quita una canción, y { songIds, revision } guarda el orden.
export function saveToday(today) {
  return post('/api/repertoire/today', today)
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

