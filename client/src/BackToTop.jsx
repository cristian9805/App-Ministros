import { useEffect, useState } from 'react'
import IconButton from './IconButton.jsx'
import { motionAllowed } from './motion.js'

// Aparece al bajar más de media pantalla y vuelve al inicio de la página.
export default function BackToTop({ label }) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    function update() {
      setVisible(window.scrollY > window.innerHeight / 2)
    }

    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [])

  if (!visible) return null
  return (
    <IconButton icon="arrowUp" label={label} className="button-main back-to-top"
      onClick={() => window.scrollTo({ top: 0, behavior: motionAllowed() ? 'smooth' : 'auto' })} />
  )
}
