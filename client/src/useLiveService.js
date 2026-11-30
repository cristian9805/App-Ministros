import { useEffect, useState } from 'react'
import { getSession } from './api.js'

export function useLiveService(userId, onSessionChange) {
  const [snapshot, setSnapshot] = useState(null)
  const [connected, setConnected] = useState(false)

  function applySetlist({ setlist, repertoire }) {
    // Ignora una respuesta de importación anterior a una revisión ya recibida por SSE.
    setSnapshot((previous) => {
      if (!previous || (previous.setlist?.revision ?? 0) > setlist.revision) return previous
      return { ...previous, setlist, repertoire }
    })
  }

  useEffect(() => {
    const controller = new AbortController()
    const events = new EventSource('/api/events')
    let checkingSession = false

    events.onmessage = (event) => {
      // Cada mensaje contiene el estado vigente para el rol y puede reemplazar el anterior.
      const next = JSON.parse(event.data)
      setSnapshot((previous) => {
        if ((previous?.setlist?.revision ?? 0) > (next.setlist?.revision ?? 0)) {
          return { ...next, setlist: previous.setlist, repertoire: previous.repertoire }
        }
        return next
      })
      setConnected(true)
    }

    events.onerror = async () => {
      setConnected(false)
      if (checkingSession) return

      // EventSource reintenta la conexión. La API distingue una caída de red de una sesión vencida.
      checkingSession = true
      try {
        const session = await getSession(controller.signal)
        if (!controller.signal.aborted && session.user.id !== userId) onSessionChange(session)
      } catch (error) {
        if (!controller.signal.aborted && error.status === 401) onSessionChange(null)
      } finally {
        checkingSession = false
      }
    }

    return () => {
      controller.abort()
      events.close()
    }
  }, [userId, onSessionChange])

  return { snapshot, connected, applySetlist }
}
