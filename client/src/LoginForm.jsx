// Ingreso con usuario y contraseña.

import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { login } from './api.js'
import { dismissWithMotion } from './motion.js'
import PasswordField from './PasswordField.jsx'

export default function LoginForm({ onLogin, onCreateAccount }) {
  const panel = useRef(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setPending(true)
    setError('')

    try {
      const session = await login(fields.get('username'), fields.get('password'))
      // El panel se retira antes de que el logo tome la pantalla.
      dismissWithMotion(panel.current, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-10px) scale(.98)' }],
        () => flushSync(() => onLogin(session)))
    } catch (error) {
      setError(error.message)
      setPending(false)
    }
  }

  return (
    <section ref={panel} className="panel login-panel" aria-labelledby="login-title">
      <h1 id="login-title">Iniciar sesión</h1>
      <form className="login-form" onSubmit={submit}>
        <label>
          Usuario
          <input autoComplete="username" name="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={80} required />
        </label>
        <PasswordField label="Contraseña" autoComplete="current-password" name="password" maxLength={128} required />
        {error && <p className="error login-error" role="alert">{error}</p>}
        <button className="button button-main" disabled={pending}>{pending ? 'Ingresando…' : 'Ingresar'}</button>
      </form>
      <p className="meta login-alternative">¿No tienes cuenta? <button type="button" className="login-link"
        disabled={pending} onClick={onCreateAccount}>Crea una cuenta</button></p>
    </section>
  )
}
