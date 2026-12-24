// Instalación de la app en el dispositivo. Chrome y Edge avisan cuándo se puede instalar con un botón.
// Safari no lo permite y necesita los pasos de InstallSteps.jsx.

const standalone = window.matchMedia('(display-mode: standalone)')
const listeners = new Set()
// Cuentas que ya respondieron a la petición de avisos en este dispositivo, separadas por comas.
const notificationAnswerKey = 'ministros.notification-answer'
let installPrompt
let installed = false

function notify() {
  listeners.forEach((listener) => listener())
}

// Guarda el aviso del navegador para mostrarlo cuando la persona toque Instalar.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault()
  installPrompt = event
  notify()
})

window.addEventListener('appinstalled', () => {
  installed = true
  installPrompt = undefined
  notify()
})

standalone.addEventListener('change', notify)

export function subscribeToInstallation(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function isRunningInstalled() {
  return standalone.matches || navigator.standalone === true
}

export function canRequestInstallation() {
  return Boolean(installPrompt)
}

// Safari en iPad se identifica como Mac.
export const isAppleMobile = /iPad|iPhone|iPod/u.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export const isMobileDevice = isAppleMobile || /Android/u.test(navigator.userAgent)

export function isInstalled() {
  return installed || isRunningInstalled()
}

// Paso en que quedó la instalación tras el registro: pending o accepted. Null si no hay ninguna.
export function readInstallHandoff(userId) {
  if (isRunningInstalled()) return null
  try {
    return localStorage.getItem(`ministros.install-handoff.${userId}`)
  } catch {
    return null
  }
}

export function rememberInstallHandoff(userId, status) {
  if (isRunningInstalled()) return
  // Sigue pendiente aunque la persona cierre el navegador y vuelva a abrir el enlace.
  try {
    localStorage.setItem(`ministros.install-handoff.${userId}`, status)
  } catch {
    // La pantalla conserva el estado mientras permanezca abierta.
  }
}

export function clearInstallHandoff(userId) {
  try {
    localStorage.removeItem(`ministros.install-handoff.${userId}`)
  } catch {
    // Sin almacenamiento tampoco hay una decisión guardada.
  }
}

function readNotificationAnswers() {
  try {
    return localStorage.getItem(notificationAnswerKey)?.split(',') ?? []
  } catch {
    return []
  }
}

export function hasNotificationAnswer(userId) {
  return readNotificationAnswers().includes(String(userId))
}

export function rememberNotificationAnswer(userId) {
  try {
    localStorage.setItem(notificationAnswerKey, [...new Set([...readNotificationAnswers(), String(userId)])].join(','))
  } catch {
    // Sin almacenamiento, la petición se repite al volver a abrir la app.
  }
}

// Devuelve accepted, dismissed o unavailable. El navegador permite usar cada aviso una sola vez.
export async function requestInstallation() {
  if (!installPrompt) return 'unavailable'
  const event = installPrompt
  installPrompt = undefined
  const result = (await event.prompt()) ?? (await event.userChoice)
  if (result.outcome === 'accepted') installed = true
  notify()
  return result.outcome
}
