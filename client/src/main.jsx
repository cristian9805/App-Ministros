// Entrada del cliente: aplica el tema, vigila el teclado del teléfono, muestra la app y registra sw.js.

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { trackOnScreenKeyboard } from './on-screen-keyboard.js'
import { initializeTheme } from './theme.js'

initializeTheme()
trackOnScreenKeyboard()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// El navegador habilita la instalación mediante el manifiesto y el service worker en HTTPS.
if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((error) => {
    console.warn('No se pudo registrar la app instalable.', error)
  })
}
