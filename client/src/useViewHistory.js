// Vista abierta y botón Atrás. Los avisos abren una vista concreta con el parámetro ?view= de la dirección.

import { useCallback, useEffect, useRef, useState } from 'react'
import { changePage } from './page-transition.js'

const views = new Set(['home', 'list', 'events', 'chat', 'chords', 'settings', 'members'])

function initialView() {
  const requested = new URLSearchParams(window.location.search).get('view')
  if (views.has(requested)) return requested
  // Al recargar se conserva la vista abierta.
  return views.has(window.history.state?.view) ? window.history.state.view : 'home'
}

function plainUrl() {
  const url = new URL(window.location.href)
  url.searchParams.delete('view')
  return url
}

// Equivale a tocar Atrás dentro de la ventana: cada diálogo decide si se cierra o pide confirmación.
function cancelTopDialog() {
  const dialog = [...document.querySelectorAll('dialog[open]')].at(-1)
  dialog?.dispatchEvent(new Event('cancel', { cancelable: true }))
  return Boolean(dialog)
}

// Inicio es la base del historial y las demás vistas comparten una sola entrada encima.
// Así, Atrás en Android o deslizar desde el borde en iPhone vuelve a Inicio antes de salir de la app.
export function useViewHistory() {
  const [view, setView] = useState(initialView)
  const current = useRef(view)

  const show = useCallback((next, animated = true) => {
    const from = current.current
    current.current = next
    function update() {
      setView(next)
      window.scrollTo(0, 0)
    }
    if (animated) changePage(from, next, update)
    else update()
  }, [])

  useEffect(() => {
    const { history } = window
    // Un aviso abre la app directamente en otra vista. Coloca Inicio debajo.
    if (current.current !== 'home' && !history.state?.view) {
      const url = window.location.href
      history.replaceState(null, '', plainUrl())
      history.pushState({ view: current.current }, '', url)
    }

    function goBack(event) {
      const next = history.state?.view ?? 'home'
      if (next === current.current) return
      if (cancelTopDialog()) history.pushState({ view: current.current }, '')
      // El gesto de volver del iPhone ya desliza la página.
      else show(next, !event.hasUAVisualTransition)
    }

    window.addEventListener('popstate', goBack)
    return () => window.removeEventListener('popstate', goBack)
  }, [show])

  const navigate = useCallback((next) => {
    const { history } = window
    show(next)
    if (next === 'home') {
      if (history.state?.view) history.back()
    } else {
      history[history.state?.view ? 'replaceState' : 'pushState']({ view: next }, '', plainUrl())
    }
  }, [show])

  return [view, navigate]
}
