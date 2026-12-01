import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { getChatMessages, sendChatMessage } from './api.js'
import { playChatSound, readChatSoundPreference, saveChatSoundPreference, unlockChatAudio } from './chat-audio.js'
import IconButton from './IconButton.jsx'
import PageHeading from './PageHeading.jsx'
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

export default function GroupChat({ user, connected, chatVersion, onSessionChange }) {
  const [messages, setMessages] = useState([])
  const [ready, setReady] = useState(false)
  const [hasOlder, setHasOlder] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [sendError, setSendError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(readChatSoundPreference)
  const audio = useRef(null)
  const latest = useRef(null)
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
      let more
      let notified = false
      do {
        const result = await getChatMessages(after === null ? {} : { after }, controller.signal)
        if (controller.signal.aborted) return
        if (after === null) setHasOlder(result.hasMore)
        const isNew = after !== null
        if (isNew && !notified && result.messages.some((message) => message.authorId !== user.id)) {
          playChatSound(audio.current, 'received')
          notified = true
        }
        latest.current = result.messages.at(-1)?.id ?? after ?? 0
        setMessages((current) => mergeMessages(current, result.messages, isNew))
        setReady(true)
        setLoadError('')
        more = after !== null && result.hasMore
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

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => () => {
    audio.current?.close().catch(() => {})
    audio.current = null
  }, [])

  useLayoutEffect(() => {
    const box = scrollbox.current
    if (!box) return
    if (prepend.current) {
      box.scrollTop = prepend.current.top + box.scrollHeight - prepend.current.height
      prepend.current = null
    } else if (follow.current) {
      box.scrollTop = box.scrollHeight
    }
  }, [messages])

  function unlockSound() {
    if (soundEnabled) audio.current = unlockChatAudio(audio.current)
  }

  function toggleSound() {
    const enabled = !soundEnabled
    if (enabled) audio.current = unlockChatAudio(audio.current)
    else {
      audio.current?.close().catch(() => {})
      audio.current = null
    }
    setSoundEnabled(enabled)
    saveChatSoundPreference(enabled)
  }

  async function loadOlder() {
    const controller = new AbortController()
    request.current = controller
    setLoadingOlder(true)
    setLoadError('')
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
      else setLoadError(error.message)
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
      const message = await sendChatMessage(body, draft.current.id)
      follow.current = true
      setMessages((current) => mergeMessages(current, [message], true))
      playChatSound(audio.current, 'sent')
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
        <IconButton icon={soundEnabled ? 'sound' : 'soundOff'} label="Sonidos del chat"
          aria-pressed={soundEnabled} title={soundEnabled ? 'Silenciar chat' : 'Activar sonidos del chat'} onClick={toggleSound} />
      </PageHeading>
      <div className="chat-conversation">
        <div className="chat-history" ref={scrollbox} onScroll={(event) => {
          const box = event.currentTarget
          follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48
        }}>
          {hasOlder && (
            <button type="button" className="button button-quiet chat-older" onClick={loadOlder} disabled={loadingOlder || !connected}>
              {loadingOlder ? 'Cargando…' : 'Mensajes anteriores'}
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
          <ol className="chat-messages" role="log" aria-label="Mensajes del grupo">
            {messages.map((message, index) => {
              const day = date.format(message.sentAt)
              const previous = messages[index - 1]
              const newDay = !previous || date.format(previous.sentAt) !== day
              const own = message.authorId === user.id
              return (
                <li className={'chat-message' + (own ? ' chat-message-own' : '')} key={message.id}>
                  {newDay && <p className="chat-date">{day}</p>}
                  <div className={message.animate ? 'chat-bubble chat-bubble-enter' : 'chat-bubble'}>
                    <span className="chat-author">{own ? 'Tú' : message.authorName}</span>
                    <p>{message.body}</p>
                    <time dateTime={new Date(message.sentAt).toISOString()}>{time.format(message.sentAt)}</time>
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
