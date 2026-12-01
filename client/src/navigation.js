export const navigationViews = [
  { id: 'home', label: 'Inicio' },
  { id: 'list', label: 'Canciones' },
  { id: 'events', label: 'Eventos' },
  { id: 'chat', label: 'Chat' },
  { id: 'settings', label: 'Ajustes' },
]

export function quickNavIndex(view) {
  return Math.max(0, navigationViews.findIndex(({ id }) => id === (view === 'members' ? 'settings' : view)))
}
