// Estado en vivo de la app: servicio, lista de canciones, conexión, avisos del calendario y mensajes sin leer.

import { useCallback, useEffect, useRef, useState } from 'react'
import { getChatMessages, getSession } from './api.js'
import { openLiveConnection } from './live-connection.js'
import { mergeLiveSnapshot } from './live-snapshot.js'
import { deviceId } from './song-parts.js'

function parseMessageId(value) {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : 0
}

function readChatCursor(key) {
  try {
    return parseMessageId(localStorage.getItem(key))
  } catch {
    return 0
  }
}

// Los contadores *Version cambian con cada aviso para que Chat y Eventos vuelvan a consultar sus datos.
export function useLiveService(userId, onSessionChange) {
  const [snapshot, setSnapshot] = useState(null)
  const [connected, setConnected] = useState(false)
  const [calendarVersion, setCalendarVersion] = useState(0)
  const [chatVersion, setChatVersion] = useState(0)
  const [chatChangeVersion, setChatChangeVersion] = useState(0)
  const [latestIncomingId, setLatestIncomingId] = useState(0)
  const [chatHistoryFloor, setChatHistoryFloor] = useState(0)
  const readKey = 'ministros.chat.read.' + userId
  const [savedReadId, setReadId] = useState(() => readChatCursor(readKey))
  // El último mensaje leído se guarda por cuenta en el dispositivo. Vaciar el chat también cuenta como leer.
  const readId = Math.max(savedReadId, chatHistoryFloor)
  const [unreadCount, setUnreadCount] = useState(0)
  const hasUnread = latestIncomingId > readId
  const songPartListeners = useRef(new Set())

  // Un salto dentro del popurrí es un aviso del momento. No es parte del estado, para que no se repita al volver a dibujar la hoja.
  const onSongPart = useCallback((listener) => {
    const listeners = songPartListeners.current
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, [])

  const applyChatHistoryFloor = useCallback((id) => {
    setChatHistoryFloor((previous) => Math.max(previous, id))
  }, [])

  useEffect(() => {
    if (!connected || !hasUnread) return
    const controller = new AbortController()
    let retry

    function refreshUnreadCount() {
      getChatMessages({ countAfter: readId }, controller.signal).then(({ count }) => {
        if (!controller.signal.aborted) setUnreadCount(count)
      }).catch((error) => {
        if (controller.signal.aborted) return
        if (error.status === 401) onSessionChange(null)
        else if (!error.status || error.status >= 500) retry = setTimeout(refreshUnreadCount, 2000)
      })
    }

    refreshUnreadCount()
    return () => {
      controller.abort()
      clearTimeout(retry)
    }
  }, [chatChangeVersion, connected, hasUnread, latestIncomingId, onSessionChange, readId])

  const markChatRead = useCallback((id) => {
    setReadId((previous) => Math.max(previous, id))
    // Otra pestaña puede haber leído mensajes posteriores.
    try {
      if (id > readChatCursor(readKey)) localStorage.setItem(readKey, String(id))
    } catch {
      // El indicador funciona durante la sesión aunque el navegador bloquee el almacenamiento.
    }
  }, [readKey])

  useEffect(() => {
    function syncChatRead(event) {
      if (event.key === readKey) setReadId((previous) => Math.max(previous, parseMessageId(event.newValue)))
    }
    window.addEventListener('storage', syncChatRead)
    return () => window.removeEventListener('storage', syncChatRead)
  }, [readKey])

  function applySetlist({ setlist, repertoire }) {
    // Ignora una respuesta de importación anterior a una revisión ya recibida por SSE.
    setSnapshot((previous) => {
      if (!previous?.setlist || previous.setlist.revision > setlist.revision) return previous
      return { ...previous, setlist, repertoire }
    })
  }

  useEffect(() => {
    let sessionCheck

    function receiveChat(event) {
      const id = parseMessageId(event.data)
      setLatestIncomingId((previous) => Math.max(previous, id))
      setChatVersion((version) => version + 1)
    }

    function receiveSnapshot(event) {
      // Cada mensaje contiene el estado vigente para el rol y puede reemplazar el anterior.
      const next = JSON.parse(event.data)
      if (next.service?.countdown) {
        // Evita depender de la hora que tenga configurada cada teléfono.
        next.service.countdown.until = performance.now() + next.service.countdown.remainingMs
      }
      sessionCheck?.abort()
      setSnapshot((previous) => mergeLiveSnapshot(previous, next))
      setConnected(true)
    }

    async function handleDisconnect(hasNetwork) {
      // Conserva la última canción y su posición mientras se restablece la conexión.
      setConnected(false)
      if (!hasNetwork) {
        sessionCheck?.abort()
        return
      }
      if (sessionCheck && !sessionCheck.signal.aborted) return

      const check = new AbortController()
      sessionCheck = check
      const timeout = setTimeout(() => check.abort(), 8_000)
      try {
        const session = await getSession(check.signal)
        if (!check.signal.aborted && session.user.id !== userId) onSessionChange(session)
      } catch (error) {
        if (!check.signal.aborted && error.status === 401) onSessionChange(null)
      } finally {
        clearTimeout(timeout)
        if (sessionCheck === check) sessionCheck = undefined
      }
    }

    // Solo cambia la sesión si algo es distinto, para no volver a dibujar toda la app en cada reconexión.
    function receiveAccess(event) {
      const next = JSON.parse(event.data)
      onSessionChange((current) => current && (current.user.id !== next.user.id ||
        current.user.role !== next.user.role || current.user.isAdmin !== next.user.isAdmin ||
        current.user.position !== next.user.position || current.invited !== next.invited) ? next : current)
    }

    function receiveSongPart(event) {
      const jump = JSON.parse(event.data)
      // Con los botones de partes, el salto señala dónde va el equipo y sí es parte del estado.
      if (jump.row !== undefined) {
        const { songId, ...part } = jump
        setSnapshot((previous) => previous?.service?.song?.id === songId
          ? { ...previous, service: { ...previous.service, part } } : previous)
        return
      }
      // Este dispositivo ya se desplazó al tocar el punto.
      if (jump.origin !== deviceId) songPartListeners.current.forEach((listener) => listener(jump))
    }

    const closeConnection = openLiveConnection({
      onSnapshot: receiveSnapshot,
      onDisconnect: handleDisconnect,
      listeners: {
        'account-access': receiveAccess,
        'chat-history': (event) => applyChatHistoryFloor(parseMessageId(event.data)),
        'chat-change': () => setChatChangeVersion((version) => version + 1),
        chat: receiveChat,
        'song-part': receiveSongPart,
        calendar: () => setCalendarVersion((version) => version + 1),
      },
    })
    return () => {
      closeConnection()
      sessionCheck?.abort()
    }
  }, [applyChatHistoryFloor, userId, onSessionChange])

  return { snapshot, connected, calendarVersion, applySetlist, onSongPart, chatVersion, chatChangeVersion, chatHistoryFloor, applyChatHistoryFloor,
    chatReadId: readId, unreadCount: hasUnread ? unreadCount : 0, markChatRead }
}
