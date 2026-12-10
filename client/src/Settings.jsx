import { useState } from 'react'
import { maxCountdownSeconds, minCountdownSeconds } from '../../shared/projection-countdown.js'
import { saveCountdownSeconds } from './api.js'
import { useChatNotifications } from './useChatNotifications.js'
import MembersSettings from './MembersSettings.jsx'
import PageHeading from './PageHeading.jsx'
import ProfileSettings from './ProfileSettings.jsx'
import { changeTheme } from './theme.js'

function ChatNotificationSettings({ onSessionChange }) {
  const { supported, device, enabled, busy, error, toggle, retry } = useChatNotifications(onSessionChange)
  return (
    <section className="settings-panel" aria-labelledby="notification-title">
      <h2 id="notification-title" className="settings-title">Notificaciones</h2>
      <button type="button" role="switch" aria-checked={enabled} aria-labelledby="notification-title" className="button settings-switch"
        disabled={!device || busy} onClick={toggle}>
        <span aria-hidden="true" />
      </button>
      {error && <p className="error" role="alert">{error}</p>}
      {supported && !device && error && (
        <button type="button" className="button button-quiet" onClick={retry}>Reintentar</button>
      )}
    </section>
  )
}

function CountdownSettings({ seconds, connected, onSessionChange }) {
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const value = draft ?? String(seconds)
  const unchanged = Number(value) === seconds

  async function save(event) {
    event.preventDefault()
    if (busy || unchanged || !connected) return
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      await saveCountdownSeconds(Number(value))
      setDraft(null)
      setSaved(true)
    } catch (error) {
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="settings-panel" aria-labelledby="countdown-settings-title">
      <h2 id="countdown-settings-title" className="settings-title">Cuenta regresiva</h2>
      <form className="countdown-settings" onSubmit={save}>
        <label htmlFor="countdown-seconds">Duración en segundos</label>
        <input id="countdown-seconds" type="number" min={minCountdownSeconds} max={maxCountdownSeconds} step="1"
          inputMode="numeric" required value={value} disabled={busy || !connected}
          onChange={(event) => { setDraft(event.target.value); setSaved(false); setError('') }} />
        <button type="submit" className="button button-main" disabled={busy || unchanged || !connected}>Guardar</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p className="meta" role="status">Duración guardada.</p>}
    </section>
  )
}

export default function Settings({ user, invited, openMembers, onSessionChange, onSignOut, signingOut, onBack, countdownSeconds, connected }) {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? 'dark')
  const lightTheme = theme === 'light'

  return (
    <section className="home-view" aria-labelledby="settings-title">
      <PageHeading id="settings-title" title="Ajustes">
        {onBack && <button type="button" className="button button-quiet" onClick={onBack}>Volver</button>}
      </PageHeading>
      <ProfileSettings user={user} invited={invited} onSessionChange={onSessionChange}
        onSignOut={onSignOut} signingOut={signingOut} />
      {(invited || user.role === 'coordinator') && <ChatNotificationSettings onSessionChange={onSessionChange} />}
      <section className="settings-panel" aria-labelledby="theme-title">
        <h2 id="theme-title" className="settings-title">Tema</h2>
        <button type="button" role="switch" aria-checked={lightTheme} aria-labelledby="theme-title"
          className="button settings-switch" onClick={() => {
            const selected = lightTheme ? 'dark' : 'light'
            changeTheme(selected)
            setTheme(selected)
          }}>
          <span aria-hidden="true" />
        </button>
      </section>
      {user.isAdmin && <CountdownSettings seconds={countdownSeconds} connected={connected} onSessionChange={onSessionChange} />}
      {(user.role === 'coordinator' || user.isAdmin) && <MembersSettings key={String(openMembers)}
        defaultOpen={openMembers} user={user} onSessionChange={onSessionChange} />}
    </section>
  )
}
