// Parte de arriba de Canciones y Eventos. Queda fija al bajar para no tener que volver al inicio de la página.

import { useEffect, useRef, useState } from 'react'
import PageHeading from './PageHeading.jsx'

export default function PinnedHeading({ id, title, action, children }) {
  const bar = useRef(null)
  const [pinned, setPinned] = useState(false)

  useEffect(() => {
    // El fondo solo hace falta cuando el contenido pasa por debajo.
    function update() {
      const { top } = bar.current.getBoundingClientRect()
      setPinned(top - bar.current.parentElement.getBoundingClientRect().top > 1)
    }

    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [])

  return (
    <div ref={bar} className="pinned-heading" data-pinned={pinned || undefined}>
      <PageHeading id={id} title={title}>{action}</PageHeading>
      {children}
    </div>
  )
}
