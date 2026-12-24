// Pantalla de arranque. En la app instalada también pide activar las notificaciones y espera la respuesta.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import BrandMark from './BrandMark.jsx'
import { motionAllowed } from './motion.js'
import { isAppleMobile } from './pwa-install.js'
import { requestDeviceNotifications } from './useChatNotifications.js'

const flightMs = 700
// Algunos navegadores ocultan la pregunta y nunca responden. Después de este plazo se puede entrar sin esperar.
const permissionWaitMs = 10_000
// Deja leer la confirmación antes de entrar.
const confirmationMs = 1200

// El logo grande termina con el tamaño y la posición exactos del logo del encabezado.
function flyToHeader(mark, destination) {
  const from = mark.getBoundingClientRect()
  const to = destination.getBoundingClientRect()
  const x = to.left + to.width / 2 - from.left - from.width / 2
  const y = to.top + to.height / 2 - from.top - from.height / 2
  const options = { duration: flightMs, easing: 'cubic-bezier(.6, 0, .2, 1)', fill: 'forwards' }

  const flight = mark.animate([
    { transform: 'none' },
    { transform: `translate(${x}px, ${y}px) scale(${to.width / from.width})` },
  ], options)
  // Cada barra vuelve a su altura de reposo desde el punto del compás en que estaba.
  const bars = [...mark.children].map((bar) => bar.animate([
    { transform: getComputedStyle(bar).transform }, { transform: 'none' },
  ], options))
  const shadow = mark.animate([{}, { boxShadow: getComputedStyle(destination).boxShadow }], options)
  return [flight, shadow, ...bars]
}

// Safari solo muestra el aviso de permiso como respuesta a un toque. Chrome lo muestra sin él.
function firstPhase() {
  return isAppleMobile && Notification.permission === 'default' ? 'tap' : 'asking'
}

// Abre el aviso del sistema sin botones. Si hace falta un toque, vale en cualquier parte de la pantalla.
// Con el permiso ya concedido no hay aviso: suscribe el dispositivo y lo confirma.
// onDecision recibe true si la respuesta queda guardada y no hay que volver a preguntar.
function NotificationStep({ onDecision }) {
  const [phase, setPhase] = useState(firstPhase)
  const [message, setMessage] = useState('')
  const [canSkip, setCanSkip] = useState(false)
  const automaticRequest = useRef(false)

  const activate = useCallback(async () => {
    try {
      if ((await requestDeviceNotifications()) === 'granted') {
        setPhase('active')
        return
      }
      if (Notification.permission === 'denied') {
        onDecision(true)
        return
      }
      // Cerrar el aviso sin responder deja el permiso pendiente.
      setMessage('Elige Permitir para enterarte de los mensajes, eventos y canciones nuevas.')
    } catch {
      setMessage('No se pudieron activar las notificaciones.')
    }
    setPhase('tap')
    setCanSkip(true)
  }, [onDecision])

  useEffect(() => {
    if (phase !== 'asking' || automaticRequest.current) return
    automaticRequest.current = true
    activate()
  }, [activate, phase])

  useEffect(() => {
    if (phase !== 'asking') return
    const timer = setTimeout(() => {
      setPhase('tap')
      setCanSkip(true)
    }, permissionWaitMs)
    return () => clearTimeout(timer)
  }, [phase])

  useEffect(() => {
    if (phase !== 'active') return
    const timer = setTimeout(() => onDecision(true), confirmationMs)
    return () => clearTimeout(timer)
  }, [onDecision, phase])

  function requestFromTap() {
    // Safari exige pedirlo dentro del toque, así que el efecto no debe repetir la solicitud.
    automaticRequest.current = true
    setMessage('')
    setPhase('asking')
    activate()
  }

  // Seguir sin avisos cuenta como rechazo. Si el permiso existe pero falló la activación, se reintenta otro día.
  function skip() {
    onDecision(Notification.permission !== 'granted')
  }

  if (phase === 'active') return <p role="status">Notificaciones activadas</p>
  return (
    <>
      <p role="status">{message || 'Permite las notificaciones para enterarte de los mensajes, eventos y canciones nuevas.'}</p>
      {phase === 'tap' && <button type="button" className="startup-tap" onClick={requestFromTap}>
        {canSkip ? 'Toca la pantalla para intentar de nuevo' : 'Toca la pantalla para continuar'}
      </button>}
      {canSkip && <button type="button" className="login-link startup-skip" onClick={skip}>Continuar sin notificaciones</button>}
    </>
  )
}

export default function StartupScreen({ leaving, onLeft, needsPermission, onPermissionDecision }) {
  const mark = useRef(null)

  useLayoutEffect(() => {
    if (!leaving) return
    // El formulario de ingreso puede dejar la página desplazada en el teléfono.
    window.scrollTo(0, 0)
    const destination = document.querySelector('.topbar .brand-mark')
    if (!motionAllowed() || !mark.current?.animate || !destination) {
      onLeft()
      return
    }
    const animations = flyToHeader(mark.current, destination)
    animations[0].onfinish = onLeft
    return () => animations.forEach((animation) => animation.cancel())
  }, [leaving, onLeft])

  return (
    <main className="startup-screen" aria-label="Ministros" data-leaving={leaving || undefined} inert={leaving}>
      <div className="startup-content">
        <div className="startup-emblem"><BrandMark ref={mark} className="startup-mark" /></div>
        <h1>Ministros</h1>
        <div className="startup-indicator" aria-hidden="true"><span /></div>
        {needsPermission ? <NotificationStep onDecision={onPermissionDecision} /> : <p role="status">Iniciando…</p>}
      </div>
    </main>
  )
}
