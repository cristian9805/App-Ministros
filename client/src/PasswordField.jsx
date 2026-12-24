// Campo de contraseña con el botón para mostrar u ocultar lo escrito.

import { useId, useState } from 'react'
import IconButton from './IconButton.jsx'

export default function PasswordField({ label, toggleLabel = label.toLowerCase(), ...inputProps }) {
  const id = useId()
  const [visible, setVisible] = useState(false)

  return (
    <div className="password-field">
      <label htmlFor={id}>{label}</label>
      <div className="password-entry">
        <input {...inputProps} id={id} type={visible ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        <IconButton icon={visible ? 'eyeOff' : 'eye'} label={`${visible ? 'Ocultar' : 'Mostrar'} ${toggleLabel}`}
          className="password-toggle" aria-controls={id} onClick={() => setVisible((value) => !value)} />
      </div>
    </div>
  )
}
