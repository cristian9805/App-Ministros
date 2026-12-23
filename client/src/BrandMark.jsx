export default function BrandMark({ label, className = '', ref }) {
  return (
    <span ref={ref} className={`brand-mark ${className}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label || undefined}>
      <span /><span /><span />
    </span>
  )
}
