// Reordena la lista del servicio con el dedo o el ratón.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { motionAllowed } from './motion.js'

// Durante el gesto solo se desplazan las filas. El orden cambia al soltar, con una llamada a move.
export function useSetlistDrag({ revision, disabled, move }) {
  const list = useRef(null)
  const gesture = useRef(null)
  const drop = useRef(null)
  const settle = useRef(null)
  const [drag, setDrag] = useState(null)

  useEffect(() => () => cancelAnimationFrame(gesture.current?.frame), [])

  useLayoutEffect(() => {
    if (drag || !drop.current) return
    const { row, top } = drop.current
    drop.current = null
    if (!row.isConnected || !motionAllowed()) return

    // La fila conserva su identidad cuando React aplica el nuevo orden.
    const distance = top - row.getBoundingClientRect().top
    const bounce = Math.max(-5, Math.min(5, distance * -.13))
    settle.current = row.animate?.([
      { transform: `translateY(${distance}px) scale(1.018)` },
      { transform: `translateY(${bounce}px) scale(1.008, .96)`, offset: .6, easing: 'ease-out' },
      { transform: 'scale(.997, 1.012)', offset: .82, easing: 'ease-out' },
      { transform: 'none' },
    ], { duration: 300, easing: 'ease-out' })
    return () => settle.current?.cancel()
  }, [drag])

  function start(event, index) {
    if (disabled || gesture.current || !event.isPrimary || event.button !== 0) return
    settle.current?.cancel()
    const rows = Array.from(list.current.children, (row) => row.getBoundingClientRect())
    const row = rows[index]
    if (!row) return
    // Las filas desplazadas dejan espacio tanto para la tarjeta como para su separación.
    const slotHeight = row.height + (Number.parseFloat(getComputedStyle(list.current).rowGap) || 0)
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = {
      pointerId: event.pointerId, revision, index, target: index, rows, height: row.height, slotHeight,
      scroll: window.scrollY, startY: event.clientY, pointerY: event.clientY, offset: 0,
    }
    setDrag({ index, target: index, slotHeight, offset: 0 })
  }

  // Calcula la posición de destino según el centro de la fila arrastrada.
  function track() {
    const active = gesture.current
    if (!active) return
    // Incluye el desplazamiento automático de la página en el movimiento de la fila.
    const offset = active.pointerY - active.startY + window.scrollY - active.scroll
    const center = active.rows[active.index].top + active.height / 2 + offset
    const target = active.rows.reduce((position, row, index) => {
      if (index === active.index) return position
      return position + (center >= row.top + row.height / 2 ? 1 : 0)
    }, 0)
    if (target !== active.target || offset !== active.offset) {
      active.target = target
      active.offset = offset
      setDrag({ index: active.index, target, slotHeight: active.slotHeight, offset })
    }
  }

  // Desplaza la página mientras el dedo está cerca del borde superior o inferior.
  function scrollAtEdge() {
    const active = gesture.current
    if (!active) return
    const margin = 64
    // El título fijo tapa el comienzo de la pantalla.
    const top = margin + Math.max(0, list.current.parentElement.querySelector('.pinned-heading').getBoundingClientRect().bottom)
    const speed = active.pointerY < top ? Math.max(-18, (active.pointerY - top) / 4)
      : Math.min(18, Math.max(0, (active.pointerY - window.innerHeight + margin) / 4))
    const previousScroll = window.scrollY
    if (speed) window.scrollBy({ top: speed, behavior: 'instant' })
    active.frame = undefined
    if (window.scrollY !== previousScroll) {
      track()
      active.frame = requestAnimationFrame(scrollAtEdge)
    }
  }

  function follow(event) {
    const active = gesture.current
    if (active?.pointerId !== event.pointerId) return
    active.pointerY = event.clientY
    track()
    active.frame ??= requestAnimationFrame(scrollAtEdge)
  }

  function finish(event) {
    const active = gesture.current
    if (active?.pointerId !== event.pointerId) return
    if (event.type === 'pointerup') {
      active.pointerY = event.clientY
      track()
    }
    const row = list.current?.children[active.index]
    if (row && motionAllowed()) drop.current = { row, top: row.getBoundingClientRect().top }
    cancelAnimationFrame(active.frame)
    gesture.current = null
    setDrag(null)
    // Si llegó otro orden durante el gesto, evita sobrescribirlo con las posiciones antiguas.
    if (event.type === 'pointerup' && !disabled && active.revision === revision && active.target !== active.index) {
      move(active.index, active.target)
    }
  }

  // Distancia que se mueve cada fila para abrir espacio a la que se arrastra.
  function offsetAt(index) {
    if (!drag) return 0
    if (index === drag.index) return drag.offset
    if (index > drag.index && index <= drag.target) return -drag.slotHeight
    if (index < drag.index && index >= drag.target) return drag.slotHeight
    return 0
  }

  return { list, drag, start, follow, finish, offsetAt }
}
