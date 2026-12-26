// Ajustes: perfil, instalación, notificaciones, tema, cuenta regresiva, botones de partes, resaltado y miembros, según los permisos.

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { maxCountdownSeconds, minCountdownSeconds } from '../../shared/projection-countdown.js'
import { defaultSongHighlight, highlightBlinks, highlightIntensity } from '../../shared/song-highlight.js'
import { saveCountdownSeconds, saveSongHighlight, saveSongParts } from './api.js'
import IconButton from './IconButton.jsx'
import InstallSteps from './InstallSteps.jsx'
import { canRequestInstallation, isAppleMobile, isInstalled, isRunningInstalled, requestInstallation, subscribeToInstallation } from './pwa-install.js'
import { useChatNotifications } from './useChatNotifications.js'
import MembersSettings from './MembersSettings.jsx'
import PageHeading from './PageHeading.jsx'
import ProfileSettings from './ProfileSettings.jsx'
import { blinkLines, currentTheme } from './song-highlight.js'
import { changeTheme } from './theme.js'

// Quien entró desde el navegador puede instalar la app después del registro.
function InstallSettings() {
  const installed = useSyncExternalStore(subscribeToInstallation, isInstalled)
  const canRequest = useSyncExternalStore(subscribeToInstallation, canRequestInstallation)
  if (installed) return null

  return (
    <section className="settings-panel" aria-labelledby="install-title">
      <h2 id="install-title" className="settings-title">Instalar la app</h2>
      {canRequest
        ? <button type="button" className="button button-main" onClick={() => requestInstallation().catch(() => {})}>Instalar</button>
        : <p className="meta settings-note"><InstallSteps /></p>}
    </section>
  )
}

function ChatNotificationSettings({ onSessionChange }) {
  const { supported, device, enabled, busy, error, toggle, retry } = useChatNotifications(onSessionChange)
  return (
    <section className="settings-panel" aria-labelledby="notification-title">
      <h2 id="notification-title" className="settings-title">Notificaciones</h2>
      <button type="button" role="switch" aria-checked={enabled} aria-labelledby="notification-title" className="button settings-switch"
        disabled={!device || busy} onClick={toggle}>
        <span aria-hidden="true" />
      </button>
      {!supported && <p className="meta settings-note">
        {isAppleMobile && !isRunningInstalled()
          ? 'En iPhone y iPad los avisos funcionan al abrir Ministros desde su icono en la pantalla de inicio.'
          : 'Este navegador no permite recibir avisos.'}
      </p>}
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

// El estado llega del servidor, así que el interruptor cambia cuando el cambio ya alcanzó a todos.
function SongPartsSettings({ enabled, connected, onSessionChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function toggle() {
    setBusy(true)
    setError('')
    try {
      await saveSongParts(!enabled)
    } catch (error) {
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="settings-panel" aria-labelledby="song-parts-title">
      <h2 id="song-parts-title" className="settings-title">Botones de partes</h2>
      <button type="button" role="switch" aria-checked={enabled} aria-labelledby="song-parts-title"
        className="button settings-switch" disabled={busy || !connected} onClick={toggle}>
        <span aria-hidden="true" />
      </button>
      <p className="meta settings-note">Coro, puente y demás partes de la canción proyectada. Solo el coordinador ve los botones. Al tocar uno, el equipo ve dónde van.</p>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}

function HighlightRange({ label, unit = '', value, limits, step = 1, onChange }) {
  const id = useId()
  return (
    <div className="highlight-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" {...limits} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <output htmlFor={id}>{value}{unit}</output>
    </div>
  )
}

// Color, intensidad, parpadeos y velocidad para cada tema. La muestra parpadea con cada cambio, antes de guardar.
function SongHighlightSettings({ highlight, connected, onSessionChange }) {
  const [theme, setTheme] = useState(currentTheme)
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const sample = useRef(null)
  const stopBlinking = useRef(null)
  const values = draft ?? highlight
  const { color, intensity, blinks, speed } = values[theme]
  const unchanged = JSON.stringify(values) === JSON.stringify(highlight)

  function play() {
    stopBlinking.current?.()
    stopBlinking.current = blinkLines(sample.current, values[theme])
  }

  // Espera a que la persona termine de mover el control.
  useEffect(() => {
    const style = { color, intensity, blinks, speed }
    const timer = setTimeout(() => {
      stopBlinking.current?.()
      stopBlinking.current = blinkLines(sample.current, style)
    }, 250)
    return () => clearTimeout(timer)
  }, [theme, color, intensity, blinks, speed])

  function change(style) {
    setDraft({ ...values, [theme]: { ...values[theme], ...style } })
    setSaved(false)
    setError('')
  }

  async function save(event) {
    event.preventDefault()
    if (busy || unchanged || !connected) return
    setBusy(true)
    setError('')
    try {
      await saveSongHighlight(values)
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
    <section className="settings-panel" aria-labelledby="song-highlight-title">
      <h2 id="song-highlight-title" className="settings-title">Resaltado de partes</h2>
      <form className="highlight-settings" onSubmit={save}>
        <div className="view-switch view-switch-icons" role="group" aria-label="Tema que se configura" data-secondary={theme === 'light'}>
          {[['dark', 'Oscuro'], ['light', 'Claro']].map(([id, label]) => (
            <button key={id} type="button" className="view-switch-option" aria-pressed={theme === id} onClick={() => setTheme(id)}>{label}</button>
          ))}
        </div>
        <div ref={sample} className="highlight-sample" data-sample={theme}>
          <div><span className="song-line"><b>G</b>          <b>D</b>       <b>Em</b></span></div>
          <div><span className="song-line">Santo, santo, tú eres</span></div>
        </div>
        <div className="highlight-field">
          <label htmlFor="highlight-color">Color</label>
          <input id="highlight-color" type="color" value={color} onChange={(event) => change({ color: event.target.value })} />
        </div>
        <HighlightRange label="Intensidad" unit=" %" value={intensity} limits={highlightIntensity} step={5}
          onChange={(intensity) => change({ intensity })} />
        <HighlightRange label="Parpadeos" value={blinks} limits={highlightBlinks} onChange={(blinks) => change({ blinks })} />
        <div className="highlight-field">
          <label htmlFor="highlight-speed">Velocidad</label>
          <select id="highlight-speed" value={speed} onChange={(event) => change({ speed: event.target.value })}>
            <option value="slow">Lenta</option>
            <option value="normal">Normal</option>
            <option value="fast">Rápida</option>
          </select>
        </div>
        <div className="highlight-actions">
          <button type="submit" className="button button-main" disabled={busy || unchanged || !connected}>Guardar</button>
          <IconButton icon="play" label="Probar" onClick={play} />
          <IconButton icon="refresh" label="Volver a los valores iniciales de este tema" disabled={busy}
            onClick={() => change(defaultSongHighlight[theme])} />
        </div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p className="meta settings-note" role="status">Resaltado guardado para todo el equipo.</p>}
    </section>
  )
}

export default function Settings({ user, invited, openMembers, onSessionChange, onSignOut, signingOut, onBack, countdownSeconds, songParts, songHighlight, connected }) {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? 'dark')
  const lightTheme = theme === 'light'

  return (
    <section className="home-view" aria-labelledby="settings-title">
      <PageHeading id="settings-title" title="Ajustes">
        {onBack && <button type="button" className="button button-quiet" onClick={onBack}>Volver</button>}
      </PageHeading>
      <ProfileSettings user={user} invited={invited} onSessionChange={onSessionChange}
        onSignOut={onSignOut} signingOut={signingOut} />
      <InstallSettings />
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
      {user.isAdmin && <SongPartsSettings enabled={songParts} connected={connected} onSessionChange={onSessionChange} />}
      {user.isAdmin && songParts && songHighlight && <SongHighlightSettings highlight={songHighlight} connected={connected}
        onSessionChange={onSessionChange} />}
      {(user.role === 'coordinator' || user.isAdmin) && <MembersSettings key={String(openMembers)}
        defaultOpen={openMembers} user={user} onSessionChange={onSessionChange} />}
    </section>
  )
}
