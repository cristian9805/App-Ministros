export default function BrandMark({ label, className = '' }) {
  return (
    <span className={`brand-mark ${className}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label || undefined}>
      <span /><span /><span />
    </span>
  )
}
