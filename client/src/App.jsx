// Estructura de la app: sesión, arranque, encabezado, barra inferior y la vista de cada rol.

import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { defaultCountdownSeconds } from '../../shared/projection-countdown.js'
import { defaultSongHighlight } from '../../shared/song-highlight.js'
import { deleteSong, getSession, logout, saveSetlist, saveToday, sendAction } from './api.js'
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
import StartupScreen from './StartupScreen.jsx'
import { motionAllowed } from './motion.js'
import { SongHighlightContext } from './song-highlight.js'
import { quickNavIndex } from './navigation.js'
import { pagesSlide } from './page-transition.js'
import { readInstallHandoff, rememberInstallHandoff, rememberNotificationAnswer } from './pwa-install.js'
import { formatSongKey, toSharpTone } from './song-key.js'
import { needsInstalledNotificationSetup, reconcileChatNotifications } from './useChatNotifications.js'
import { deviceId } from './song-parts.js'
import { useLiveService } from './useLiveService.js'
import { useViewHistory } from './useViewHistory.js'
import './App.css'

// La pantalla de proyección no descarga el editor hasta que el coordinador lo abre.
const SongEditor = lazy(() => import('./SongEditor.jsx'))
const ChordLibrary = lazy(() => import('./ChordLibrary.jsx'))

// Duración mínima del arranque, de la entrada tras iniciar sesión y límite de espera del servidor.
const startupMinimumMs = 2000
const loginEntranceMs = 1100
const sessionTimeoutMs = 10000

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

// Inicio, Canciones y Eventos del coordinador. Inicio alterna entre la proyección y su guitarra personal.
function CoordinatorView({ session, snapshot, view, navigate, connected, calendarVersion, disabled, act, changeSetlist, changeToday, removeSong, onSessionChange,
  onImportSaved, countdownNotice, countdownSeconds, onSongPart, sendSongPart }) {
  const [editor, setEditor] = useState(null)
  const [guitarSelected, setGuitarSelected] = useState(false)
  const { service, repertoire, setlist, today, songParts } = snapshot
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
                  countdownNotice={countdownNotice} onSongPart={onSongPart} sendSongPart={sendSongPart}
                  songParts={songParts} songPart={service.part} />
              ) : <SongSheet song={activeSong} className="projected-sheet" allowFullscreen reconnecting={!connected} countdownNotice={countdownNotice}
                onSongPart={onSongPart} sendSongPart={sendSongPart} songParts={songParts} songPart={service.part}
                fullscreenTools={<ProjectionSetlist songIds={setlist.songIds} todayIds={today.songIds} repertoire={repertoire} activeSongId={service.songId}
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
        <ServiceSetlist service={service} setlist={setlist} today={today} repertoire={repertoire} userId={session.user.id} onSessionChange={onSessionChange}
          disabled={disabled} act={act} changeSetlist={changeSetlist} changeToday={changeToday} removeSong={removeSong} onImport={() => setEditor({})} onEdit={(id) => setEditor({ id })}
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
function MusicianView({ session, service, connected, countdownNotice, onSongPart, songParts }) {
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
      {song ? <SongSheet song={song} className="projected-sheet" allowFullscreen reconnecting={!connected} countdownNotice={countdownNotice}
        onSongPart={onSongPart} songParts={songParts} songPart={service.part} /> : (
        <section className="panel waiting">
          <h2>Esperando la primera canción</h2>
          <p>La letra y los acordes aparecerán aquí.</p>
        </section>
      )}
    </>
  )
}

// Las mismas vistas para el músico, sin controles de edición.
function MusicianPages({ session, snapshot, view, connected, calendarVersion, onSessionChange, countdownNotice, onSongPart }) {
  const { service, repertoire, setlist, songParts } = snapshot

  if (view === 'events') return <EventCalendar version={calendarVersion} onSessionChange={onSessionChange} />
  if (view === 'list') {
    return setlist ? <ServiceSetlist service={service} setlist={setlist} repertoire={repertoire}
      userId={session.user.id} onSessionChange={onSessionChange} />
      : <><PageHeading title="Canciones" /><p className="panel waiting" role="status">Esperando la lista del servicio.</p></>
  }
  return <MusicianView session={session} service={service} connected={connected} countdownNotice={countdownNotice} onSongPart={onSongPart}
    songParts={songParts} />
}

// El título fijo de Canciones y Eventos baja lo que ocupa la cuenta regresiva.
function reserveCountdownSpace(notice) {
  const { style } = document.documentElement
  const observer = new ResizeObserver(() => style.setProperty('--countdown-space', `${notice.offsetHeight + 8}px`))
  observer.observe(notice)
  return () => {
    observer.disconnect()
    style.removeProperty('--countdown-space')
  }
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
  const { snapshot, connected, calendarVersion, applySetlist, onSongPart, chatVersion, chatChangeVersion, chatReadId, chatHistoryFloor, applyChatHistoryFloor,
    unreadCount, markChatRead } = useLiveService(session.user.id, onSessionChange)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [view, navigate] = useViewHistory()
  const layout = useRef(null)
  const previousView = useRef(view)

  useLayoutEffect(() => {
    const from = previousView.current
    previousView.current = view
    // page-transition.js desliza las vistas. Esta animación queda para los navegadores que no lo permiten.
    if (from === view || pagesSlide || !motionAllowed()) return
    const fromIndex = quickNavIndex(from)
    const toIndex = quickNavIndex(view)
    const direction = fromIndex < 0 || toIndex < 0 ? 0 : Math.sign(toIndex - fromIndex)

    // Solo la navegación anima la vista. Los cambios del servicio en vivo se muestran al instante.
    const transition = layout.current?.animate?.([
      { opacity: .48, transform: `translate(${direction * 12}px, ${direction ? 0 : 5}px) scaleX(${direction ? 1.018 : 1})`, easing: 'ease-out' },
      { opacity: 1, transform: `translateX(${direction * -1.5}px) scaleX(${direction ? .996 : 1})`, offset: .72, easing: 'ease-out' },
      { opacity: 1, transform: 'none' },
    ], 260)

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

  // No usa send() para que los demás controles sigan disponibles mientras viaja el salto.
  // Sin conexión, el salto queda solo en este dispositivo. Enviarlo más tarde movería al equipo fuera de tiempo.
  // jump es { part }, la posición de una canción del popurrí, o { row }, la fila de una parte de la hoja.
  function sendSongPart(songId, jump) {
    if (!connected) return
    setError('')
    sendAction('part', { serviceId: service.id, songId, ...jump, origin: deviceId }).catch((error) => {
      if (error.status === 401) onSessionChange(null)
      else setError('No se pudo llevar al equipo a esa parte. Tócala otra vez.')
    })
  }

  async function signOut() {
    setPending(true)
    setError('')
    try {
      await logout()
      navigate('home')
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
    <SongHighlightContext value={snapshot?.songHighlight ?? defaultSongHighlight}>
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
        {countdownNotice && <div ref={reserveCountdownSpace} className="song-countdown-global">{countdownNotice}</div>}
        {error && <p className="error" role="alert">{error}</p>}
        {settingsOpen ? (
          <Settings user={session.user} invited={session.invited} openMembers={view === 'members'} onSessionChange={onSessionChange}
            countdownSeconds={countdownSeconds} songParts={snapshot?.songParts ?? false} songHighlight={snapshot?.songHighlight} connected={connected}
            signingOut={pending} onSignOut={signOut} onBack={canNavigate ? undefined : () => navigate('home')} />
        ) : !canNavigate ? (
          <><PageHeading title="Sin convocatoria" /><p className="panel waiting">Tu cuenta no está convocada para este servicio.</p></>
        ) : view === 'chat' ? (
          <GroupChat key={chatHistoryFloor} user={session.user} connected={connected} chatVersion={chatVersion} chatChangeVersion={chatChangeVersion}
            readId={chatReadId} lifetimeMinutes={snapshot?.chatLifetimeMinutes ?? 0} onHistoryCleared={applyChatHistoryFloor}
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
            changeToday={(value) => send(() => saveToday(value))}
            removeSong={(id) => send(() => deleteSong(id))}
            onSessionChange={onSessionChange}
            onImportSaved={applySetlist}
            countdownNotice={countdownNotice}
            countdownSeconds={countdownSeconds}
            onSongPart={onSongPart}
            sendSongPart={sendSongPart}
          />
        ) : (
          <MusicianPages session={session} snapshot={snapshot} view={view} connected={connected}
            calendarVersion={calendarVersion} onSessionChange={onSessionChange} countdownNotice={countdownNotice} onSongPart={onSongPart} />
        )}
      </main>
      {canNavigate && <QuickNav view={view} onNavigate={navigate} unreadCount={unreadCount} />}
    </SongHighlightContext>
  )
}

// Decide qué mostrar: arranque, ingreso, registro, bienvenida o la app. session es undefined mientras se consulta
// y null cuando no hay una sesión abierta.
export default function App() {
  const [session, setSession] = useState(undefined)
  const [startupMs, setStartupMs] = useState(startupMinimumMs)
  const [startupElapsed, setStartupElapsed] = useState(false)
  const [startupVisible, setStartupVisible] = useState(true)
  const [creating, setCreating] = useState(false)
  // null consulta la decisión guardada en la pestaña. Al continuar queda en false.
  const [showWelcome, setShowWelcome] = useState(null)
  const [pendingNotificationUser, setPendingNotificationUser] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  const loadSignedInSession = useCallback((next) => {
    setSession(next)
    // Solo la respuesta de la solicitud cierra la espera. El temporizador puede
    // volver a renderizar justo cuando el navegador está actualizando el permiso.
    setPendingNotificationUser(next && needsInstalledNotificationSetup(next.user.id) ? next.user.id : null)
  }, [])

  useEffect(() => {
    // El tiempo visual de arranque corre en paralelo con la consulta de sesión.
    if (startupElapsed) return
    const timer = window.setTimeout(() => setStartupElapsed(true), startupMs)
    return () => window.clearTimeout(timer)
  }, [startupElapsed, startupMs])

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

  function enterFromLogin(session) {
    signIn(session)
    if (!motionAllowed()) return
    // Al ingresar se repite la entrada del logo, más corta que la del arranque.
    setStartupMs(loginEntranceMs)
    setStartupElapsed(false)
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

  const finishPermissionSetup = useCallback((answered) => {
    setPendingNotificationUser(null)
    // Quien rechaza los avisos no vuelve a ver la petición. Puede activarlos en Ajustes.
    if (answered) rememberNotificationAnswer(userId)
  }, [userId])
  const needsPermission = Boolean(userId && pendingNotificationUser === userId)
  const welcome = showWelcome ?? Boolean(userId && readInstallHandoff(userId))
  const starting = !startupElapsed || (session === undefined && !error) || needsPermission
  if (starting && !startupVisible) setStartupVisible(true)
  const finishStartup = useCallback(() => setStartupVisible(false), [])

  // La pantalla de arranque sigue montada sobre la app hasta que el logo llega al encabezado.
  return (
    <>
      {starting ? null : session && !welcome ? (
        <MusicalPositionContext value={session.user.position ?? ''}>
          <LiveApp key={`${session.user.id}:${session.user.role}:${session.user.isAdmin}`}
            session={session} onSessionChange={setSession} />
        </MusicalPositionContext>
      ) : (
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
              }} onBack={() => setCreating(false)} />
            ) : (
              <LoginForm onLogin={enterFromLogin} onCreateAccount={() => setCreating(true)} />
            )}
          </main>
        </>
      )}
      {(starting || startupVisible) && (
        <StartupScreen leaving={!starting} onLeft={finishStartup}
          needsPermission={needsPermission} onPermissionDecision={finishPermissionSetup} />
      )}
    </>
  )
}
