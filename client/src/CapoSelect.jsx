import ChoiceGrid from './ChoiceGrid.jsx'

const frets = Array.from({ length: 12 }, (_, index) => ({ value: index + 1, label: String(index + 1) }))
const noCapo = { value: 0, label: 'Sin capo', wide: true }
const reset = { value: 'reset', label: 'Restablecer', wide: true, description: 'Recuperar el tono y capo guardados' }

// Con onReset muestra Restablecer, para los ajustes en vivo. Sin él permite elegir Sin capo, para el editor.
export default function CapoSelect({ label = 'Capo', value = 0, savedCapo = 0, disabled, onChange, onReset, resetDescription = reset.description }) {
  // Si la canción se guardó con capo, el 0 permite quitarlo durante la proyección.
  const options = onReset
    ? [{ ...reset, description: resetDescription }, ...(savedCapo > 0 ? [{ value: 0, label: '0', description: 'Quitar el capo' }] : []), ...frets]
    : [noCapo, ...frets]
  return (
    <ChoiceGrid label={label} title="Elegir traste del capo" value={value} valueLabel={onReset ? value : value || noCapo.label}
      options={options} disabled={disabled} onChange={(choice) => choice === reset.value ? onReset() : onChange(choice)} />
  )
}
