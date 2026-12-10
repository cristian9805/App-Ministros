import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { defaultCountdownSeconds } from '../../shared/projection-countdown.js'
import { getSession, logout, saveSetlist, sendAction } from './api.js'
import BrandMark from './BrandMark.jsx'
import CapoSelect from './CapoSelect.jsx'
import ChoiceGrid from './ChoiceGrid.jsx'
import EventCalendar from './EventCalendar.jsx'
import GroupChat from './GroupChat.jsx'
import GuitarSongSheet from './GuitarSongSheet.jsx'
import { MusicalPositionContext } from './useDefaultChordPiano.js'
import IconButton from './IconButton.jsx'
import LoginForm from './LoginForm.jsx'
import PageHeading from './PageHeading.jsx'
import ProjectionSetlist from './ProjectionSetlist.jsx'
import RegistrationWelcome from './RegistrationWelcome.jsx'
import RegisterForm from './RegisterForm.jsx'
import QuickNav from './QuickNav.jsx'
import ServiceSetlist from './ServiceSetlist.jsx'
import Settings from './Settings.jsx'
import SongSheet from './SongSheet.jsx'
import SongCountdown from './SongCountdown.jsx'
import { motionAllowed } from './motion.js'
import { quickNavIndex } from './navigation.js'
import { readInstallHandoff, rememberInstallHandoff } from './pwa-install.js'
import { formatSongKey, toSharpTone } from './song-key.js'
import { enableGrantedChatNotifications, needsInstalledNotificationSetup, reconcileChatNotifications } from './useChatNotifications.js'
import { useLiveService } from './useLiveService.js'
import './App.css'

// La pantalla de proyección no descarga el editor hasta que el coordinador lo abre.
const SongEditor = lazy(() => import('./SongEditor.jsx'))
const ChordLibrary = lazy(() => import('./ChordLibrary.jsx'))

const startupMinimumMs = 2000
const sessionTimeoutMs = 10000

function StartupScreen({ needsPermission, onPermissionDecision }) {
  const automaticRequest = useRef(null)
  const decisionHandled = useRef(false)
  const [requesting, setRequesting] = useState(false)
  const [showPermissionButton, setShowPermissionButton] = useState(false)
  const [permissionMessage, setPermissionMessage] = useState('')

  const handleDecision = useCallback((decision) => {
    if (decision !== 'granted' && decision !== 'denied') return false
    if (!decisionHandled.current) {
      decisionHandled.current = true
      onPermissionDecision(decision)
    }
    return true
  }, [onPermissionDecision])

  useEffect(() => {
    if (!needsPermission) return
    let active = true
    // El botón solo es necesario si el aviso automático termina sin una decisión.
    automaticRequest.current ??= Promise.resolve().then(() => Notification.requestPermission())
    automaticRequest.current.then((decision) => {
      if (!active) return
      if (decision === 'denied' && Notification.permission === 'default') setShowPermissionButton(true)
      else if (!handleDecision(decision)) setShowPermissionButton(true)
    }, () => {
      if (!active) return
      setShowPermissionButton(true)
    })
    return () => {
      active = false
    }
  }, [handleDecision, needsPermission])

  async function requestNotifications() {
    if (requesting) return
    setRequesting(true)
    setPermissionMessage('')
    try {
      const decision = await Notification.requestPermission()
      if (!handleDecision(decision)) setPermissionMessage('Vuelve a abrir el aviso y elige si quieres recibir notificaciones.')
    } catch {
      setPermissionMessage('No se pudo abrir el permiso. Intenta de nuevo.')
    } finally {
      setRequesting(false)
    }
  }

  return (
    <main className="startup-screen" aria-label="Ministros">
      <div className="startup-content">
        <BrandMark className="startup-mark" />
        <h1>Ministros</h1>
        <div className="startup-indicator" aria-hidden="true"><span /></div>
        {needsPermission ? (
          <>
            {showPermissionButton && <button type="button" className="button button-main" disabled={requesting} onClick={requestNotifications}>
              Activar notificaciones
            </button>}
            <p role="status">{requesting || !showPermissionButton ? 'Esperando tu respuesta…' : permissionMessage}</p>
          </>
        ) : <p role="status">Iniciando…</p>}
      </div>
    </main>
  )
}

function Brand({ showName }) {
  return (
    <div className="brand">
      <BrandMark label={showName ? undefined : 'Ministros'} />
      {showName && <span className="brand-name">Ministros</span>}
    </div>
  )
}

function PanelHeader({ title, children }) {
  return <div className="panel-header"><h2>{title}</h2>{children}</div>
}

function CoordinatorView({ session, snapshot, view, navigate, connected, calendarVersion, disabled, act, changeSetlist, onSessionChange,
  onImportSaved, countdownNotice, countdownSeconds }) {
  const [editor, setEditor] = useState(null)
  const [guitarSelected, setGuitarSelected] = useState(false)
  const { service, repertoire, setlist } = snapshot
  const activeSong = service?.song
  const attendees = service?.event
    ? session.musicians.filter(({ id }) => service.event.participantIds.includes(id)) : session.musicians

  return (
    <>
      {view === 'home' && (
        <div className="home-view">
          {service && (
            <div className="view-switch" role="group" aria-label="Vista de la proyección" data-secondary={guitarSelected}>
              <button type="button" className="view-switch-option" aria-pressed={!guitarSelected}
                onClick={() => setGuitarSelected(false)}>Banda</button>
              <button type="button" className="view-switch-option" aria-pressed={guitarSelected}
                onClick={() => setGuitarSelected(true)}>Guitarra</button>
            </div>
          )}
          {activeSong ? (
            <section className="active-chart" aria-label={guitarSelected ? 'Partitura personal de guitarra' : 'Canción en pantalla'}>
              {guitarSelected ? (
                <GuitarSongSheet key={`${service.id}:${activeSong.id}:${activeSong.revision}`} projectedSong={activeSong}
                  userId={session.user.id} tones={session.tones} onSessionChange={onSessionChange} reconnecting={!connected}
                  countdownNotice={countdownNotice} />
              ) : <SongSheet song={activeSong} className="projected-sheet" allowFullscreen reconnecting={!connected} countdownNotice={countdownNotice}
                fullscreenTools={<ProjectionSetlist songIds={setlist.songIds} repertoire={repertoire} activeSongId={service.songId}
                  disabled={disabled} reconnecting={!connected} countdownSeconds={countdownSeconds}
                  onSelect={(songId, timed) => act(timed ? 'countdown' : 'song', { songId })} />} toneControl={
                <div className="live-tone">
                  <ChoiceGrid label="Tono" title="Elegir el tono que debe sonar" value={toSharpTone(activeSong.tone)} allowReselect
                    valueLabel={formatSongKey(activeSong.tone, activeSong.mode)} disabled={disabled}
                    options={session.tones.map(({ id }) => ({ value: id, label: formatSongKey(id, activeSong.mode),
                      original: id === toSharpTone(activeSong.originalTone) }))}
                    onChange={(tone) => act('tone', { songId: activeSong.id, tone })} />
                  <CapoSelect value={activeSong.capo} savedCapo={activeSong.originalCapo} disabled={disabled}
                    onReset={() => act('reset-song', { songId: activeSong.id })}
                    onChange={(capo) => act('capo', { songId: activeSong.id, capo })} />
                </div>
              } />}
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
              <h2>{service?.event?.name ?? 'Servicio en vivo'}</h2>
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
              <span className="meta" aria-live="polite">{service ? `${service.joinedIds.length} de ${attendees.length} se unieron` : `${attendees.length} músicos`}</span>
            </PanelHeader>
            <ul className="panel-list">
              {attendees.map((musician) => {
                const joined = service?.joinedIds.includes(musician.id)
                return (
                  <li className="list-row" key={musician.id}>
                    <span className="avatar" aria-hidden="true">{musician.name.split(' ').map((word) => word[0]).join('')}</span>
                    <span className="row-text user-identity"><strong>{musician.name}</strong><small>{musician.role}</small></span>
                    {service && <span className={`badge ${joined ? 'success' : 'neutral'}`}>{joined ? 'Se unió' : 'Pendiente'}</span>}
                  </li>
                )
              })}
            </ul>
          </section>
        </div>
      )}
      {view === 'list' && (
        <ServiceSetlist service={service} setlist={setlist} repertoire={repertoire} userId={session.user.id} onSessionChange={onSessionChange}
          disabled={disabled} act={act} changeSetlist={changeSetlist} onImport={() => setEditor({})} onEdit={(id) => setEditor({ id })}
          countdownSeconds={countdownSeconds} />
      )}
      {view === 'events' && (
        <EventCalendar canManage version={calendarVersion} onSessionChange={onSessionChange} />
      )}
      {editor && (
        <Suspense fallback={<p role="status" className="meta">Cargando editor de canciones.</p>}>
          <SongEditor id={editor.id} tones={session.tones} onClose={() => setEditor(null)} onSessionChange={onSessionChange} onImportSaved={onImportSaved} />
        </Suspense>
      )}
    </>
  )
}

// La confirmación de asistencia llega por el mismo canal que la proyección.
function MusicianView({ session, service, connected, countdownNotice }) {
  if (!service) {
    return (
      <section className="service-banner musician-standby">
        <div className="banner-content">
          <span className="badge standby">{connected ? 'En espera' : 'Reconectando'}</span>
          <h2>{connected ? 'Ya estás conectado' : 'Recuperando la conexión'}</h2>
          <p>{connected
            ? `Cuando ${session.leader} empiece a transmitir, la canción aparecerá aquí automáticamente.`
            : 'La app está intentando volver a conectarse al servicio.'}</p>
        </div>
      </section>
    )
  }

  if (!service.joined) {
    return (
      <section className="service-banner">
        <div className="banner-content">
          <span className="badge live">En vivo</span>
          <h2>{session.leader} ha iniciado el servicio</h2>
          <p role="status">Incorporándote al servicio…</p>
        </div>
      </section>
    )
  }

  const song = service.song
  return (
    <>
      {song ? <SongSheet song={song} className="projected-sheet" allowFullscreen reconnecting={!connected} countdownNotice={countdownNotice} /> : (
        <section className="panel waiting">
          <h2>Esperando la primera canción</h2>
          <p>La letra y los acordes aparecerán aquí.</p>
        </section>
      )}
    </>
  )
}

function MusicianPages({ session, snapshot, view, connected, calendarVersion, onSessionChange, countdownNotice }) {
  const { service, repertoire, setlist } = snapshot

  if (view === 'events') return <EventCalendar version={calendarVersion} onSessionChange={onSessionChange} />
  if (view === 'list') {
    return setlist ? <ServiceSetlist service={service} setlist={setlist} repertoire={repertoire}
      userId={session.user.id} onSessionChange={onSessionChange} />
      : <><PageHeading title="Canciones" /><p className="panel waiting" role="status">Esperando la lista del servicio.</p></>
  }
  return <MusicianView session={session} service={service} connected={connected} countdownNotice={countdownNotice} />
}

function Header({ children, showBrandName = true }) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Brand showName={showBrandName} />
        {children}
      </div>
    </header>
  )
}

// El perfil asignado por el servidor determina la vista. La API verifica los permisos de cada orden.
function LiveApp({ session, onSessionChange }) {
  const { snapshot, connected, calendarVersion, applySetlist, chatVersion, chatChangeVersion, chatReadId, chatHistoryFloor, applyChatHistoryFloor,
    unreadCount, markChatRead } = useLiveService(session.user.id, onSessionChange)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [view, setView] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('view')
    return ['chat', 'chords', 'members'].includes(requested) ? requested : 'home'
  })
  const layout = useRef(null)
  const previousView = useRef(view)

  useLayoutEffect(() => {
    const from = previousView.current
    previousView.current = view
    if (from === view || !motionAllowed()) return
    const fromIndex = quickNavIndex(from)
    const toIndex = quickNavIndex(view)
    const direction = fromIndex < 0 || toIndex < 0 ? 0 : Math.sign(toIndex - fromIndex)

    // Solo la navegación anima la vista. Los cambios del servicio en vivo se muestran al instante.
    const transition = layout.current?.animate?.([
      { opacity: .48, transform: `translate(${direction * 12}px, ${direction ? 0 : 5}px)`, easing: 'ease-out' },
      { opacity: 1, transform: `translateX(${direction * -1.5}px)`, offset: .79, easing: 'ease-out' },
      { opacity: 1, transform: 'translateX(0)' },
    ], 225)

    return () => transition?.cancel()
  }, [view])
  const isCoordinator = session.user.role === 'coordinator'
  const canUseMusic = isCoordinator || session.invited
  const canNavigate = canUseMusic
  const service = snapshot?.service
  const joiningServiceId = !isCoordinator && session.invited && connected && !service?.joined ? service?.id : undefined

  useEffect(() => {
    if (!joiningServiceId) return
    const controller = new AbortController()
    let retry

    async function join() {
      try {
        await sendAction('join', { serviceId: joiningServiceId }, controller.signal)
      } catch (error) {
        if (controller.signal.aborted) return
        if (error.status === 401) onSessionChange(null)
        else if (!error.status || error.status >= 500 || error.status === 429) retry = setTimeout(join, 2000)
      }
    }

    join()
    return () => {
      controller.abort()
      clearTimeout(retry)
    }
  }, [joiningServiceId, onSessionChange])

  function navigate(nextView) {
    setView(nextView)
    const url = new URL(window.location.href)
    if (url.searchParams.has('view') && nextView !== url.searchParams.get('view')) {
      url.searchParams.delete('view')
      window.history.replaceState(null, '', url)
    }
    window.scrollTo(0, 0)
  }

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

  const homePage = canUseMusic && view === 'home'
  const settingsOpen = view === 'settings' || (view === 'members' && canNavigate)
  const countdown = service?.countdown
  const countdownSeconds = snapshot?.countdownSeconds ?? defaultCountdownSeconds
  const countdownNotice = canUseMusic && countdown && (
    <SongCountdown key={countdown.endsAt} countdown={countdown} connected={connected} disabled={!connected || pending}
      onCancel={isCoordinator ? () => act('cancel-countdown', { endsAt: countdown.endsAt, songId: countdown.songId }) : undefined} />
  )

  return (
    <>
      <Header showBrandName={false}>
        <div className="topbar-actions">
          <span className={`connection ${connected ? 'online' : ''}`} role="status">
            {connected ? 'Conectado' : (snapshot ? 'Reconectando…' : 'Conectando…')}
          </span>
          <IconButton icon="settings" label="Ajustes" className="button-quiet topbar-settings"
            aria-current={settingsOpen ? 'page' : undefined} onClick={() => navigate('settings')} />
        </div>
      </Header>
      <main ref={layout} className={`layout${canNavigate ? ' layout-with-nav' : ''}${isCoordinator ? '' : ' musician-layout'}`}>
        {homePage && <PageHeading title="Inicio" />}
        {countdownNotice && <div className="song-countdown-global">{countdownNotice}</div>}
        {error && <p className="error" role="alert">{error}</p>}
        {settingsOpen ? (
          <Settings user={session.user} invited={session.invited} openMembers={view === 'members'} onSessionChange={onSessionChange}
            countdownSeconds={countdownSeconds} connected={connected}
            signingOut={pending} onSignOut={signOut} onBack={canNavigate ? undefined : () => navigate('home')} />
        ) : !canNavigate ? (
          <><PageHeading title="Sin convocatoria" /><p className="panel waiting">Tu cuenta no está convocada para este servicio.</p></>
        ) : view === 'chat' ? (
          <GroupChat key={chatHistoryFloor} user={session.user} connected={connected} chatVersion={chatVersion} chatChangeVersion={chatChangeVersion}
            readId={chatReadId} onHistoryCleared={applyChatHistoryFloor}
            onSessionChange={onSessionChange} onRead={markChatRead} />
        ) : view === 'chords' ? (
          <Suspense fallback={<p className="meta" role="status">Cargando biblioteca de acordes.</p>}>
            <ChordLibrary />
          </Suspense>
        ) : !snapshot ? (
          <>{!homePage && <PageHeading title={view === 'events' ? 'Eventos' : 'Canciones'} />}
            <section className="panel waiting"><p role="status">Esperando conexión con el servidor.</p></section></>
        ) : isCoordinator ? (
          <CoordinatorView
            session={{ ...session, musicians: snapshot.musicians ?? session.musicians }}
            snapshot={snapshot}
            view={view}
            navigate={navigate}
            connected={connected}
            calendarVersion={calendarVersion}
            disabled={!connected || pending}
            act={act}
            changeSetlist={(value) => send(() => saveSetlist(value))}
            onSessionChange={onSessionChange}
            onImportSaved={applySetlist}
            countdownNotice={countdownNotice}
            countdownSeconds={countdownSeconds}
          />
        ) : (
          <MusicianPages session={session} snapshot={snapshot} view={view} connected={connected}
            calendarVersion={calendarVersion} onSessionChange={onSessionChange} countdownNotice={countdownNotice} />
        )}
      </main>
      {canNavigate && <QuickNav view={view} onNavigate={navigate} unreadCount={unreadCount} />}
    </>
  )
}

export default function App() {
  const [session, setSession] = useState(undefined)
  const [startupElapsed, setStartupElapsed] = useState(false)
  const [creating, setCreating] = useState(false)
  const [showWelcome, setShowWelcome] = useState(false)
  const [pendingNotificationUser, setPendingNotificationUser] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  const loadSignedInSession = useCallback((next) => {
    setSession(next)
    // Solo la respuesta de la solicitud cierra la espera. El temporizador puede
    // volver a renderizar justo cuando el navegador está actualizando el permiso.
    setPendingNotificationUser(next && needsInstalledNotificationSetup() ? next.user.id : null)
  }, [])

  useEffect(() => {
    // El tiempo visual de arranque corre en paralelo con la consulta de sesión.
    const timer = window.setTimeout(() => setStartupElapsed(true), startupMinimumMs)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const timeout = window.setTimeout(() => {
      controller.abort()
      setError('El servidor tardó demasiado en responder.')
    }, sessionTimeoutMs)

    getSession(signal).then((session) => {
      if (!signal.aborted) loadSignedInSession(session)
    }).catch((error) => {
      if (signal.aborted) return
      if (error.status === 401) setSession(null)
      else setError('No se pudo conectar con el servidor.')
    }).finally(() => window.clearTimeout(timeout))

    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [attempt, loadSignedInSession])

  function retry() {
    setError('')
    setAttempt((value) => value + 1)
  }

  function signIn(session) {
    setCreating(false)
    loadSignedInSession(session)
  }

  const userId = session?.user.id
  const canUseChat = Boolean(session && (session.invited || session.user.role === 'coordinator'))
  useEffect(() => {
    if (!userId || !canUseChat) return
    const controller = new AbortController()
    reconcileChatNotifications(userId, controller.signal).catch(() => {
      // El chat sigue disponible si falla la comprobación de avisos del navegador.
    })
    return () => controller.abort()
  }, [userId, canUseChat])

  const finishPermissionSetup = useCallback((decision) => {
    setPendingNotificationUser(null)
    if (decision === 'granted') activateChatNotifications()
  }, [])
  const needsPermission = Boolean(userId && pendingNotificationUser === userId)
  const welcome = showWelcome || Boolean(userId && readInstallHandoff(userId))
  if (!startupElapsed || (session === undefined && !error) || needsPermission) {
    return <StartupScreen needsPermission={needsPermission} onPermissionDecision={finishPermissionSetup} />
  }
  if (session && !welcome) return (
    <MusicalPositionContext value={session.user.position ?? ''}>
      <LiveApp key={`${session.user.id}:${session.user.role}:${session.user.isAdmin}`}
        session={session} onSessionChange={setSession} />
    </MusicalPositionContext>
  )

  return (
    <>
      <Header />
      <main className={session && welcome ? 'layout welcome-layout' : 'layout'}>
        {session && welcome ? (
          <RegistrationWelcome key={session.user.id} user={session.user} onContinue={() => setShowWelcome(false)} />
        ) : error ? (
          <section className="panel login-panel">
            <h1>Servicio en vivo</h1>
            <p className="error" role="alert">{error}</p>
            <button className="button button-main" onClick={retry}>Reintentar</button>
          </section>
        ) : creating ? (
          <RegisterForm onRegister={(newSession) => {
            rememberInstallHandoff(newSession.user.id, 'pending')
            setShowWelcome(true)
            signIn(newSession)
            activateChatNotifications()
          }} onBack={() => setCreating(false)} />
        ) : (
          <LoginForm onLogin={signIn} onCreateAccount={() => setCreating(true)} />
        )}
      </main>
    </>
  )
}

function activateChatNotifications() {
  enableGrantedChatNotifications().catch((error) => {
    console.warn('No se pudieron activar las notificaciones de chat.', error.message)
  })
}
