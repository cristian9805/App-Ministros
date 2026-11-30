const icons = {
  play: <path d="m8 5 12 7-12 7Z" />,
  project: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M12 17v3m-4 0h8m-5-12 4 2.5-4 2.5Z" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />,
  edit: <path d="m14 6 4 4M4 20l4-.8L20 7 17 4 4.8 16Z" />,
  trash: <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />,
  upload: <path d="M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5" />,
  refresh: <path d="M20 4v6h-6m6 0a8 8 0 1 0-.9 7" />,
  grip: <path d="M5 6h14M5 12h14M5 18h14" />,
  logout: <path d="M10 5H5v14h5m-1-7h11m-4-4 4 4-4 4" />,
  list: <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />,
  home: <path d="m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9" />,
  search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 5 5" /></>,
  events: <><rect x="4" y="6" width="16" height="14" rx="2" /><path d="M8 4v4m8-4v4M4 11h16" /></>,
  chat: <path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-1-2V7a2 2 0 0 1 2-2Zm2 4h10m-10 4h7" />,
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
