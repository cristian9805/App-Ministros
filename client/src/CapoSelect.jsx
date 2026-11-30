const frets = Array.from({ length: 12 }, (_, index) => index + 1)

export default function CapoSelect({ value, ...props }) {
  return (
    <select name="capo" aria-label="Traste del capo" value={value ?? 0} {...props}>
      <option value={0}>Sin capo</option>
      {frets.map((fret) => <option key={fret} value={fret}>Capo {fret}</option>)}
    </select>
  )
}
