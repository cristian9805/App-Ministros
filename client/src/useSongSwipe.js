// Deslizar una canción hacia la izquierda descubre su acción a la derecha de la tarjeta.

import { useEffect, useRef, useState } from 'react'

const slop = 10
const openWidth = 76
const maxWidth = 100

// Deslizar nunca ejecuta la acción: la deja a la vista para tocarla.
export function useSongSwipe({ disabled }) {
  const gesture = useRef(null)
  const ignoreClick = useRef(false)
  // La fila conserva su acción con offset 0 mientras termina de cerrarse.
  const [swipe, setSwipe] = useState(null)
  const openId = swipe?.offset && !swipe.dragging ? swipe.id : null

  function close() {
    setSwipe((current) => current && { ...current, offset: 0, dragging: false })
  }

  useEffect(() => {
    if (!openId) return
    function closeOutside(event) {
      if (!event.target.closest?.('[data-swiped]')) close()
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [openId])

  function start(event, id) {
    ignoreClick.current = false
    if (disabled || !event.isPrimary || event.button !== 0 || event.target.closest('.setlist-grip, .setlist-swipe-action')) return
    gesture.current = { pointerId: event.pointerId, id, x: event.clientX, y: event.clientY,
      from: openId === id ? swipe.offset : 0, active: false, offset: 0 }
  }

  function follow(event) {
    const active = gesture.current
    if (active?.pointerId !== event.pointerId) return
    const distance = active.x - event.clientX
    if (!active.active) {
      const vertical = Math.abs(event.clientY - active.y)
      if (Math.max(Math.abs(distance), vertical) <= slop) return
      // El movimiento vertical desplaza la página y hacia la derecha solo se puede cerrar.
      if (vertical >= Math.abs(distance) || (distance < 0 && !active.from)) {
        gesture.current = null
        return
      }
      active.active = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    active.offset = Math.max(0, Math.min(maxWidth, active.from + distance))
    setSwipe({ id: active.id, offset: active.offset, dragging: true })
  }

  function finish(event) {
    const active = gesture.current
    if (active?.pointerId !== event.pointerId) return
    gesture.current = null
    if (!active.active) {
      // Tocar una tarjeta abierta la cierra sin mostrar la canción.
      if (active.from) {
        ignoreClick.current = true
        close()
      }
      return
    }
    ignoreClick.current = true
    if (event.type === 'pointerup' && active.offset >= openWidth / 2) setSwipe({ id: active.id, offset: openWidth, dragging: false })
    else close()
  }

  // El toque que termina el gesto no debe abrir la canción ni pulsar uno de sus botones.
  function filterClick(event) {
    if (!ignoreClick.current || event.detail === 0) return
    ignoreClick.current = false
    event.preventDefault()
    event.stopPropagation()
  }

  return { swipe, start, follow, finish, filterClick, close }
}
