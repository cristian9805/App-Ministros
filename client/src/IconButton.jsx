// Íconos de la app y botón de solo ícono. label es obligatorio: lo leen los lectores de pantalla.

const icons = {
  play: <path d="m8 5 12 7-12 7Z" />,
  project: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M12 17v3m-4 0h8m-5-12 4 2.5-4 2.5Z" /></>,
  expand: <path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5" />,
  collapse: <path d="M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  arrowUp: <path d="M12 19V5m-6 6 6-6 6 6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />,
  edit: <path d="m14 6 4 4M4 20l4-.8L20 7 17 4 4.8 16Z" />,
  trash: <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />,
  heart: <path d="M12 20.5 4.5 13a4.8 4.8 0 0 1 6.8-6.8l.7.7.7-.7a4.8 4.8 0 0 1 6.8 6.8Z" />,
  search: <path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm4.7 11.2L20 20" />,
  plus: <path d="M12 5v14M5 12h14" />,
  refresh: <path d="M20 4v6h-6m6 0a8 8 0 1 0-.9 7" />,
  filter: <path d="M4 5h16v2l-6 6v5l-4 2v-7L4 7V5Z" />,
  sort: <path d="M7 4v16m-3.5-3.5L7 20l3.5-3.5M17 20V4m-3.5 3.5L17 4l3.5 3.5" />,
  grip: <path d="M5 6h14M5 12h14M5 18h14" />,
  share: <path d="M12 15V3m-4 4 4-4 4 4M8 10H5v11h14V10h-3" />,
  external: <path d="M14 4h6v6m0-6-9 9M10 6H5v13h13v-5" />,
  logout: <path d="M10 5H5v14h5m-1-7h11m-4-4 4 4-4 4" />,
  eye: <><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z" /><circle cx="12" cy="12" r="2.5" /></>,
  eyeOff: <path d="m3 3 18 18M9.5 6.3A10 10 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3 3.4M6.1 7.7A17 17 0 0 0 2 12s3.6 6 10 6c1.5 0 2.9-.3 4.1-.9" />,
  list: <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />,
  music: <><path d="M9 17V5l11-2v12" /><circle cx="6.5" cy="17" r="2.5" /><circle cx="17.5" cy="15" r="2.5" /></>,
  today: <><path d="M4 6h11M4 11h8M4 16h6M18 17V7l3 2" /><circle cx="15.8" cy="17" r="2.2" /></>,
  todayAdd: <path d="M4 6h12M4 11h9M4 16h6 M17 13v7m-3.5-3.5h7" />,
  todayRemove: <path d="M4 6h12M4 11h9M4 16h6 m4 -2 5 5m0-5-5 5" />,
  pad: <path d="M2 9c2.5-3 4.2-3 6.7 0s4.1 3 6.6 0 4.2-3 6.7 0M2 16c2.5-3 4.2-3 6.7 0s4.1 3 6.6 0 4.2-3 6.7 0" />,
  chords: <><path d="m12 12 6-6m-1-1 2-2a1.4 1.4 0 0 1 2 2l-2 2Zm-3 5c.3.8 1 1.3 1.7 1.8 2 1.4 1.4 4.2-.7 6.3-2.8 2.8-6.1 3-8.4.7-2.3-2.3-2.1-5.6.7-8.4 2.1-2.1 4.9-2.7 6.3-.7Z" /><circle cx="11" cy="14" r="1.5" /><path d="m7.3 16.8 1.9 1.9" /></>,
  home: <path d="m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9" />,
  events: <><rect x="4" y="6" width="16" height="14" rx="2" /><path d="M8 4v4m8-4v4M4 11h16" /></>,
  chat: <path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-1-2V7a2 2 0 0 1 2-2Zm2 4h10m-10 4h7" />,
  send: <path d="m3 4 18 8-18 8 3-8Zm3 8h15" />,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M10 3h4l.6 2.4 1.3.8 2.4-.7 2 3.5-1.7 1.7v1.6l1.7 1.7-2 3.5-2.4-.7-1.3.8L14 21h-4l-.6-2.4-1.3-.8-2.4.7-2-3.5 1.7-1.7v-1.6L3.7 9l2-3.5 2.4.7 1.3-.8Z" /></>,
}

export function Icon({ name }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icons[name]}
    </svg>
  )
}

export default function IconButton({ icon, label, className = 'button-quiet', ...props }) {
  return (
    <button type="button" className={`button icon-button ${className}`} aria-label={label} title={label} {...props}>
      <Icon name={icon} />
    </button>
  )
}
