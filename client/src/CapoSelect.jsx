import ChoiceGrid from './ChoiceGrid.jsx'

const frets = [
  { value: 0, label: 'Sin capo', wide: true },
  ...Array.from({ length: 12 }, (_, index) => ({ value: index + 1, label: String(index + 1) })),
]

export default function CapoSelect({ value = 0, disabled, onChange }) {
  return (
    <ChoiceGrid label="Capo" title="Elegir traste del capo" value={value} valueLabel={value || 'Sin capo'}
      options={frets} disabled={disabled} onChange={onChange} />
  )
}
