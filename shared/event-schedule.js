// Estado de los eventos del calendario. El servidor y la app lo calculan igual.

// Los eventos no guardan una hora de fin. Durante este tiempo desde su inicio se consideran en curso.
export const eventInProgressMs = 2 * 60 * 60_000;

export function isPastEvent({ startsAt }, now) {
  return startsAt + eventInProgressMs <= now;
}

// Eventos que se destacan, por id: todos los que están en curso y el primero que falta por empezar.
// Recibe el calendario completo, ordenado por fecha.
export function highlightedEvents(events, now) {
  const current = events.filter((event) => event.startsAt <= now && !isPastEvent(event, now));
  const next = events.find(({ startsAt }) => startsAt > now);
  return new Map([...current.map(({ id }) => [id, 'current']), ...(next ? [[next.id, 'next']] : [])]);
}
