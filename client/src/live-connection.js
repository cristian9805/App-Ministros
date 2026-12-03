const firstRetry = 1_000
const maximumRetry = 8_000
const openingLimit = 8_000
const silenceLimit = 40_000

export function openLiveConnection({ onSnapshot, onDisconnect, listeners }, {
  network = window,
  createSource = () => new EventSource('/api/events'),
} = {}) {
  let source = null
  let retryTimer
  let silenceTimer
  let retryDelay = firstRetry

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

  function retry() {
    closeSource()
    const hasNetwork = network.navigator.onLine !== false
    onDisconnect(hasNetwork)
    if (!hasNetwork) return
    retryTimer = setTimeout(connect, retryDelay)
    retryDelay = Math.min(retryDelay * 2, maximumRetry)
  }

  function watch(limit) {
    clearTimeout(silenceTimer)
    silenceTimer = setTimeout(retry, limit)
  }

  function connect() {
    clearTimeout(retryTimer)
    if (network.navigator.onLine === false) return
    closeSource()
    const connection = createSource()
    source = connection
    let watchHeartbeat = false
    let receivedSnapshot = false
    watch(openingLimit)

    function current(handle) {
      return (event) => {
        if (source === connection) handle(event)
      }
    }

    connection.onerror = current(retry)
    connection.onmessage = current((event) => {
      retryDelay = firstRetry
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

  function online() {
    retryDelay = firstRetry
    connect()
  }

  network.addEventListener('offline', offline)
  network.addEventListener('online', online)
  connect()
  return () => {
    network.removeEventListener('offline', offline)
    network.removeEventListener('online', online)
    clearTimeout(retryTimer)
    closeSource()
  }
}
