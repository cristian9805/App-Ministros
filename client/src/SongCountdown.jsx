// Aviso de la próxima canción. until usa el reloj interno de la página, no la hora del teléfono.
// El servidor hace el cambio de canción. Este contador solo lo anuncia.

import { useEffect, useState } from 'react'
import IconButton from './IconButton.jsx'
import { formatSongKey, toSharpTone } from './song-key.js'

function remainingSeconds(until) {
  return Math.max(0, Math.ceil((until - performance.now()) / 1000))
}

export default function SongCountdown({ countdown, connected, onCancel, disabled }) {
  const { until, title, tone, mode, pad } = countdown
  const [seconds, setSeconds] = useState(() => remainingSeconds(until))

  useEffect(() => {
    let timer
    function tick() {
      const remaining = remainingSeconds(until)
      setSeconds(remaining)
      if (remaining) timer = setTimeout(tick, 150)
    }
    tick()
    return () => clearTimeout(timer)
  }, [until])

  return (
    <section className="song-countdown" data-counting={seconds > 0 || undefined} aria-label="Cuenta regresiva de la próxima canción">
      <div className="song-countdown-copy" role="status">
        <span>{seconds ? 'Siguiente canción' : connected ? 'Proyectando…' : 'Esperando conexión…'}</span>
        <strong>{title}</strong>
        <span>Tono {formatSongKey(tone, mode)}{pad && ` · Pad ${toSharpTone(pad)}`}</span>
      </div>
      <span className="song-countdown-number" role="timer" aria-label={`${seconds} segundos`}><span key={seconds}>{seconds}</span></span>
      {onCancel && <IconButton icon="close" label="Cancelar cuenta regresiva" disabled={disabled} onClick={onCancel} />}
    </section>
  )
}
