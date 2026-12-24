// Vistas de la barra inferior, en el orden en que aparecen. Ajustes y Miembros se abren desde otros lugares.

export const navigationViews = [
  { id: 'home', label: 'Inicio' },
  { id: 'list', label: 'Canciones' },
  { id: 'events', label: 'Eventos' },
  { id: 'chat', label: 'Chat' },
  { id: 'chords', label: 'Acordes' },
]

export function quickNavIndex(view) {
  return navigationViews.findIndex(({ id }) => id === view)
}
