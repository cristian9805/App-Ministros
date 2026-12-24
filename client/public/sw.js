// Service worker: permite instalar la app, muestra las notificaciones y abre la vista que corresponde al tocarlas.
// No guarda la app para usarla sin conexión. Solo muestra una página de aviso si el servidor no responde.

// Una versión nueva reemplaza a la anterior sin esperar a que se cierren las ventanas.
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

const chatTag = 'ministros-chat'
const memberTag = 'ministros-member'
const eventTag = 'ministros-event'
const songTag = 'ministros-song'
// Vista que abre cada aviso. Después de los dos puntos, la etiqueta identifica al autor, el evento o la canción.
const noticeViews = new Map([[chatTag, 'chat'], [memberTag, 'members'], [eventTag, 'events'], [songTag, 'list']])
let pendingChatNotification = Promise.resolve()

function showNotice(title, options) {
  return self.registration.showNotification(title, {
    icon: '/icons/ministros-192.png',
    badge: '/icons/ministros-notification.png',
    renotify: true,
    ...options,
  })
}

// Agrupa hasta tres mensajes recientes de la misma persona en un solo aviso.
async function showChatNotification(message) {
  const tag = message.authorId ? `${chatTag}:${message.authorId}` : chatTag
  const [previous] = await (self.registration.getNotifications?.({ tag }).catch(() => []) ?? [])
  const latest = {
    id: message.id,
    author: message.author || 'Ministros',
    body: message.body?.replace(/\s+/gu, ' ').trim() || 'Nuevo mensaje en el chat',
  }
  const previews = [latest, ...(previous?.data?.previews ?? []).filter(({ id }) => id !== latest.id)]
    .sort((a, b) => (b.id ?? 0) - (a.id ?? 0))
    .slice(0, 3)

  await showNotice(previews[0].author, {
    body: previews.map(({ author, body }) => author === previews[0].author ? body : `${author}: ${body}`).join('\n'),
    tag,
    data: { previews },
  })
}

self.addEventListener('push', (event) => {
  let message
  try {
    message = event.data?.json()
  } catch {
    return
  }
  if (message?.type === 'member') {
    event.waitUntil(showNotice('Nuevo miembro en Ministros', {
      body: `${message.name} se unió como ${message.position}.`,
      tag: memberTag,
    }))
    return
  }
  if (message?.type === 'event') {
    event.waitUntil(showNotice(`Nuevo evento: ${message.name}`, {
      body: `${message.date}\n${message.location}`,
      tag: `${eventTag}:${message.id}`,
    }))
    return
  }
  if (message?.type === 'song') {
    event.waitUntil(showNotice('Nueva canción en Ministros', {
      body: [message.title, message.artist].filter(Boolean).join(' · '),
      tag: `${songTag}:${message.id}`,
    }))
    return
  }
  if (message?.type !== 'chat') return
  // Los avisos simultáneos deben leer la versión que dejó el envío anterior.
  const update = pendingChatNotification.then(() => showChatNotification(message))
  pendingChatNotification = update.catch(() => {})
  event.waitUntil(update)
})

self.addEventListener('notificationclick', (event) => {
  const view = noticeViews.get(event.notification.tag.split(':')[0])
  if (!view) return
  event.notification.close()
  event.waitUntil((async () => {
    const target = new URL('/?view=' + view, self.location.origin).href
    // Reutiliza una ventana abierta de Ministros antes de abrir otra.
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      const url = new URL(client.url)
      if (url.origin !== self.location.origin || !['/', '/index.html'].includes(url.pathname)) continue
      const opened = await client.navigate(target).catch(() => null)
      if (opened) return opened.focus()
    }
    return self.clients.openWindow(target)
  })())
})

self.addEventListener('fetch', (event) => {
  // Solo la navegación principal tiene una página de respaldo si el servidor está desconectado.
  const { request } = event
  if (request.mode !== 'navigate' || request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin || !['/', '/index.html'].includes(url.pathname)) return

  event.respondWith(fetch(request).catch(() => new Response(
    '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ministros</title><h1>No se pudo abrir Ministros</h1><p>Comprueba que tienes conexión y que el servidor del director está encendido.</p><p><a href="/">Reintentar</a></p></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  )))
})
