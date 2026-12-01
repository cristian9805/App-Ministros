self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

const chatTag = 'ministros-chat'
const memberTag = 'ministros-member'
let pendingChatNotification = Promise.resolve()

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

  await self.registration.showNotification(previews[0].author, {
    body: previews.map(({ author, body }) => author === previews[0].author ? body : `${author}: ${body}`).join('\n'),
    icon: '/icons/ministros-192.png',
    badge: '/icons/ministros-notification.png',
    tag,
    renotify: true,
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
    event.waitUntil(self.registration.showNotification('Nuevo miembro en Ministros', {
      body: `${message.name} se unió como ${message.position}.`,
      icon: '/icons/ministros-192.png',
      badge: '/icons/ministros-notification.png',
      tag: memberTag,
      renotify: true,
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
  const { tag } = event.notification
  const view = tag === memberTag ? 'members' : tag === chatTag || tag.startsWith(chatTag + ':') ? 'chat' : null
  if (!view) return
  event.notification.close()
  event.waitUntil((async () => {
    const target = new URL('/?view=' + view, self.location.origin).href
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      const url = new URL(client.url)
      if (url.origin !== self.location.origin || !['/', '/index.html'].includes(url.pathname)) continue
      const chat = await client.navigate(target).catch(() => null)
      if (chat) return chat.focus()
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
