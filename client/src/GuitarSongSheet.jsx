// Partitura personal del coordinador, con su propio tono y capo. No cambia lo que ve el equipo.

import { useEffect, useState } from 'react'
import { getSongDetails } from './api.js'
import CapoSelect from './CapoSelect.jsx'
import ChoiceGrid from './ChoiceGrid.jsx'
import { formatSongKey, toSharpTone } from './song-key.js'
import SongSheet from './SongSheet.jsx'

function readPreference(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    // La vista sigue disponible aunque el navegador bloquee el almacenamiento.
  }
  return null
}

function savePreference(key, value) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, String(value))
  } catch {
    // El ajuste se conserva durante esta vista.
  }
}

export default function GuitarSongSheet({ projectedSong, userId, tones, onSessionChange, reconnecting, countdownNotice,
  onSongPart, sendSongPart, songParts, songPart }) {
  const { id, title, originalTone, originalCapo } = projectedSong
  const capoKey = `ministros.songs.capo.${userId}.${id}`
  const toneKey = `ministros.songs.guitar-tone.${userId}.${id}`
  const [request, setRequest] = useState(() => {
    const capo = readPreference(capoKey)
    const tone = readPreference(toneKey)
    return { capo: /^(?:[0-9]|1[0-2])$/u.test(capo) ? Number(capo) : null, tone: tones?.some(({ id }) => id === tone) ? tone : null }
  })
  const [loaded, setLoaded] = useState(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const tone = request.tone ?? originalTone
  const capo = request.capo ?? originalCapo
  const shownSong = loaded?.song ?? (projectedSong.tone === tone && projectedSong.capo === capo ? projectedSong : null)

  useEffect(() => {
    // Los valores de partida son los guardados en la canción, independientes de la mezcla en vivo.
    const controller = new AbortController()
    getSongDetails(id, controller.signal, capo, tone)
      .then((arrangedSong) => {
        if (controller.signal.aborted) return
        setLoaded({ song: arrangedSong, settings: request })
        setError('')
        savePreference(capoKey, request.capo)
        savePreference(toneKey, request.tone)
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        if (error.status === 401) onSessionChange(null)
        else setError(error.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false)
      })
    return () => controller.abort()
  }, [capo, capoKey, id, onSessionChange, request, tone, toneKey])

  // Parte del último ajuste que se cargó bien. Si la solicitud falla, no se guarda en el dispositivo.
  function changeArrangement(changes) {
    const next = { ...(loaded?.settings ?? request), ...changes }
    setError('')
    setRequest(next)
    setPending(true)
  }

  if (!shownSong) {
    return <p className="editor-loading" role={error ? 'alert' : 'status'}>{error || `Cargando ${title}.`}</p>
  }

  return (
    <div className="active-chart" aria-busy={pending}>
      {error && <p className="error" role="alert">{error}</p>}
      <SongSheet song={shownSong} padLabel={projectedSong.padLabel} className="projected-sheet" allowFullscreen countdownNotice={countdownNotice}
        reconnecting={reconnecting} onSongPart={onSongPart} sendSongPart={sendSongPart} songParts={songParts} songPart={songPart} toneControl={<>
          <ChoiceGrid label="Mi tono" title="Elegir el tono de Guitarra" value={toSharpTone(shownSong.tone)}
            valueLabel={shownSong.toneLabel} disabled={pending || reconnecting}
            options={tones.map(({ id }) => ({ value: id, label: formatSongKey(id, shownSong.mode),
              original: id === toSharpTone(originalTone) }))}
            onChange={(tone) => changeArrangement({ tone })} />
          <CapoSelect label="Mi capo" value={shownSong.capo} savedCapo={originalCapo}
            disabled={pending || reconnecting} resetDescription="Recuperar el traste original"
            onChange={(capo) => changeArrangement({ capo })} onReset={() => changeArrangement({ capo: null })} />
        </>} />
    </div>
  )
}
