import { useCallback, useEffect, useState } from 'react'
import { getChatMessages, getSession } from './api.js'
import { mergeLiveSnapshot } from './live-snapshot.js'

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

export function useLiveService(userId, onSessionChange) {
  const [snapshot, setSnapshot] = useState(null)
  const [connected, setConnected] = useState(false)
  const [calendarVersion, setCalendarVersion] = useState(0)
  const [chatVersion, setChatVersion] = useState(0)
  const [latestIncomingId, setLatestIncomingId] = useState(0)
  const [chatHistoryFloor, setChatHistoryFloor] = useState(0)
  const readKey = 'ministros.chat.read.' + userId
  const [savedReadId, setReadId] = useState(() => readChatCursor(readKey))
  const readId = Math.max(savedReadId, chatHistoryFloor)
  const [unreadCount, setUnreadCount] = useState(0)
  const hasUnread = latestIncomingId > readId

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
  }, [connected, hasUnread, latestIncomingId, onSessionChange, readId])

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
    const controller = new AbortController()
    const { signal } = controller
    let events
    let reconnect
    let checkingSession = false

    function receiveChat(event) {
      const id = parseMessageId(event.data)
      setLatestIncomingId((previous) => Math.max(previous, id))
      setChatVersion((version) => version + 1)
    }

    function receiveSnapshot(event) {
      // Cada mensaje contiene el estado vigente para el rol y puede reemplazar el anterior.
      const next = JSON.parse(event.data)
      setSnapshot((previous) => mergeLiveSnapshot(previous, next))
      setConnected(true)
    }

    async function handleDisconnect(event) {
      if (signal.aborted) return
      // Conserva la última canción y su posición mientras se restablece la conexión.
      setConnected(false)
      // Si una respuesta HTTP cerró el canal, el navegador ya no reintenta por sí solo.
      if (event.currentTarget.readyState === EventSource.CLOSED) {
        clearTimeout(reconnect)
        reconnect = setTimeout(connect, 2000)
      }
      if (checkingSession) return

      checkingSession = true
      try {
        const session = await getSession(signal)
        if (!signal.aborted && session.user.id !== userId) onSessionChange(session)
      } catch (error) {
        if (!signal.aborted && error.status === 401) onSessionChange(null)
      } finally {
        checkingSession = false
      }
    }

    function connect() {
      if (signal.aborted) return
      events = new EventSource('/api/events')
      events.addEventListener('account-access', (event) => {
        const next = JSON.parse(event.data)
        onSessionChange((current) => current && (current.user.id !== next.user.id ||
          current.user.role !== next.user.role || current.user.isAdmin !== next.user.isAdmin ||
          current.invited !== next.invited) ? next : current)
      })
      events.addEventListener('chat-history', (event) => applyChatHistoryFloor(parseMessageId(event.data)))
      events.addEventListener('chat', receiveChat)
      events.addEventListener('calendar', () => setCalendarVersion((version) => version + 1))
      events.onmessage = receiveSnapshot
      events.onerror = handleDisconnect
    }

    connect()
    return () => {
      controller.abort()
      clearTimeout(reconnect)
      events.close()
    }
  }, [applyChatHistoryFloor, userId, onSessionChange])

  return { snapshot, connected, calendarVersion, applySetlist, chatVersion, chatHistoryFloor, applyChatHistoryFloor,
    chatReadId: readId, unreadCount: hasUnread ? unreadCount : 0, markChatRead }
}
