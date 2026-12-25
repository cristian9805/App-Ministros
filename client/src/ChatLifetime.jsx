// Mensajes temporales: el administrador elige cuánto duran los mensajes del chat o los desactiva.

import { useLayoutEffect, useRef, useState } from 'react'
import { chatLifetimes } from '../../shared/chat-lifetime.js'
import { saveChatLifetime } from './api.js'
import { dismissDialog, isDialogBackdropClick } from './motion.js'

const options = [{ minutes: 0, label: 'Desactivados' }, ...chatLifetimes]

export default function ChatLifetime({ minutes, connected, onClose, onSessionChange }) {
  const dialog = useRef(null)
  const [selected, setSelected] = useState(minutes)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  // Activar el borrado o acortar el plazo elimina mensajes que hoy se conservan.
  const deletesNow = selected > 0 && (minutes === 0 || selected < minutes)

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function dismiss() {
    if (!pending) dismissDialog(dialog.current, onClose)
  }

  async function save() {
    if (!connected || pending || dialog.current.hasAttribute('data-dismissing')) return
    setPending(true)
    setError('')
    try {
      await saveChatLifetime(selected)
      dialog.current?.close()
      onClose()
    } catch (failure) {
      if (failure.status === 401) onSessionChange(null)
      else setError(failure.message)
    } finally {
      setPending(false)
    }
  }

  return (
    <dialog ref={dialog} className="remove-dialog chat-actions-dialog" aria-labelledby="chat-lifetime-title"
      onCancel={(event) => {
        event.preventDefault()
        dismiss()
      }}
      onClick={(event) => {
        if (isDialogBackdropClick(event)) dismiss()
      }}>
      <h2 id="chat-lifetime-title">Mensajes temporales</h2>
      <p>Los mensajes se eliminan para todo el equipo, también de Firebase, al cumplir el tiempo que elijas.</p>
      <div className="choice-grid-content chat-lifetime-options" role="group" aria-labelledby="chat-lifetime-title">
        {options.map(({ minutes: option, label }) => (
          <button key={option} type="button" className="button button-quiet" aria-pressed={selected === option}
            disabled={pending} onClick={() => { setSelected(option); setError('') }}>{label}</button>
        ))}
      </div>
      {deletesNow && (
        <p role="status">Al guardar se eliminarán los mensajes que ya tengan más de {options.find((option) => option.minutes === selected).label}. No se podrán recuperar.</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="editor-actions">
        <button type="button" className="button button-quiet" disabled={pending} onClick={dismiss}>Cancelar</button>
        <button type="button" className={`button ${deletesNow ? 'button-danger' : 'button-main'}`}
          disabled={!connected || pending || selected === minutes} onClick={save}>{pending ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </dialog>
  )
}
