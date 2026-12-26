// Ventanita con el video de YouTube de la canción proyectada. Se mueve arrastrando su barra.

import { useEffect, useRef, useState } from 'react'
import IconButton, { Icon } from './IconButton.jsx'
import { playerOrigin, youtubePlayerUrl } from './youtube-video.js'
import './VideoWindow.css'

// playback conserva el segundo y la pausa: en iPhone, ampliar la hoja vuelve a crear el reproductor.
export default function VideoWindow({ videoId, href, title, playback, onClose }) {
  const player = useRef(null)
  const drag = useRef(null)
  const [position, setPosition] = useState(null)
  const [source] = useState(() => youtubePlayerUrl(videoId, {
    start: playback.current.time, autoplay: playback.current.playing, origin: window.location.origin,
  }))

  useEffect(() => {
    function readPlayback(event) {
      if (event.origin !== playerOrigin || event.source !== player.current?.contentWindow) return
      let info
      try {
        info = JSON.parse(event.data).info
      } catch {
        return
      }
      if (Number.isFinite(info?.currentTime)) playback.current.time = info.currentTime
      // 0 es terminado y 2 es en pausa. Los demás estados son pasos previos a reproducir.
      if (Number.isInteger(info?.playerState)) playback.current.playing = ![0, 2].includes(info.playerState)
    }

    window.addEventListener('message', readPlayback)
    return () => window.removeEventListener('message', readPlayback)
  }, [playback])

  function startDrag(event) {
    if (!event.isPrimary || event.button !== 0 || event.target.closest('a, button')) return
    const { left, top } = event.currentTarget.parentElement.getBoundingClientRect()
    drag.current = { id: event.pointerId, x: event.clientX - left, y: event.clientY - top }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveWindow(event) {
    const start = drag.current
    if (start?.id === event.pointerId) setPosition({ x: event.clientX - start.x, y: event.clientY - start.y })
  }

  function endDrag() {
    drag.current = null
  }

  return (
    // El CSS limita la posición para que la ventanita no salga de la pantalla, tampoco al girar el teléfono.
    <section className="video-window" aria-label={`Video de ${title}`}
      style={position ? { '--video-x': `${position.x}px`, '--video-y': `${position.y}px` } : undefined}>
      <div className="video-window-bar" title="Arrastra para mover el video" onPointerDown={startDrag} onPointerMove={moveWindow}
        onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
        <a className="button button-quiet icon-button" href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
          aria-label="Abrir en YouTube" title="Abrir en YouTube" onClick={onClose}><Icon name="external" /></a>
        <Icon name="grip" />
        <IconButton icon="close" label="Cerrar video" onClick={onClose} />
      </div>
      {/* YouTube rechaza el video si no recibe la dirección de la página que lo muestra. */}
      <iframe ref={player} src={source} title={`Video de ${title}`} allow="autoplay; encrypted-media"
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={() => player.current.contentWindow.postMessage(JSON.stringify({ event: 'listening' }), playerOrigin)} />
    </section>
  )
}
