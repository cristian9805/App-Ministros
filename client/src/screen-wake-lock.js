// Mantiene la pantalla encendida hasta llamar a la función que devuelve.
// El sistema libera el bloqueo al ocultar la app, por eso se solicita de nuevo al volver.
export function keepScreenAwake() {
  const wakeLock = navigator.wakeLock
  if (!wakeLock) return

  let sentinel
  let pending = false
  let stopped = false

  async function acquire() {
    if (document.visibilityState !== 'visible' || pending || (sentinel && !sentinel.released)) return

    pending = true
    try {
      const lock = await wakeLock.request('screen')
      // La solicitud puede completarse cuando el músico ya salió del visor.
      if (stopped || document.visibilityState !== 'visible') await lock.release()
      else sentinel = lock
    } catch {
      // El navegador puede denegar el bloqueo según el estado del dispositivo.
    } finally {
      pending = false
    }
  }

  document.addEventListener('visibilitychange', acquire)
  acquire()

  return () => {
    stopped = true
    document.removeEventListener('visibilitychange', acquire)
    if (sentinel && !sentinel.released) sentinel.release().catch(() => {})
  }
}
