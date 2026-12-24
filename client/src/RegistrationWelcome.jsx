// Bienvenida después del registro. En el teléfono guía la instalación y no ofrece seguir hasta completarla.
// Ningún navegador permite instalar ni aceptar avisos sin un toque, así que queda una salida para quien no pueda.

import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import BrandMark from './BrandMark.jsx'
import InstallSteps from './InstallSteps.jsx'
import { canRequestInstallation, clearInstallHandoff, isAppleMobile, isInstalled, isMobileDevice, isRunningInstalled,
  readInstallHandoff, rememberInstallHandoff, requestInstallation, subscribeToInstallation } from './pwa-install.js'
import { requestDeviceNotifications } from './useChatNotifications.js'

export default function RegistrationWelcome({ user, onContinue }) {
  const [installing, setInstalling] = useState(false)
  const [accepted, setAccepted] = useState(() => readInstallHandoff(user.id) === 'accepted')
  const [showExit, setShowExit] = useState(false)
  const installed = useSyncExternalStore(subscribeToInstallation, isInstalled) || accepted
  const runningInstalled = useSyncExternalStore(subscribeToInstallation, isRunningInstalled)
  const canRequest = useSyncExternalStore(subscribeToInstallation, canRequestInstallation)

  useLayoutEffect(() => {
    // El formulario puede quedar desplazado al enviar los datos en el teléfono.
    window.scrollTo(0, 0)
  }, [])

  async function install() {
    setInstalling(true)
    try {
      if ((await requestInstallation()) === 'accepted') {
        setAccepted(true)
        rememberInstallHandoff(user.id, 'accepted')
      }
    } catch {
      // Las instrucciones manuales quedan disponibles si falla el aviso de instalación.
    } finally {
      setInstalling(false)
    }
  }

  function continueInBrowser() {
    clearInstallHandoff(user.id)
    // En Android los avisos también funcionan en el navegador. El permiso se pide con este toque.
    if (isMobileDevice) {
      requestDeviceNotifications().catch((error) => {
        console.warn('No se pudieron activar las notificaciones.', error.message)
      })
    }
    onContinue()
  }

  const continueButton = (
    <button type="button" className="button button-quiet" disabled={installing} onClick={continueInBrowser}>
      {isMobileDevice ? 'Entrar sin instalar' : 'Continuar en el navegador'}
    </button>
  )

  return (
    <section className="registration-welcome" aria-labelledby="welcome-title">
      <BrandMark className="welcome-mark" label="Ministros" />
      <h1 id="welcome-title">¡Te damos la bienvenida, {user.name}!</h1>
      <p>Que Dios bendiga tus dones y renueve tu alegría al servir. Que cada detalle que hagas con amor sea una forma de adorarle.</p>
      {runningInstalled ? (
        <div className="welcome-actions">
          <button type="button" className="button welcome-action" onClick={onContinue}>Continuar</button>
        </div>
      ) : <>
        <h2 className="welcome-steps-title">{installed ? 'Ahora abre la app' : 'Instala la app para continuar'}</h2>
        <ol className="welcome-steps">
          <li data-done={installed || undefined}>
            <strong>Instala Ministros</strong>
            {installed ? <span role="status">Puede tardar un minuto en aparecer entre tus aplicaciones.</span>
              : canRequest || installing ? (
                <button type="button" className="button button-main" disabled={installing} onClick={install}>
                  {installing ? 'Abriendo instalación…' : 'Instalar app'}
                </button>
              ) : <span><InstallSteps /></span>}
          </li>
          <li>
            <strong>Ábrela desde su icono</strong>
            <span>Si te lo pide, inicia sesión con el usuario que acabas de crear.</span>
          </li>
          <li>
            <strong>Acepta las notificaciones</strong>
            <span>Así te enteras de los mensajes, eventos y canciones nuevas.</span>
          </li>
        </ol>
        {!isMobileDevice ? <div className="welcome-actions">{continueButton}</div> : showExit ? (
          <div className="welcome-exit">
            <p role="status">{isAppleMobile
              ? 'Sin instalarla, el iPhone no puede avisarte de mensajes, eventos ni canciones. Puedes hacerlo después en Ajustes.'
              : 'Tendrás que buscar la página en el navegador cada vez. Puedes instalarla después en Ajustes.'}</p>
            {continueButton}
          </div>
        ) : <button type="button" className="login-link welcome-exit-link" onClick={() => setShowExit(true)}>No puedo instalarla</button>}
      </>}
    </section>
  )
}
