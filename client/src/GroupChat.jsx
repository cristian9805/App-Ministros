import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { clearChatHistory, getChatMessages, sendChatMessage } from './api.js'
import { playChatSound, unlockChatAudio } from './chat-audio.js'
import IconButton from './IconButton.jsx'
import { dialogExit, dismissWithMotion } from './motion.js'
import PageHeading from './PageHeading.jsx'
import { getChatSendingSubscription } from './useChatNotifications.js'
import './GroupChat.css'

const date = new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', dateStyle: 'long' })
const time = new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', timeStyle: 'short' })

function mergeMessages(current, incoming, animate = false) {
  if (!incoming.length) return current
  const byId = new Map(current.map((message) => [message.id, message]))
  for (const message of incoming) {
    if (!byId.has(message.id)) byId.set(message.id, { ...message, animate })
  }
  return [...byId.values()].sort((a, b) => a.id - b.id)
}

function ChatAvatar({ authorId, authorName, hasAvatar }) {
  const [failed, setFailed] = useState(false)
  const initial = Array.from(authorName.trim())[0]?.toLocaleUpperCase('es') ?? '?'

  return (
    <span className="chat-avatar" aria-hidden="true">
      {hasAvatar && authorId && !failed
        ? <img src={`/api/chat/avatars/${encodeURIComponent(authorId)}`} alt="" width="32" height="32"
          loading="lazy" decoding="async" onError={() => setFailed(true)} />
        : initial}
    </span>
  )
}

export default function GroupChat({ user, connected, chatVersion, readId, onSessionChange, onRead, onHistoryCleared }) {
  const [messages, setMessages] = useState([])
  const [ready, setReady] = useState(false)
  const [hasOlder, setHasOlder] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [olderError, setOlderError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [sendError, setSendError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [unreadStart, setUnreadStart] = useState(null)
  const [clearing, setClearing] = useState(false)
  const [clearError, setClearError] = useState('')
  const clearDialog = useRef(null)
  const audio = useRef(null)
  const latest = useRef(null)
  const seenInView = useRef(readId)
  const pendingAnchor = useRef(false)
  const unreadDivider = useRef(null)
  const messageList = useRef(null)
  const scrollbox = useRef(null)
  const follow = useRef(true)
  const prepend = useRef(null)
  const draft = useRef(null)
  const request = useRef(null)

  useEffect(() => {
    if (!connected) return
    const controller = new AbortController()
    // Recupera todo lo recibido desde la última lectura, incluso después de reconectar.
    async function refresh() {
      let after = latest.current
      const opening = after === null
      let more
      let notified = false
      do {
        const result = await getChatMessages(after === null ? { unreadAfter: seenInView.current } : { after }, controller.signal)
        if (controller.signal.aborted) return
        if (after === null) {
          setHasOlder(result.hasOlder)
          if (result.firstUnreadId !== null) {
            setUnreadStart({ id: result.firstUnreadId, count: result.unreadCount })
            pendingAnchor.current = true
            follow.current = false
          }
        }
        const isNew = !opening
        if (isNew && !notified && result.messages.some((message) => message.authorId !== user.id)) {
          playChatSound(audio.current)
          notified = true
        }
        latest.current = result.messages.at(-1)?.id ?? after ?? 0
        setMessages((current) => mergeMessages(current, result.messages, isNew))
        setReady(true)
        setLoadError('')
        more = result.hasMore
        after = latest.current
      } while (more)
    }
    refresh().catch((error) => {
      if (controller.signal.aborted) return
      if (error.status === 401) onSessionChange(null)
      else setLoadError(error.message)
    })
    return () => controller.abort()
  }, [attempt, chatVersion, connected, onSessionChange, user.id])

  const markVisibleMessages = useCallback(() => {
    if (document.visibilityState !== 'visible') return
    const rows = messageList.current.children
    const viewport = scrollbox.current.getBoundingClientRect()
    if (!viewport.height || !rows.length) return

    // La lista está ordenada por posición. Busca el último mensaje visible sin recorrer todo el historial.
    let low = 0
    let high = rows.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (rows[middle].lastElementChild.getBoundingClientRect().top < viewport.bottom) low = middle + 1
      else high = middle
    }
    for (let index = low - 1; index >= 0; index--) {
      const bubble = rows[index].lastElementChild
      if (bubble.getBoundingClientRect().bottom <= viewport.top) return
      const id = Number(rows[index].dataset.incomingId)
      if (id > seenInView.current) {
        seenInView.current = id
        onRead(id)
        return
      }
    }
  }, [onRead])

  useEffect(() => {
    document.addEventListener('visibilitychange', markVisibleMessages)
    window.addEventListener('resize', markVisibleMessages)
    return () => {
      document.removeEventListener('visibilitychange', markVisibleMessages)
      window.removeEventListener('resize', markVisibleMessages)
    }
  }, [markVisibleMessages])

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => () => {
    audio.current?.close().catch(() => {})
    audio.current = null
  }, [])

  useLayoutEffect(() => {
    const box = scrollbox.current
    if (!box) return
    if (pendingAnchor.current && unreadDivider.current) {
      box.scrollTop += unreadDivider.current.getBoundingClientRect().top - box.getBoundingClientRect().top
      pendingAnchor.current = false
    } else if (prepend.current) {
      box.scrollTop = prepend.current.top + box.scrollHeight - prepend.current.height
      prepend.current = null
    } else if (follow.current) {
      box.scrollTop = box.scrollHeight
    }
    markVisibleMessages()
  }, [markVisibleMessages, messages])

  function unlockSound() {
    audio.current = unlockChatAudio(audio.current)
  }

  async function clear() {
    if (clearing || clearDialog.current.hasAttribute('data-dismissing')) return
    setClearing(true)
    setClearError('')
    try {
      const { hiddenThrough } = await clearChatHistory()
      clearDialog.current?.close()
      onHistoryCleared(hiddenThrough)
    } catch (error) {
      if (error.status === 401) onSessionChange(null)
      else setClearError(error.message)
    } finally {
      setClearing(false)
    }
  }

  function cancelClear() {
    if (!clearing) dismissWithMotion(clearDialog.current, dialogExit, () => clearDialog.current?.close())
  }

  async function loadOlder() {
    if (!connected || loadingOlder || !messages.length) return
    const controller = new AbortController()
    request.current = controller
    setLoadingOlder(true)
    setOlderError('')
    try {
      const result = await getChatMessages({ before: messages[0].id }, controller.signal)
      if (controller.signal.aborted) return
      const box = scrollbox.current
      prepend.current = { top: box.scrollTop, height: box.scrollHeight }
      setMessages((current) => mergeMessages(current, result.messages))
      setHasOlder(result.hasMore)
    } catch (error) {
      if (controller.signal.aborted) return
      if (error.status === 401) onSessionChange(null)
      else setOlderError(error.message)
    } finally {
      if (!controller.signal.aborted) setLoadingOlder(false)
    }
  }

  async function send(event) {
    event.preventDefault()
    const body = text.trim()
    if (!body || sending || !connected) return
    // Reintentar el mismo borrador reutiliza el ID para que el servidor lo guarde una sola vez.
    if (draft.current?.body !== body) {
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
      draft.current = { body, id }
    }
    setSending(true)
    setSendError('')
    try {
      const subscription = await getChatSendingSubscription()
      const message = await sendChatMessage(body, draft.current.id, subscription)
      setMessages((current) => mergeMessages(current, [message], true))
      setText('')
      draft.current = null
    } catch (error) {
      if (error.status === 401) onSessionChange(null)
      else setSendError(error.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <section className="group-chat" aria-labelledby="chat-title" onClickCapture={unlockSound} onKeyDownCapture={unlockSound}>
      <PageHeading id="chat-title" title="Chat">
        <button type="button" className="button button-quiet" disabled={!connected || !ready || sending || clearing ||
          (!messages.length && !hasOlder)} onClick={() => {
          setClearError('')
          clearDialog.current.showModal()
        }}>Vaciar chat</button>
      </PageHeading>
      <dialog ref={clearDialog} className="remove-dialog" aria-labelledby="clear-chat-title" onCancel={(event) => {
        event.preventDefault()
        cancelClear()
      }}>
        <h2 id="clear-chat-title">¿Vaciar chat?</h2>
        <p>Los mensajes actuales se ocultarán en tu cuenta. Los nuevos seguirán llegando.</p>
        {clearError && <p className="error" role="alert">{clearError}</p>}
        <div className="editor-actions">
          <button type="button" className="button button-quiet" disabled={clearing}
            onClick={cancelClear} autoFocus>Cancelar</button>
          <button type="button" className="button button-danger" disabled={clearing} onClick={clear}>
            {clearing ? 'Vaciando…' : 'Vaciar chat'}
          </button>
        </div>
      </dialog>
      <div className="chat-conversation">
        <div className="chat-history" ref={scrollbox} onScroll={(event) => {
          const box = event.currentTarget
          follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48
          markVisibleMessages()
        }}>
          {olderError && <p className="chat-status" role="alert">{olderError}</p>}
          {hasOlder && (
            <button type="button" className="button button-quiet chat-older" onClick={loadOlder} disabled={loadingOlder || !connected}>
              {loadingOlder ? 'Cargando…' : olderError ? 'Reintentar mensajes anteriores' : 'Mensajes anteriores'}
            </button>
          )}
          {loadError && (
            <div className="chat-status">
              <p role="alert">{loadError}</p>
              <button type="button" className="button button-quiet" onClick={() => setAttempt((value) => value + 1)}>Reintentar lectura</button>
            </div>
          )}
          {!ready && !loadError && <p className="chat-status meta" role="status">Cargando conversación…</p>}
          {ready && !messages.length && <p className="chat-status meta">Todavía no hay mensajes en el grupo.</p>}
          <ol className="chat-messages" role="log" aria-label="Mensajes del grupo" ref={messageList}>
            {messages.map((message, index) => {
              const day = date.format(message.sentAt)
              const previous = messages[index - 1]
              const newDay = !previous || date.format(previous.sentAt) !== day
              const own = message.authorId === user.id
              return (
                <li className={'chat-message' + (own ? ' chat-message-own' : '')} key={message.id}
                  data-incoming-id={own ? undefined : message.id}>
                  {newDay && <p className="chat-date">{day}</p>}
                  {unreadStart?.id === message.id && (
                    <p className="chat-unread-divider" ref={unreadDivider}>
                      {unreadStart.count === 1 ? '1 mensaje sin leer' : `${unreadStart.count} mensajes sin leer`}
                    </p>
                  )}
                  <div className="chat-message-content">
                    <ChatAvatar authorId={message.authorId} authorName={message.authorName} hasAvatar={message.hasAvatar} />
                    <div className={message.animate ? 'chat-bubble chat-bubble-enter' : 'chat-bubble'}>
                      <span className="chat-author">{own ? 'Tú' : message.authorName.trim().split(/\s+/u, 1)[0]}</span>
                      <p>{message.body}</p>
                      <time dateTime={new Date(message.sentAt).toISOString()}>{time.format(message.sentAt)}</time>
                    </div>
                  </div>
                </li>
              )
            })}
          </ol>
        </div>
        <form className="chat-compose" onSubmit={send}>
          {sendError && <p className="error" role="alert">{sendError}</p>}
          <div className="chat-input-row">
            <textarea aria-label="Mensaje" placeholder="Escribe un mensaje" rows={1} maxLength={2000}
              value={text} readOnly={sending} onChange={(event) => {
                setText(event.target.value)
                setSendError('')
              }} />
            <IconButton type="submit" icon="send" label="Enviar mensaje" className="button-main"
              disabled={sending || !connected || !text.trim()} />
          </div>
        </form>
      </div>
    </section>
  )
}
