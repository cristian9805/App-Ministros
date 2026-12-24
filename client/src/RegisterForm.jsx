// Registro de una cuenta. El servidor valida los datos y da permisos de administrador a la primera.

import { useState } from 'react'
import { register } from './api.js'
import MusicalPositionSelect from './MusicalPositionSelect.jsx'
import PasswordField from './PasswordField.jsx'

export default function RegisterForm({ onRegister, onBack }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [position, setPosition] = useState('')

  async function submit(event) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    if (fields.password !== fields.confirmation) {
      setError('Las contraseñas no coinciden.')
      return
    }
    setPending(true)
    setError('')
    try {
      onRegister(await register(fields))
    } catch (error) {
      setError(error.message)
      setPending(false)
    }
  }

  return (
    <section className="panel login-panel" aria-labelledby="register-title">
      <h1 id="register-title">Crear una cuenta</h1>
      <form className="login-form" onSubmit={submit}>
        <label>Nombre completo
          <input name="name" autoComplete="name" maxLength={80} required />
        </label>
        <label>Usuario
          <input name="username" placeholder="Ej. mariana24" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            minLength={3} maxLength={32} aria-describedby="register-user-help" required />
          <small className="meta" id="register-user-help">De 3 a 32 caracteres. Usa letras, números, puntos, guiones o guiones bajos.</small>
        </label>
        <MusicalPositionSelect label="¿Cómo sirves?" value={position}
          onChange={(event) => setPosition(event.target.value)} disabled={pending} />
        <PasswordField label="Contraseña" name="password" autoComplete="new-password" minLength={8} maxLength={128} required />
        <PasswordField label="Repite la contraseña" toggleLabel="confirmación de contraseña" name="confirmation"
          autoComplete="new-password" minLength={8} maxLength={128} required />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button button-main" disabled={pending}>{pending ? 'Guardando…' : 'Guardar'}</button>
      </form>
      <p className="meta login-alternative">¿Ya tienes cuenta? <button type="button" className="login-link"
        disabled={pending} onClick={onBack}>Inicia sesión</button></p>
    </section>
  )
}
