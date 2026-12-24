// Bienvenida después del registro, con la opción de instalar la app o seguir en el navegador.

import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import BrandMark from './BrandMark.jsx'
import InstallSteps from './InstallSteps.jsx'
import { clearInstallHandoff, isInstalled, isRunningInstalled, readInstallHandoff, rememberInstallHandoff, requestInstallation,
  subscribeToInstallation } from './pwa-install.js'

export default function RegistrationWelcome({ user, onContinue }) {
  const [installing, setInstalling] = useState(false)
  const [handoff, setHandoff] = useState(() => readInstallHandoff(user.id))
  const installed = useSyncExternalStore(subscribeToInstallation, isInstalled)
  const runningInstalled = useSyncExternalStore(subscribeToInstallation, isRunningInstalled)
  const showInstructions = !runningInstalled && !installing && (installed || handoff === 'requested' || handoff === 'accepted')
  const showInstallButton = !installed && handoff !== 'accepted'

  useLayoutEffect(() => {
    // El formulario puede quedar desplazado al enviar los datos en el teléfono.
    window.scrollTo(0, 0)
  }, [])

  async function install() {
    setHandoff('requested')
    rememberInstallHandoff(user.id, 'requested')
    setInstalling(true)
    try {
      if ((await requestInstallation()) === 'accepted') {
        setHandoff('accepted')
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
    onContinue()
  }

  return (
    <section className="registration-welcome" aria-labelledby="welcome-title">
      <BrandMark className="welcome-mark" label="Ministros" />
      <h1 id="welcome-title">¡Te damos la bienvenida, {user.name}!</h1>
      <p>Que Dios bendiga tus dones y renueve tu alegría al servir. Que cada detalle que hagas con amor sea una forma de adorarle.</p>
      <div className="welcome-actions">
        {runningInstalled ? (
          <button type="button" className="button welcome-action" onClick={onContinue}>Continuar</button>
        ) : <>
          {showInstallButton && <button type="button" className="button welcome-action" disabled={installing} onClick={install}>
            {installing ? 'Abriendo instalación…' : 'Instalar app'}
          </button>}
          <button type="button" className="button button-quiet" disabled={installing} onClick={continueInBrowser}>
            Continuar en el navegador
          </button>
        </>}
      </div>
      {showInstructions && <p className="welcome-install-help" role="status">
        Cuando termine la instalación, abre <strong>Ministros</strong> desde su icono para continuar.
      </p>}
      {showInstructions && showInstallButton && <p className="welcome-install-help">
        <InstallSteps />
      </p>}
    </section>
  )
}
