import { useEffect, useId, useRef, useState } from 'react'
import { getMembers, updateMember } from './api.js'
import { dialogExit, dismissWithMotion } from './motion.js'
import MusicalPositionSelect from './MusicalPositionSelect.jsx'

const roleLabels = { coordinator: 'Coordinador', musician: 'Músico' }

function MemberEditor({ member, user, onSaved, onSessionChange }) {
  const [role, setRole] = useState(member.role)
  const [isAdmin, setIsAdmin] = useState(member.isAdmin)
  const [position, setPosition] = useState(member.position)
  const deleteDialog = useRef(null)
  const dialogId = useId()
  const [deleteError, setDeleteError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(action, details) {
    if (busy) return
    const deleting = action === 'delete'
    if (deleting && deleteDialog.current.hasAttribute('data-dismissing')) return
    const reportError = deleting ? setDeleteError : setError
    setBusy(true)
    reportError('')
    try {
      await updateMember(action, member.id, details)
      if (action === 'password' && member.id === user.id) onSessionChange(null)
      else if (deleting) {
        const dialog = deleteDialog.current
        dismissWithMotion(dialog, dialogExit, () => {
          dialog?.close()
          onSaved()
        })
      } else onSaved()
    } catch (failure) {
      if (failure.status === 401) onSessionChange(null)
      else reportError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  function cancelDelete() {
    if (busy) return
    const dialog = deleteDialog.current
    dismissWithMotion(dialog, dialogExit, () => dialog.close())
  }

  return (
    <div className="member-actions">
      {user.isAdmin && (
        <form onSubmit={(event) => {
          event.preventDefault()
          save('position', { position })
        }}>
          <MusicalPositionSelect value={position} onChange={(event) => setPosition(event.target.value)} disabled={busy} />
          <button type="submit" className="button button-main"
            disabled={busy || position === member.position}>Guardar servicio musical</button>
        </form>
      )}
      {member.canChangeAccess && (
        <form onSubmit={(event) => {
          event.preventDefault()
          save('access', { role, ...(user.isAdmin && { isAdmin }) })
        }}>
          <fieldset disabled={busy}>
            <legend>Rol en el equipo</legend>
            {Object.entries(roleLabels).map(([value, label]) => (
              <label key={value}><input type="radio" name="member-role" checked={role === value}
                onChange={() => setRole(value)} /> {label}</label>
            ))}
            {user.isAdmin && <label><input type="checkbox" checked={isAdmin}
              onChange={(event) => setIsAdmin(event.target.checked)} /> Administrador</label>}
          </fieldset>
          <button type="submit" className="button button-main"
            disabled={busy || (role === member.role && isAdmin === member.isAdmin)}>Guardar roles</button>
        </form>
      )}
      {member.canResetPassword && (
        <details>
          <summary>Cambiar contraseña</summary>
          <form className="member-password" onSubmit={(event) => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            save('password', { password: data.get('password'), confirmation: data.get('confirmation') })
          }}>
            <label>Nueva contraseña<input type="password" name="password" autoComplete="new-password"
              disabled={busy} minLength={8} maxLength={128} required /></label>
            <label>Repite la contraseña<input type="password" name="confirmation" autoComplete="new-password"
              disabled={busy} minLength={8} maxLength={128} required /></label>
            <button type="submit" className="button button-main" disabled={busy}>Cambiar contraseña</button>
          </form>
        </details>
      )}
      {member.canDelete && (
        <>
          <button type="button" className="button button-danger" disabled={busy} onClick={() => {
            setDeleteError('')
            deleteDialog.current.showModal()
          }}>Eliminar cuenta</button>
          <dialog ref={deleteDialog} className="remove-dialog" aria-labelledby={dialogId} aria-describedby={`${dialogId}-message`}
            onCancel={(event) => {
              event.preventDefault()
              cancelDelete()
            }}>
            <h2 id={dialogId}>¿Eliminar cuenta?</h2>
            <p id={`${dialogId}-message`}><strong>{member.name}</strong> perderá el acceso y se cerrarán sus sesiones.</p>
            {deleteError && <p className="error" role="alert">{deleteError}</p>}
            <div className="editor-actions">
              <button type="button" className="button button-quiet" disabled={busy} onClick={cancelDelete} autoFocus>Cancelar</button>
              <button type="button" className="button button-danger" disabled={busy} onClick={() => save('delete')}>
                {busy ? 'Eliminando…' : 'Eliminar cuenta'}
              </button>
            </div>
          </dialog>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

export default function MembersSettings({ defaultOpen, user, onSessionChange }) {
  const [open, setOpen] = useState(defaultOpen)
  const [members, setMembers] = useState(null)
  const [selected, setSelected] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    getMembers(controller.signal).then((accounts) => {
      if (!controller.signal.aborted) setMembers(accounts)
    }).catch((failure) => {
      if (controller.signal.aborted) return
      if (failure.status === 401) onSessionChange(null)
      else setError(failure.message)
    })
    return () => controller.abort()
  }, [attempt, onSessionChange, open])

  return (
    <details className="members-list" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="settings-title">Miembros {members && <span className="meta">{members.length}</span>}</summary>
      {open && (
        <>
          {saved && <p className="meta" role="status">Cambios guardados.</p>}
          {error ? <p className="error" role="alert">{error} <button type="button" className="button button-quiet"
            onClick={() => { setError(''); setAttempt((value) => value + 1) }}>Reintentar</button></p>
            : !members && <p className="meta" role="status">Cargando miembros.</p>}
          <ul>{members?.map((member) => (
            <li key={member.id}>
              <div className="member-row">
                <div className="user-identity">
                  <strong>{member.name}</strong>
                  <small>@{member.username}{member.position && ` · ${member.position}`}</small>
                  <small>{roleLabels[member.role]}{member.isAdmin && ' · Administrador'}</small>
                </div>
                {(user.isAdmin || member.canChangeAccess || member.canResetPassword || member.canDelete) && (
                  <button type="button" className="button button-quiet" aria-expanded={selected === member.id}
                    aria-label={`Editar a ${member.name}`} onClick={() => {
                      setSaved(false)
                      setSelected(selected === member.id ? null : member.id)
                    }}>Editar</button>
                )}
              </div>
              {selected === member.id && <MemberEditor member={member} user={user} onSessionChange={onSessionChange}
                onSaved={() => {
                  setSelected(null)
                  setSaved(true)
                  setMembers(null)
                  setAttempt((value) => value + 1)
                }} />}
            </li>
          ))}</ul>
        </>
      )}
    </details>
  )
}
