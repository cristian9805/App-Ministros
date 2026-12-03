const fastRetry = 500
const fastAttemptCount = 5
const steadyRetry = 3_000
const openingLimit = 5_000
const silenceLimit = 40_000

export function openLiveConnection({ onSnapshot, onDisconnect, listeners }, {
  network = window,
  createSource = () => new EventSource('/api/events'),
} = {}) {
  let source = null
  let retryTimer
  let silenceTimer
  let recoveryAttempts = 0
  let nextAttemptAt = 0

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
    const delay = recoveryAttempts ? nextAttemptAt - Date.now() : fastRetry
    if (delay > 0) retryTimer = setTimeout(connectForRecovery, delay)
    else connectForRecovery()
  }

  function connectForRecovery() {
    recoveryAttempts++
    const interval = recoveryAttempts < fastAttemptCount ? fastRetry : steadyRetry
    nextAttemptAt = Date.now() + interval
    connect(recoveryAttempts <= fastAttemptCount ? fastRetry : steadyRetry)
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

    function current(handle) {
      return (event) => {
        if (source === connection) handle(event)
      }
    }

    connection.onerror = current(retry)
    connection.onmessage = current((event) => {
      recoveryAttempts = 0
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
    recoveryAttempts = 0
    connectForRecovery()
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
