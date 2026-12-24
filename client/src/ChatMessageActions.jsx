// Opciones de un mensaje: editar, eliminar para todos o eliminar solo para la cuenta.

import { useLayoutEffect, useRef, useState } from 'react'
import { changeChatMessage } from './api.js'
import { dismissDialog, isDialogBackdropClick } from './motion.js'

export default function ChatMessageActions({ message, own, canDelete, connected, onChanged, onClose, onSessionChange }) {
  const dialog = useRef(null)
  const [action, setAction] = useState(null)
  const [draft, setDraft] = useState(message.body)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function dismiss() {
    if (!pending) dismissDialog(dialog.current, onClose)
  }

  async function save(choice) {
    if (!connected || pending || dialog.current.hasAttribute('data-dismissing')) return
    setPending(true)
    setError('')
    const text = choice === 'edit' ? draft.trim() : undefined
    try {
      await changeChatMessage(message.id, choice, text)
      dialog.current?.close()
      onChanged(message.id, choice, text)
    } catch (failure) {
      if (failure.status === 401) onSessionChange(null)
      else setError(failure.message)
    } finally {
      setPending(false)
    }
  }

  const title = action === 'edit' ? 'Editar mensaje' : action === 'delete' ? '¿Eliminar para todos?' : 'Opciones del mensaje'

  return (
    <dialog ref={dialog} className="remove-dialog chat-actions-dialog" aria-labelledby="chat-message-action-title"
      onCancel={(event) => {
        event.preventDefault()
        dismiss()
      }}
      onClick={(event) => {
        if (isDialogBackdropClick(event)) dismiss()
      }}>
      <h2 id="chat-message-action-title">{title}</h2>
      {action === 'edit' ? (
        <form className="chat-edit-message" onSubmit={(event) => {
          event.preventDefault()
          if (draft.trim() && draft.trim() !== message.body) save('edit')
        }}>
          <textarea aria-label="Mensaje editado" rows={4} maxLength={2000} value={draft}
            disabled={pending} onChange={(event) => setDraft(event.target.value)} />
          <div className="editor-actions">
            <button type="button" className="button button-quiet" disabled={pending} onClick={dismiss}>Cancelar</button>
            <button type="submit" className="button button-main"
              disabled={!connected || pending || !draft.trim() || draft.trim() === message.body}>Guardar cambios</button>
          </div>
        </form>
      ) : action === 'delete' ? (
        <>
          <p>El mensaje se eliminará del chat de todo el equipo.</p>
          <div className="editor-actions">
            <button type="button" className="button button-quiet" disabled={pending} onClick={dismiss}>Cancelar</button>
            <button type="button" className="button button-danger" disabled={!connected || pending}
              onClick={() => save('delete')}>Eliminar para todos</button>
          </div>
        </>
      ) : (
        <div className="chat-action-options">
          {own && (
            <button type="button" className="button button-quiet" disabled={!connected || pending}
              onClick={() => { setError(''); setAction('edit') }}>Editar</button>
          )}
          {canDelete && (
            <button type="button" className="button button-danger" disabled={!connected || pending}
              onClick={() => { setError(''); setAction('delete') }}>Eliminar para todos</button>
          )}
          <button type="button" className="button button-quiet" disabled={!connected || pending}
            onClick={() => save('hide')}>Eliminar para mí</button>
          <button type="button" className="button button-quiet" disabled={pending} onClick={dismiss}>Cerrar</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </dialog>
  )
}
