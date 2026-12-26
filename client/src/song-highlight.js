// Parpadeo que muestra al equipo la parte señalada. El administrador elige su estilo en Ajustes.

import { createContext } from 'react'
import { defaultSongHighlight, highlightSpeeds } from '../../shared/song-highlight.js'
import { motionAllowed } from './motion.js'

export const SongHighlightContext = createContext(defaultSongHighlight)

export function currentTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

// Hace parpadear los renglones de element y los deja como estaban. Devuelve una función que lo detiene.
export function blinkLines(element, { color, intensity, blinks, speed }) {
  const backgroundColor = color + Math.round(intensity * 2.55).toString(16).padStart(2, '0')
  const clear = { backgroundColor: color + '00' }
  const duration = highlightSpeeds[speed]
  // Con Reducir movimiento, el color queda quieto el mismo tiempo y después se quita.
  const [keyframes, timing] = motionAllowed()
    ? [[clear, { backgroundColor, offset: .3 }, { backgroundColor, offset: .7 }, clear], { duration, iterations: blinks }]
    : [[{ backgroundColor }, { backgroundColor }], { duration: duration * blinks }]
  const animations = Array.from(element.querySelectorAll('.song-line'), (line) => line.animate(keyframes, timing))
  return () => animations.forEach((animation) => animation.cancel())
}
