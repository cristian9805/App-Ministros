// Tarjeta de la cuenta: foto, datos y cierre de sesión.

import { useEffect, useId, useRef, useState } from 'react'
import { getProfile, saveProfilePhoto } from './api.js'
import { photoFileAccept, prepareProfilePhoto } from './image-thumbnail.js'
import { Icon } from './IconButton.jsx'

export default function ProfileSettings({ user, invited, onSessionChange, onSignOut, signingOut }) {
  const input = useRef(null)
  const photoControls = useRef(null)
  const photoTrigger = useRef(null)
  const changePhotoButton = useRef(null)
  const photoMenuId = useId()
  const [profile, setProfile] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false)

  useEffect(() => {
    if (!photoMenuOpen) return
    changePhotoButton.current?.focus()

    function dismissOutside(event) {
      if (!photoControls.current?.contains(event.target)) setPhotoMenuOpen(false)
    }

    function dismissWithEscape(event) {
      if (event.key !== 'Escape') return
      setPhotoMenuOpen(false)
      photoTrigger.current?.focus()
    }

    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('keydown', dismissWithEscape)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('keydown', dismissWithEscape)
    }
  }, [photoMenuOpen])

  useEffect(() => {
    const controller = new AbortController()
    getProfile(controller.signal).then((details) => {
      if (!controller.signal.aborted) setProfile(details)
    }).catch((failure) => {
      if (controller.signal.aborted) return
      if (failure.status === 401) onSessionChange(null)
      else setError(failure.message)
    })
    return () => controller.abort()
  }, [attempt, onSessionChange])

  // Sin archivo, quita la foto.
  async function updatePhoto(file) {
    setSaving(true)
    setError('')
    setStatus('Guardando foto…')
    try {
      const photo = file ? await prepareProfilePhoto(file) : null
      setProfile(await saveProfilePhoto(photo))
      setStatus(file ? 'Foto actualizada.' : 'Foto quitada.')
    } catch (failure) {
      setStatus('')
      if (failure.status === 401) onSessionChange(null)
      else setError(failure.message)
    } finally {
      setSaving(false)
    }
  }

  const name = profile?.name ?? user.name
  const role = user.role === 'coordinator' ? 'Coordinador' : invited ? 'Músico' : 'Miembro'
  const initials = name.trim().split(/\s+/u, 2).map((word) => Array.from(word)[0]).join('').toLocaleUpperCase('es')
  const busy = saving || signingOut

  return (
    <section className="profile-panel" aria-labelledby="profile-name">
      <div className="profile-photo-controls" ref={photoControls} onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPhotoMenuOpen(false)
      }}>
        <div className="profile-avatar">
          {profile?.photo ? <img src={`data:image/jpeg;base64,${profile.photo}`} width="112" height="112" alt="Foto de perfil" />
            : <span aria-hidden="true">{initials}</span>}
        </div>
        <button ref={photoTrigger} type="button" className="profile-photo-trigger" aria-label="Editar foto de perfil"
          aria-expanded={photoMenuOpen} aria-controls={photoMenuId} disabled={busy || !profile}
          onClick={() => setPhotoMenuOpen((open) => !open)}>
          <span><Icon name="edit" /></span>
        </button>
        <div id={photoMenuId} className="profile-photo-menu" hidden={!photoMenuOpen}>
          <button ref={changePhotoButton} type="button" className="button button-quiet" onClick={() => {
            setPhotoMenuOpen(false)
            photoTrigger.current?.focus()
            input.current.click()
          }}>Cambiar foto</button>
          {profile?.photo && <button type="button" className="button button-quiet" onClick={() => {
            setPhotoMenuOpen(false)
            void updatePhoto(null)
          }}>Quitar foto</button>}
        </div>
        <input ref={input} type="file" hidden accept={photoFileAccept} onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void updatePhoto(file)
        }} />
      </div>
      <div className="profile-info">
        <h2 id="profile-name">{name}</h2>
        <p className="profile-username">@{profile?.username ?? user.username}</p>
        <div className="profile-roles">
          <span className="badge neutral">{role}</span>
          {user.isAdmin && <span className="badge neutral">Administrador</span>}
        </div>
        {profile?.position && <p className="meta">{profile.position}</p>}
      </div>
      <button type="button" className="button button-quiet profile-logout" disabled={busy} onClick={onSignOut}>
        <Icon name="logout" /> Cerrar sesión
      </button>
      {status && <p className="meta profile-feedback" role="status">{status}</p>}
      {error && <p className="error profile-feedback" role="alert">{error}
        {!profile && <button type="button" className="button button-quiet" onClick={() => {
          setError('')
          setAttempt((previous) => previous + 1)
        }}>Reintentar</button>}
      </p>}
    </section>
  )
}
