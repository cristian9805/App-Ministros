// Plazos de los mensajes temporales del chat, en minutos. 0 los desactiva.

const hour = 60;
export const dayMinutes = 24 * hour;

export const chatLifetimes = [
  { minutes: 5, label: '5 minutos' },
  { minutes: hour, label: '1 hora' },
  { minutes: dayMinutes, label: '1 día' },
  { minutes: 7 * dayMinutes, label: '7 días' },
  { minutes: 14 * dayMinutes, label: '2 semanas' },
  { minutes: 30 * dayMinutes, label: '1 mes' },
  { minutes: 180 * dayMinutes, label: '6 meses' },
  { minutes: 365 * dayMinutes, label: '1 año' },
];

export function isChatLifetime(value) {
  return value === 0 || chatLifetimes.some(({ minutes }) => minutes === value);
}
