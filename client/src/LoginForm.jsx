import { useState } from 'react'
import { login } from './api.js'
import PasswordField from './PasswordField.jsx'

export default function LoginForm({ onLogin, onCreateAccount }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setPending(true)
    setError('')

    try {
      onLogin(await login(fields.get('username'), fields.get('password')))
    } catch (error) {
      setError(error.message)
      setPending(false)
    }
  }

  return (
    <section className="panel login-panel" aria-labelledby="login-title">
      <h1 id="login-title">Iniciar sesión</h1>
      <form className="login-form" onSubmit={submit}>
        <label>
          Usuario
          <input autoComplete="username" name="username" autoCapitalize="none" maxLength={80} required />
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
