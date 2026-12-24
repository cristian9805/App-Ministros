// Pantalla de arranque. También pide el permiso de notificaciones en la app instalada.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import BrandMark from './BrandMark.jsx'
import { motionAllowed } from './motion.js'

const flightMs = 700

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

export default function StartupScreen({ leaving, onLeft, needsPermission, onPermissionDecision }) {
  const mark = useRef(null)
  const automaticRequest = useRef(null)
  const decisionHandled = useRef(false)
  const [requesting, setRequesting] = useState(false)
  const [showPermissionButton, setShowPermissionButton] = useState(false)
  const [permissionMessage, setPermissionMessage] = useState('')

  const handleDecision = useCallback((decision) => {
    if (decision !== 'granted' && decision !== 'denied') return false
    if (!decisionHandled.current) {
      decisionHandled.current = true
      onPermissionDecision(decision)
    }
    return true
  }, [onPermissionDecision])

  useEffect(() => {
    if (!needsPermission) return
    let active = true
    // El botón solo es necesario si el aviso automático termina sin una decisión.
    automaticRequest.current ??= Promise.resolve().then(() => Notification.requestPermission())
    automaticRequest.current.then((decision) => {
      if (!active) return
      if (decision === 'denied' && Notification.permission === 'default') setShowPermissionButton(true)
      else if (!handleDecision(decision)) setShowPermissionButton(true)
    }, () => {
      if (!active) return
      setShowPermissionButton(true)
    })
    return () => {
      active = false
    }
  }, [handleDecision, needsPermission])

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

  async function requestNotifications() {
    if (requesting) return
    setRequesting(true)
    setPermissionMessage('')
    try {
      const decision = await Notification.requestPermission()
      if (!handleDecision(decision)) setPermissionMessage('Vuelve a abrir el aviso y elige si quieres recibir notificaciones.')
    } catch {
      setPermissionMessage('No se pudo abrir el permiso. Intenta de nuevo.')
    } finally {
      setRequesting(false)
    }
  }

  return (
    <main className="startup-screen" aria-label="Ministros" data-leaving={leaving || undefined} inert={leaving}>
      <div className="startup-content">
        <div className="startup-emblem"><BrandMark ref={mark} className="startup-mark" /></div>
        <h1>Ministros</h1>
        <div className="startup-indicator" aria-hidden="true"><span /></div>
        {needsPermission ? (
          <>
            {showPermissionButton && <button type="button" className="button button-main" disabled={requesting} onClick={requestNotifications}>
              Activar notificaciones
            </button>}
            <p role="status">{requesting || !showPermissionButton ? 'Esperando tu respuesta…' : permissionMessage}</p>
          </>
        ) : <p role="status">Iniciando…</p>}
      </div>
    </main>
  )
}
