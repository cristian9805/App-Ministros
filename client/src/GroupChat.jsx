// Chat del equipo: carga por páginas, mensajes sin leer, envío y opciones de cada mensaje.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { chatLifetimes } from '../../shared/chat-lifetime.js'
import { clearChatHistory, getChatMessages, sendChatMessage } from './api.js'
import { playChatSound, unlockChatAudio } from './chat-audio.js'
import ChatLifetime from './ChatLifetime.jsx'
import ChatMessageActions from './ChatMessageActions.jsx'
import IconButton from './IconButton.jsx'
import { dismissDialog, isDialogBackdropClick } from './motion.js'
import PageHeading from './PageHeading.jsx'
import { getChatSendingSubscription } from './useChatNotifications.js'
import './GroupChat.css'

const date = new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', dateStyle: 'long' })
const time = new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', timeStyle: 'short' })

// Une mensajes sin repetirlos y los ordena por número. animate marca los que acaban de llegar.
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

function ChatBubble({ message, own, onActions }) {
  const press = useRef(null)

  function finishPress(event) {
    const active = press.current
    press.current = null
    if (active?.id === event.pointerId && event.timeStamp - active.startedAt >= 500) openActions(event)
  }

  function openActions(event) {
    event.preventDefault()
    press.current = null
    event.currentTarget.focus({ preventScroll: true })
    onActions(message.id)
  }

  return (
    <div className={message.animate ? 'chat-bubble chat-bubble-enter' : 'chat-bubble'}
      role="button" tabIndex={0} aria-haspopup="dialog"
      onPointerDown={(event) => {
        if (event.isPrimary && event.button === 0) {
          press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, startedAt: event.timeStamp }
        }
      }}
      onPointerMove={(event) => {
        const active = press.current
        if (active?.id === event.pointerId && Math.hypot(event.clientX - active.x, event.clientY - active.y) > 10) {
          press.current = null
        }
      }}
      onPointerUp={finishPress} onPointerCancel={() => { press.current = null }} onPointerLeave={() => { press.current = null }}
      onContextMenu={(event) => {
        event.preventDefault()
        if (press.current || event.button === 2) openActions(event)
      }}
      onClick={(event) => { if (event.detail === 0) openActions(event) }}
      onKeyDown={(event) => {
        if (['Enter', ' ', 'ContextMenu'].includes(event.key) || (event.shiftKey && event.key === 'F10')) openActions(event)
      }}>
      <span className="chat-author">{own ? 'Tú' : message.authorName.trim().split(/\s+/u, 1)[0]}</span>
      <p>{message.body}</p>
      <span className="chat-message-time">
        {message.editedAt && <span>Editado</span>}
        <time dateTime={new Date(message.sentAt).toISOString()}>{time.format(message.sentAt)}</time>
      </span>
    </div>
  )
}

export default function GroupChat({ user, connected, chatVersion, chatChangeVersion, readId, lifetimeMinutes, onSessionChange, onRead, onHistoryCleared }) {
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
  const [menuOpen, setMenuOpen] = useState(false)
  const [lifetimeOpen, setLifetimeOpen] = useState(false)
  const [clearError, setClearError] = useState('')
  const [messageActions, setMessageActions] = useState(null)
  const menu = useRef(null)
  const menuButton = useRef(null)
  const clearDialog = useRef(null)
  const audio = useRef(null)
  // latest es el último mensaje consultado. firstLoaded y lastLoaded delimitan lo que ya está en pantalla.
  // follow mantiene la vista al final y prepend conserva la posición al cargar mensajes anteriores.
  const latest = useRef(null)
  const firstLoaded = useRef(null)
  const lastLoaded = useRef(0)
  const reconciled = useRef(null)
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
        if (result.messages.length) {
          firstLoaded.current = Math.min(firstLoaded.current ?? Infinity, result.messages[0].id)
          lastLoaded.current = Math.max(lastLoaded.current, latest.current)
        }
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
  }, [attempt, chatVersion, chatChangeVersion, connected, onSessionChange, user.id])

  useEffect(() => {
    const version = `${chatChangeVersion}:${attempt}`
    if (!connected || loadingOlder || sending || reconciled.current === version || firstLoaded.current === null) return
    const controller = new AbortController()
    const from = firstLoaded.current
    const through = lastLoaded.current

    async function refreshLoadedMessages() {
      // Reconcilia las páginas que ya están en pantalla sin perder el cursor ni recargar el historial completo.
      const visible = new Map()
      let after = from - 1
      while (after < through) {
        const page = await getChatMessages({ after }, controller.signal)
        if (controller.signal.aborted) return
        for (const message of page.messages) {
          if (message.id <= through) visible.set(message.id, message)
        }
        if (!page.hasMore) break
        after = page.messages.at(-1).id
      }
      setMessages((current) => current.flatMap((message) => {
        if (message.id < from || message.id > through) return [message]
        const next = visible.get(message.id)
        if (!next) return []
        return [next.body === message.body && next.editedAt === message.editedAt && next.hasAvatar === message.hasAvatar ? message : next]
      }))
      reconciled.current = version
      setLoadError('')
    }

    refreshLoadedMessages().catch((error) => {
      if (controller.signal.aborted) return
      if (error.status === 401) onSessionChange(null)
      else setLoadError(error.message)
    })
    return () => controller.abort()
  }, [attempt, chatChangeVersion, connected, loadingOlder, onSessionChange, sending])

  // Marca como leído hasta el último mensaje recibido que se ve en la pantalla.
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

  useEffect(() => {
    // Al abrir el teclado o crecer el mensaje, el historial se acorta. Mantiene visible lo más reciente.
    const box = scrollbox.current
    const observer = new ResizeObserver(() => {
      if (follow.current) box.scrollTop = box.scrollHeight
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (!menuOpen) return
    function closeOutside(event) {
      if (!menu.current?.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
    }
  }, [menuOpen])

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

  async function clear(everyone) {
    if (clearing || clearDialog.current.hasAttribute('data-dismissing')) return
    setClearing(true)
    setClearError('')
    try {
      const { hiddenThrough } = await clearChatHistory(everyone)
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
    if (!clearing) dismissDialog(clearDialog.current)
  }

  // Muestra el cambio al instante y vuelve a consultar los mensajes cargados.
  function messageChanged(id, action, body) {
    const editedAt = Date.now()
    setMessages((current) => action === 'edit'
      ? current.map((message) => message.id === id ? { ...message, body, editedAt } : message)
      : current.filter((message) => message.id !== id))
    setMessageActions(null)
    setAttempt((value) => value + 1)
  }

  async function loadOlder() {
    if (!connected || loadingOlder || firstLoaded.current === null) return
    const controller = new AbortController()
    request.current = controller
    setLoadingOlder(true)
    setOlderError('')
    try {
      const result = await getChatMessages({ before: firstLoaded.current }, controller.signal)
      if (controller.signal.aborted) return
      const box = scrollbox.current
      prepend.current = { top: box.scrollTop, height: box.scrollHeight }
      firstLoaded.current = result.messages[0]?.id ?? firstLoaded.current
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
      firstLoaded.current ??= message.id
      lastLoaded.current = Math.max(lastLoaded.current, message.id)
      setMessages((current) => mergeMessages(current, [message], true))
      // Conserva lo que se haya escrito mientras se enviaba.
      setText((current) => current.startsWith(text) ? current.slice(text.length) : current)
      draft.current = null
    } catch (error) {
      if (error.status === 401) onSessionChange(null)
      else setSendError(error.message)
    } finally {
      setSending(false)
    }
  }

  const lifetime = chatLifetimes.find(({ minutes }) => minutes === lifetimeMinutes)
  const selectedMessage = messageActions === null ? null : messages.find(({ id }) => id === messageActions)

  return (
    <section className="group-chat" aria-labelledby="chat-title" onClickCapture={unlockSound} onKeyDownCapture={unlockSound}>
      <PageHeading id="chat-title" title="Chat">
        <div className="chat-menu" ref={menu} onKeyDown={(event) => {
          if (!menuOpen || event.key !== 'Escape') return
          event.preventDefault()
          setMenuOpen(false)
          menuButton.current.focus()
        }}>
          <IconButton ref={menuButton} icon="grip" label="Opciones del chat" className="button-gold"
            aria-expanded={menuOpen} aria-controls="chat-menu-panel" onClick={() => setMenuOpen((open) => !open)} />
          <div className="chat-menu-panel" id="chat-menu-panel" hidden={!menuOpen}>
            {user.isAdmin && (
              <button type="button" className="button button-quiet" disabled={!connected}
                onClick={() => {
                  setMenuOpen(false)
                  menuButton.current.focus({ preventScroll: true })
                  setLifetimeOpen(true)
                }}>Mensajes temporales</button>
            )}
            <button type="button" className="button button-quiet"
              disabled={!connected || !ready || sending || (!messages.length && !hasOlder)}
              onClick={() => {
                setMenuOpen(false)
                setClearError('')
                menuButton.current.focus({ preventScroll: true })
                clearDialog.current.showModal()
              }}>Vaciar chat</button>
          </div>
        </div>
      </PageHeading>
      <dialog ref={clearDialog} className="remove-dialog chat-actions-dialog" aria-labelledby="clear-chat-title" onCancel={(event) => {
        event.preventDefault()
        cancelClear()
      }} onClick={(event) => {
        if (isDialogBackdropClick(event)) cancelClear()
      }}>
        <h2 id="clear-chat-title">¿Vaciar chat?</h2>
        <p>Los mensajes actuales se ocultarán en tu cuenta. Los nuevos seguirán llegando.</p>
        {user.isAdmin && <p>También puedes eliminarlos para todo el equipo. Esta acción no se puede deshacer.</p>}
        {clearError && <p className="error" role="alert">{clearError}</p>}
        <div className="editor-actions">
          <button type="button" className="button button-quiet" disabled={clearing} onClick={cancelClear} autoFocus>Cancelar</button>
          <button type="button" className="button button-danger" disabled={!connected || clearing} onClick={() => clear(false)}>
            {clearing ? 'Vaciando…' : user.isAdmin ? 'Vaciar para mí' : 'Vaciar chat'}
          </button>
          {user.isAdmin && (
            <button type="button" className="button button-danger" disabled={!connected || clearing}
              onClick={() => clear(true)}>Eliminar para todos</button>
          )}
        </div>
      </dialog>
      {lifetimeOpen && <ChatLifetime minutes={lifetimeMinutes} connected={connected}
        onClose={() => setLifetimeOpen(false)} onSessionChange={onSessionChange} />}
      {selectedMessage && <ChatMessageActions message={selectedMessage} own={selectedMessage.authorId === user.id}
        canDelete={selectedMessage.authorId === user.id || Boolean(user.isAdmin)} connected={connected} onChanged={messageChanged} onClose={() => setMessageActions(null)} onSessionChange={onSessionChange} />}
      <div className="chat-conversation">
        <div className="chat-history" ref={scrollbox} onScroll={(event) => {
          const box = event.currentTarget
          follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48
          markVisibleMessages()
        }}>
          {lifetime && <p className="chat-status meta">Los mensajes se eliminan después de {lifetime.label}.</p>}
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
                    <ChatBubble message={message} own={own} onActions={setMessageActions} />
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
              value={text} onChange={(event) => {
                setText(event.target.value)
                setSendError('')
              }} />
            <IconButton type="submit" icon="send" label="Enviar mensaje" className="button-main"
              // Mantiene el foco en el mensaje para que el teclado del teléfono siga abierto.
              onMouseDown={(event) => event.preventDefault()}
              disabled={sending || !connected || !text.trim()} />
          </div>
        </form>
      </div>
    </section>
  )
}
