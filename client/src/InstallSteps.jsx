import { isAppleMobile } from './pwa-install.js'

// Pasos para los navegadores que no permiten abrir la instalación desde un botón.
export default function InstallSteps() {
  return isAppleMobile
    ? <>En Safari, toca <strong>Compartir → Agregar a inicio</strong>. Si no ves Compartir, está dentro del botón <strong>···</strong>.
      Deja activado <strong>Abrir como app web</strong> si aparece.</>
    : <>Abre el menú del navegador y elige <strong>Instalar app</strong> o <strong>Agregar a pantalla de inicio</strong>.</>
}
