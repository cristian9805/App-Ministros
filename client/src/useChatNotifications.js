// Notificaciones Web Push del dispositivo. El navegador guarda una suscripción y el servidor la asocia a la cuenta.

import { useEffect, useState } from 'react'
import { getChatNotificationKey, updateChatNotifications } from './api.js'
import { hasNotificationAnswer, isAppleMobile, isMobileDevice, isRunningInstalled } from './pwa-install.js'

const blockedHelp = isAppleMobile
  ? 'Las notificaciones están bloqueadas. Abre los ajustes del iPhone, toca Notificaciones, elige Ministros y permítelas. Luego vuelve aquí.'
  : isMobileDevice
    ? 'Las notificaciones están bloqueadas. Mantén presionado el icono de Ministros, toca Información de la app y permite las notificaciones. Luego vuelve aquí.'
    : 'Las notificaciones están bloqueadas. Permítelas para Ministros en los ajustes del navegador y vuelve aquí.'

function supportsChatNotifications() {
  return window.isSecureContext && 'serviceWorker' in navigator &&
    'PushManager' in window && 'Notification' in window
}

// Pide permiso si falta y crea la suscripción. La renueva si el servidor cambió su clave.
async function subscribeToNotifications(registration, publicKey) {
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error(permission === 'denied'
      ? blockedHelp
      : 'Autoriza las notificaciones para activarlas en este dispositivo.')
  }
  let subscription = await registration.pushManager.getSubscription()
  const previousKey = subscription?.options.applicationServerKey
  if (previousKey) {
    const encoded = btoa(String.fromCharCode(...new Uint8Array(previousKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    if (encoded !== publicKey) {
      await subscription.unsubscribe()
      subscription = null
    }
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey })
  return subscription
}

// La app instalada pide los avisos al arrancar una sola vez por cuenta y nunca si están bloqueados.
// Un permiso concedido también cuenta: en Android la app hereda el de Chrome y falta suscribir el dispositivo.
export function needsInstalledNotificationSetup(userId) {
  return isRunningInstalled() && supportsChatNotifications() &&
    Notification.permission !== 'denied' && !hasNotificationAnswer(userId)
}

// Pide el permiso y suscribe el dispositivo. Con el permiso pendiente, Safari exige llamarla desde un toque.
export async function requestDeviceNotifications() {
  if (!supportsChatNotifications()) return 'unsupported'
  const decision = await Notification.requestPermission()
  if (decision !== 'granted') return decision
  const { registration, publicKey } = await loadNotificationDevice()
  const subscription = await subscribeToNotifications(registration, publicKey)
  await updateChatNotifications({ action: 'enable', subscription: subscription.toJSON() })
  return decision
}

// Al ingresar, retira la suscripción de otra cuenta que usó este dispositivo y cierra los avisos de mensajes propios.
export async function reconcileChatNotifications(userId, signal) {
  if (!supportsChatNotifications()) return
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  if (signal.aborted || !subscription) return
  await updateChatNotifications({ action: 'reconcile', subscription: subscription.toJSON() }, signal)
  if (signal.aborted) return
  const tag = `ministros-chat:${userId}`
  const notices = await (registration.getNotifications?.({ tag }).catch(() => []) ?? [])
  if (!signal.aborted) {
    for (const notice of notices) {
      if (notice.tag === tag) notice.close()
    }
  }
}

async function loadNotificationDevice(signal) {
  const [registration, { publicKey }] = await Promise.all([
    navigator.serviceWorker.getRegistration(),
    getChatNotificationKey(signal),
  ])
  if (!registration) throw new Error('Recarga la aplicación para preparar las notificaciones.')
  const ready = registration.active ? registration : await navigator.serviceWorker.ready
  return { registration: ready, publicKey }
}

// Identifica el dispositivo al enviar un mensaje para que quien escribe no reciba su propio aviso.
export async function getChatSendingSubscription() {
  if (!supportsChatNotifications()) return null
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    const subscription = await registration?.pushManager.getSubscription()
    return subscription?.toJSON() ?? null
  } catch {
    // Sin acceso a Push, el chat sigue permitiendo enviar mensajes.
    return null
  }
}

// Estado del interruptor de Ajustes.
export function useChatNotifications(onSessionChange) {
  const [device, setDevice] = useState(null)
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const supported = supportsChatNotifications()

  useEffect(() => {
    if (!supported) return
    const controller = new AbortController()

    async function load() {
      const device = await loadNotificationDevice(controller.signal)
      const subscription = await device.registration.pushManager.getSubscription()
      const status = subscription ? await updateChatNotifications({ action: 'status', endpoint: subscription.endpoint }, controller.signal) : null
      if (controller.signal.aborted) return
      setDevice(device)
      setEnabled(Notification.permission === 'granted' && Boolean(status?.enabled))
    }

    load().catch((error) => {
      if (controller.signal.aborted) return
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    })
    return () => controller.abort()
  }, [attempt, onSessionChange, supported])

  async function toggle() {
    if (!device || busy) return
    setBusy(true)
    setError('')
    const { registration, publicKey } = device
    try {
      if (enabled) {
        const subscription = await registration.pushManager.getSubscription()
        if (subscription) {
          await updateChatNotifications({ action: 'disable', endpoint: subscription.endpoint })
          await subscription.unsubscribe().catch(() => {})
        }
        setEnabled(false)
        const notices = await (registration.getNotifications?.().catch(() => []) ?? [])
        for (const notice of notices) notice.close()
        return
      }
      const subscription = await subscribeToNotifications(registration, publicKey)
      await updateChatNotifications({ action: 'enable', subscription: subscription.toJSON() })
      setEnabled(true)
    } catch (error) {
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  return { supported, device, enabled, busy, error, toggle, retry() {
    setError('')
    setAttempt((value) => value + 1)
  } }
}
