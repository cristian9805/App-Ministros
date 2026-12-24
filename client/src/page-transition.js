// Deslizamiento entre vistas. La salida y la entrada están en App.css, junto a ::view-transition.

import { flushSync } from 'react-dom'
import { motionAllowed } from './motion.js'
import { quickNavIndex } from './navigation.js'

// Los navegadores sin esta función usan la animación breve de App.jsx.
export const pagesSlide = typeof document.startViewTransition === 'function'

let latest

// Ajustes y Miembros no están en la barra inferior: aparecen desde abajo en lugar de entrar por un lado.
function pageDirection(from, to) {
  const fromIndex = quickNavIndex(from)
  const toIndex = quickNavIndex(to)
  if (fromIndex < 0 || toIndex < 0) return 'rise'
  return toIndex > fromIndex ? 'next' : 'previous'
}

// update cambia la vista. El navegador conserva una imagen de la anterior para que las dos se vean a la vez.
export function changePage(from, to, update) {
  if (from === to || !pagesSlide || !motionAllowed() || document.hidden) {
    update()
    return
  }
  const root = document.documentElement
  const pageTop = () => document.querySelector('.layout')?.getBoundingClientRect().top ?? 0
  root.dataset.pageMotion = pageDirection(from, to)

  const transition = document.startViewTransition(() => {
    const top = pageTop()
    flushSync(update)
    // La vista nueva empieza arriba. La anterior sale desde el punto donde estaba desplazada.
    root.style.setProperty('--page-shift', `${top - pageTop()}px`)
  })
  latest = transition
  // Otro toque durante el deslizamiento lo interrumpe y continúa con la vista más reciente.
  transition.ready.catch(() => {})
  transition.finished.finally(() => {
    if (latest !== transition) return
    delete root.dataset.pageMotion
    root.style.removeProperty('--page-shift')
  })
}
