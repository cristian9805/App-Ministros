self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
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
