export const navigationViews = [
  { id: 'home', label: 'Inicio' },
  { id: 'list', label: 'Canciones' },
  { id: 'chords', label: 'Acordes' },
  { id: 'events', label: 'Eventos' },
  { id: 'chat', label: 'Chat' },
]

export function quickNavIndex(view) {
  return navigationViews.findIndex(({ id }) => id === view)
}
