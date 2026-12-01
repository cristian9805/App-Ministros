import { useState, useSyncExternalStore } from 'react'
import { isInstalled, requestInstallation, subscribeToInstallation } from './pwa-install.js'
import { enableWelcomeNotifications } from './useChatNotifications.js'

export default function RegistrationWelcome({ name, onContinue }) {
  const [pending, setPending] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [showInstructions, setShowInstructions] = useState(false)
  const installed = useSyncExternalStore(subscribeToInstallation, isInstalled)
  const appleMobile = /iPad|iPhone|iPod/u.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

  async function install() {
    setInstalling(true)
    try {
      setShowInstructions((await requestInstallation()) === 'unavailable')
    } catch {
      setShowInstructions(true)
    } finally {
      setInstalling(false)
    }
  }

  async function enter() {
    setPending(true)
    try {
      await enableWelcomeNotifications()
    } catch (error) {
      console.warn('No se pudieron activar las notificaciones en la bienvenida.', error.message)
    } finally {
      onContinue()
    }
  }

  return (
    <section className="panel login-panel registration-welcome" aria-labelledby="welcome-title">
      <div className="welcome-mark" aria-hidden="true">
        <img src="/icons/ministros-192.png" width="72" height="72" alt="" />
      </div>
      <h1 id="welcome-title">¡Te damos la bienvenida, {name}!</h1>
      <p>Que Dios bendiga tus dones y renueve tu alegría al servir. Que cada detalle que hagas con amor sea una forma de adorarle.</p>
      <div className="welcome-actions">
        {!installed && (
          <button type="button" className="button button-main" disabled={pending || installing} onClick={install}>
            {installing ? 'Abriendo instalación…' : 'Instalar app'}
          </button>
        )}
        <button type="button" className={`button ${installed ? 'button-main' : 'button-quiet'}`}
          disabled={pending || installing} onClick={enter}>
          {pending ? 'Entrando…' : 'Continuar'}
        </button>
      </div>
      {!installed && showInstructions && <p className="welcome-install-help" role="status">
        {appleMobile
          ? <>En Safari, toca <strong>Compartir → Agregar a inicio</strong>. Activa <strong>Abrir como app web</strong> si aparece.</>
          : <>Abre el menú del navegador y elige <strong>Instalar app</strong> o <strong>Agregar a pantalla de inicio</strong>.</>}
      </p>}
    </section>
  )
}
