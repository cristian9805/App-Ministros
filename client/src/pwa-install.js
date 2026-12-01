const standalone = window.matchMedia('(display-mode: standalone)')
const listeners = new Set()
let installPrompt
let installed = false

function notify() {
  listeners.forEach((listener) => listener())
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault()
  installPrompt = event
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

export function isInstalled() {
  return installed || standalone.matches || navigator.standalone === true
}

export async function requestInstallation() {
  if (!installPrompt) return 'unavailable'
  const event = installPrompt
  installPrompt = undefined
  const result = (await event.prompt()) ?? (await event.userChoice)
  if (result.outcome === 'accepted') {
    installed = true
    notify()
  }
  return result.outcome
}
