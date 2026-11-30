import { lazy, Suspense, useEffect, useState } from 'react'
import { getSession, logout, saveSetlist, sendAction } from './api.js'
import CapoSelect from './CapoSelect.jsx'
import EventCalendar, { EventReminders } from './EventCalendar.jsx'
import IconButton from './IconButton.jsx'
import LoginForm from './LoginForm.jsx'
import QuickNav from './QuickNav.jsx'
import ServiceSetlist from './ServiceSetlist.jsx'
import SongSheet from './SongSheet.jsx'
import { useLiveService } from './useLiveService.js'
import './App.css'

// La pantalla de proyección no descarga el editor hasta que el coordinador lo abre.
const SongEditor = lazy(() => import('./SongEditor.jsx'))

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        <span /><span /><span />
      </span>
      <span>Ministros <small>de Adoración</small></span>
    </div>
  )
}

function PanelHeader({ title, children }) {
  return <div className="panel-header"><h2>{title}</h2>{children}</div>
}

function CoordinatorView({ session, snapshot, disabled, pending, act, changeSetlist, onSessionChange, onImportSaved, onSignOut }) {
  const [editor, setEditor] = useState(null)
  const [view, setView] = useState('home')
  const { service, repertoire, setlist } = snapshot
  const activeSong = service?.song

  function navigate(nextView) {
    setView(nextView)
    window.scrollTo(0, 0)
  }

  return (
    <>
      {view === 'home' && (
        <div className="home-view">
          {activeSong ? (
            <section className="active-chart" aria-label="Canción en pantalla">
              <SongSheet song={activeSong} className="projected-sheet" toneControl={
                <div className="live-tone">
                  <select aria-label="Tono en vivo" value={activeSong.tone} disabled={disabled}
                    onChange={(event) => act('tone', { songId: activeSong.id, tone: event.target.value })}>
                    {session.tones.map(({ id }) => <option key={id} value={id}>Tono {id}{id === activeSong.originalTone ? ' · Original' : ''}</option>)}
                  </select>
                  <CapoSelect value={activeSong.capo} disabled={disabled}
                    onChange={(event) => act('capo', { songId: activeSong.id, capo: Number(event.target.value) })} />
                </div>
              } />
            </section>
          ) : service && (
            <section className="panel waiting">
              <h2>Esperando la primera canción</h2>
              <button type="button" className="button button-quiet" onClick={() => navigate('list')}>Ir a Canciones</button>
            </section>
          )}
          <section className="service-banner">
            <div className="banner-content">
              <span className={`badge ${service ? 'live' : 'standby'}`}>{service ? 'En vivo' : 'En espera'}</span>
              <h1>Servicio en vivo</h1>
              <p>{service ? 'Selecciona una canción para compartirla con el equipo.' : 'Inicia el servicio cuando el equipo esté listo.'}</p>
            </div>
            {service ? (
              <IconButton icon="stop" label="Finalizar servicio" className="button-stop" disabled={disabled} onClick={() => act('end')} />
            ) : (
              <IconButton icon="play" label="Iniciar servicio" className="banner-primary" disabled={disabled} onClick={() => act('start')} />
            )}
          </section>
          <section className="panel">
            <PanelHeader title="Equipo convocado">
              <span className="meta" aria-live="polite">{service ? `${service.joinedIds.length} de ${session.musicians.length} se unieron` : `${session.musicians.length} músicos`}</span>
            </PanelHeader>
            <ul className="panel-list">
              {session.musicians.map((musician) => {
                const joined = service?.joinedIds.includes(musician.id)
                return (
                  <li className="list-row" key={musician.id}>
                    <span className="avatar" aria-hidden="true">{musician.name.split(' ').map((word) => word[0]).join('')}</span>
                    <span className="row-text"><strong>{musician.name}</strong><small>{musician.role}</small></span>
                    {service && <span className={`badge ${joined ? 'success' : 'neutral'}`}>{joined ? 'Se unió' : 'Pendiente'}</span>}
                  </li>
                )
              })}
            </ul>
          </section>
          <div className="account-bar">
            <p><strong>{session.user.name}</strong><span>Coordinador</span></p>
            <IconButton icon="logout" label="Cerrar sesión" disabled={pending} onClick={onSignOut} />
          </div>
        </div>
      )}
      {(view === 'list' || view === 'search') && (
        <ServiceSetlist key={view} searchable={view === 'search'} service={service} setlist={setlist} repertoire={repertoire}
          disabled={disabled} act={act} changeSetlist={changeSetlist} onImport={() => setEditor({})} onEdit={(id) => setEditor({ id })} />
      )}
      {view === 'events' && (
        <EventCalendar musicians={session.musicians} onSessionChange={onSessionChange} />
      )}
      {view === 'chat' && (
        <section className="panel waiting">
          <h1>Chat del grupo</h1>
          <p>Próximamente.</p>
        </section>
      )}
      <QuickNav view={view} onNavigate={navigate} />
      {editor && (
        <Suspense fallback={<p role="status" className="meta">Cargando editor de canciones.</p>}>
          <SongEditor id={editor.id} tones={session.tones} onClose={() => setEditor(null)} onSessionChange={onSessionChange} onImportSaved={onImportSaved} />
        </Suspense>
      )}
    </>
  )
}

// Cada músico pasa por tres estados: espera, invitación y participación confirmada.
function MusicianView({ session, service, disabled, act }) {
  if (!service) {
    return (
      <section className="service-banner">
        <div className="banner-content">
          <span className="badge standby">En espera</span>
          <h1>Hola, {session.user.name.split(' ')[0]}</h1>
          <p>Verás un aviso aquí cuando {session.leader} inicie el servicio.</p>
        </div>
      </section>
    )
  }

  if (!service.joined) {
    return (
      <section className="service-banner">
        <div className="banner-content">
          <span className="badge live">En vivo</span>
          <h1>{session.leader} ha iniciado el servicio</h1>
          <p>Únete para seguir la letra y los acordes del repertorio.</p>
        </div>
        <button type="button" className="button banner-primary" disabled={disabled} onClick={() => act('join')}>Unirse</button>
      </section>
    )
  }

  const song = service.song
  return (
    <>
      {song ? <SongSheet song={song} className="projected-sheet" /> : (
        <section className="panel waiting">
          <h2>Esperando la primera canción</h2>
          <p>La letra y los acordes aparecerán aquí.</p>
        </section>
      )}
    </>
  )
}

function Header({ children }) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Brand />
        {children}
      </div>
    </header>
  )
}

// El perfil asignado por el servidor determina la vista. La API verifica los permisos de cada orden.
function LiveApp({ session, onSessionChange }) {
  const { snapshot, connected, applySetlist } = useLiveService(session.user.id, onSessionChange)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [showEvents, setShowEvents] = useState(false)
  const isCoordinator = session.user.role === 'coordinator'
  const service = snapshot?.service

  async function send(operation) {
    setPending(true)
    setError('')
    try {
      await operation()
      return true
    } catch (error) {
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
      return false
    } finally {
      setPending(false)
    }
  }

  function act(action, details = {}) {
    // El servidor valida a qué servicio corresponde la orden. La UI se actualiza con el evento.
    return send(() => sendAction(action, { serviceId: service?.id, ...details }))
  }

  async function signOut() {
    setPending(true)
    setError('')
    try {
      await logout()
      onSessionChange(null)
    } catch (error) {
      setError(error.message)
      setPending(false)
    }
  }

  return (
    <>
      <Header>
        <span className={`connection ${connected ? 'online' : ''}`} role="status">
          {connected ? 'Conectado' : (snapshot ? 'Reconectando…' : 'Conectando…')}
        </span>
      </Header>
      <main className={`layout${isCoordinator ? ' layout-with-nav' : ' musician-layout'}`}>
        {!isCoordinator && <div className="account-bar">
          <p><strong>{session.user.name}</strong><span>Músico</span></p>
          <div className="editor-actions">
            {session.invited && (
              <IconButton icon={showEvents ? 'home' : 'events'} label={showEvents ? 'Volver a inicio' : 'Mis eventos'}
                onClick={() => setShowEvents(!showEvents)} />
            )}
            <IconButton icon="logout" label="Cerrar sesión" disabled={pending} onClick={signOut} />
          </div>
        </div>}
        {error && <p className="error" role="alert">{error}</p>}
        {!isCoordinator && session.invited && <EventReminders />}
        {!(isCoordinator || session.invited) ? (
          <section className="panel waiting"><h1>Sin convocatoria</h1><p>Tu cuenta no está convocada para este servicio.</p></section>
        ) : showEvents ? (
          <EventCalendar onSessionChange={onSessionChange} />
        ) : !snapshot ? (
          <section className="panel waiting"><h1>Servicio en vivo</h1><p>Esperando conexión con el servidor.</p></section>
        ) : isCoordinator ? (
          <CoordinatorView
            session={session}
            snapshot={snapshot}
            disabled={!connected || pending}
            pending={pending}
            act={act}
            changeSetlist={(value) => send(() => saveSetlist(value))}
            onSessionChange={onSessionChange}
            onImportSaved={applySetlist}
            onSignOut={signOut}
          />
        ) : (
          <MusicianView session={session} service={service} disabled={!connected || pending} act={act} />
        )}
      </main>
    </>
  )
}

export default function App() {
  const [session, setSession] = useState(undefined)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getSession(controller.signal).then(setSession).catch((error) => {
      if (controller.signal.aborted) return
      if (error.status === 401) setSession(null)
      else setError('No se pudo conectar con el servidor.')
    })
    return () => controller.abort()
  }, [attempt])

  function retry() {
    setError('')
    setAttempt((value) => value + 1)
  }

  if (session) return <LiveApp key={session.user.id} session={session} onSessionChange={setSession} />

  return (
    <>
      <Header />
      <main className="layout">
        {session === null ? <LoginForm onLogin={setSession} /> : (
          <section className="panel login-panel">
            <h1>Servicio en vivo</h1>
            {error ? (
              <>
                <p className="error" role="alert">{error}</p>
                <button className="button button-main" onClick={retry}>Reintentar</button>
              </>
            ) : <p role="status">Comprobando la sesión…</p>}
          </section>
        )}
      </main>
    </>
  )
}
