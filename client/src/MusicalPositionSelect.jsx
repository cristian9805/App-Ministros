// Selector del servicio musical que comparten el registro y la edición de miembros.

import { musicalPositions } from '../../shared/musical-positions.js'

export default function MusicalPositionSelect({ value, onChange, disabled, required = true, label = 'Servicio musical' }) {
  return (
    <label className="musical-position-field">{label}
      <select name="position" value={value} onChange={onChange} disabled={disabled} required={required}>
        <option value="" disabled>Selecciona un servicio</option>
        {value && !musicalPositions.includes(value) && <option value={value} disabled>{value} (actual)</option>}
        {musicalPositions.map((position) => <option key={position} value={position}>{position}</option>)}
      </select>
    </label>
  )
}
