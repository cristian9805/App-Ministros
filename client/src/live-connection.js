// Canal de eventos del servidor (SSE) con reconexión propia. EventSource no detecta un canal que quedó abierto
// sin responder, algo habitual cuando el teléfono se bloquea o cambia de red.

// Plazos en milisegundos: entre reintentos, para la primera respuesta y sin recibir ninguna señal.
const retryInterval = 2_500
const openingLimit = 5_000
const silenceLimit = 40_000
// El servidor envía una señal cada 15 segundos. Más silencio indica que el teléfono suspendió el canal.
const resumeLimit = 20_000

// Devuelve una función que cierra el canal. El segundo argumento permite simular la red en las pruebas.
export function openLiveConnection({ onSnapshot, onDisconnect, listeners }, {
  network = window,
  page = globalThis.document,
  createSource = () => new EventSource('/api/events'),
} = {}) {
  let source = null
  let retryTimer
  let silenceTimer
  let nextAttemptAt = null
  let lastEventAt = 0

  function closeSource() {
    clearTimeout(silenceTimer)
    const previous = source
    source = null
    previous?.close()
  }

  function offline() {
    clearTimeout(retryTimer)
    closeSource()
    onDisconnect(false)
  }

  // Cierra el canal actual y abre otro cuando se cumple el intervalo desde el último intento.
  function retry() {
    closeSource()
    const hasNetwork = network.navigator.onLine !== false
    onDisconnect(hasNetwork)
    if (!hasNetwork) return
    const delay = nextAttemptAt === null ? retryInterval : nextAttemptAt - Date.now()
    if (delay > 0) retryTimer = setTimeout(connectForRecovery, delay)
    else connectForRecovery()
  }

  function connectForRecovery() {
    nextAttemptAt = Date.now() + retryInterval
    connect(retryInterval)
  }

  function watch(limit) {
    clearTimeout(silenceTimer)
    silenceTimer = setTimeout(retry, limit)
  }

  function connect(responseLimit = openingLimit) {
    clearTimeout(retryTimer)
    if (network.navigator.onLine === false) return
    closeSource()
    const connection = createSource()
    source = connection
    let watchHeartbeat = false
    let receivedSnapshot = false
    watch(responseLimit)

    // Ignora los eventos de un canal que ya fue reemplazado.
    function current(handle) {
      return (event) => {
        if (source !== connection) return
        lastEventAt = Date.now()
        handle(event)
      }
    }

    connection.onerror = current(retry)
    connection.onmessage = current((event) => {
      nextAttemptAt = null
      receivedSnapshot = true
      // Los servidores anteriores solo enviaban comentarios de mantenimiento invisibles al cliente.
      if (watchHeartbeat) watch(silenceLimit)
      else clearTimeout(silenceTimer)
      onSnapshot(event)
    })
    connection.addEventListener('heartbeat', current(() => {
      watchHeartbeat = true
      if (receivedSnapshot) watch(silenceLimit)
    }))
    for (const [event, handle] of Object.entries(listeners)) connection.addEventListener(event, current(handle))
  }

  // Con la pantalla apagada los temporizadores se detienen. Al volver, comprueba el canal sin esperar.
  function resume() {
    if (page.visibilityState === 'visible' && Date.now() - lastEventAt > resumeLimit) connectForRecovery()
  }

  page?.addEventListener('visibilitychange', resume)
  network.addEventListener('offline', offline)
  network.addEventListener('online', connectForRecovery)
  connect()
  return () => {
    page?.removeEventListener('visibilitychange', resume)
    network.removeEventListener('offline', offline)
    network.removeEventListener('online', connectForRecovery)
    clearTimeout(retryTimer)
    closeSource()
  }
}
