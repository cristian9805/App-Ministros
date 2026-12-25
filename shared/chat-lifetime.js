// Plazos de los mensajes temporales del chat, en días. 0 los desactiva.

export const chatLifetimes = [
  { days: 1, label: '1 día' },
  { days: 7, label: '7 días' },
  { days: 14, label: '2 semanas' },
  { days: 30, label: '1 mes' },
  { days: 180, label: '6 meses' },
  { days: 365, label: '1 año' },
];

export function isChatLifetime(value) {
  return value === 0 || chatLifetimes.some(({ days }) => days === value);
}
