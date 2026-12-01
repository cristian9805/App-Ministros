import { Icon } from './IconButton.jsx'

const views = [
  { id: 'home', label: 'Inicio' },
  { id: 'list', label: 'Canciones' },
  { id: 'events', label: 'Eventos' },
  { id: 'chat', label: 'Chat' },
  { id: 'settings', label: 'Ajustes' },
]

export default function QuickNav({ view, onNavigate }) {
  return (
    <nav className="quick-nav" aria-label="Accesos rápidos">
      <div className="quick-nav-inner">
        {views.map(({ id, label }) => (
          <button type="button" key={id} aria-current={view === id ? 'page' : undefined} onClick={() => onNavigate(id)}>
            <Icon name={id} />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </nav>
  )
}
