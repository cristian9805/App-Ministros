import { useState } from 'react'
import { useChatNotifications } from './useChatNotifications.js'
import MembersSettings from './MembersSettings.jsx'
import PageHeading from './PageHeading.jsx'
import { changeTheme } from './theme.js'

export default function Settings({ user, openMembers, onSessionChange }) {
  const { supported, device, enabled, busy, error, toggle, retry } = useChatNotifications(onSessionChange)
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? 'dark')
  const lightTheme = theme === 'light'

  return (
    <section className="home-view" aria-labelledby="settings-title">
      <PageHeading id="settings-title" title="Ajustes" />
        <section className="settings-panel" aria-labelledby="notification-title">
          <h2 id="notification-title">Notificaciones de Chat</h2>
          <button type="button" role="switch" aria-checked={enabled} aria-labelledby="notification-title" className="button settings-switch"
            disabled={!device || busy} onClick={toggle}>
            <span aria-hidden="true" />
          </button>
          {error && <p className="error" role="alert">{error}</p>}
          {supported && !device && error && (
            <button type="button" className="button button-quiet" onClick={retry}>Reintentar</button>
          )}
        </section>
      <section className="settings-panel" aria-labelledby="theme-title">
        <h2 id="theme-title">Tema claro</h2>
        <button type="button" role="switch" aria-checked={lightTheme} aria-labelledby="theme-title"
          className="button settings-switch" onClick={() => {
            const selected = lightTheme ? 'dark' : 'light'
            changeTheme(selected)
            setTheme(selected)
          }}>
          <span aria-hidden="true" />
        </button>
      </section>
      {(user.role === 'coordinator' || user.isAdmin) && <MembersSettings key={String(openMembers)}
        defaultOpen={openMembers} user={user} onSessionChange={onSessionChange} />}
    </section>
  )
}
