// Resaltado que parpadea sobre la parte que señala el coordinador, con un estilo para cada tema.

export const highlightIntensity = { min: 10, max: 70 };
export const highlightBlinks = { min: 1, max: 6 };
// Milisegundos de cada parpadeo. Ninguno pasa de tres destellos por segundo.
export const highlightSpeeds = { slow: 1200, normal: 800, fast: 500 };
export const defaultSongHighlight = {
  dark: { color: '#f4d78e', intensity: 25, blinks: 3, speed: 'normal' },
  light: { color: '#c98a00', intensity: 25, blinks: 3, speed: 'normal' },
};

const isWithin = (value, { min, max }) => Number.isInteger(value) && value >= min && value <= max;

function readStyle(value) {
  const { color, intensity, blinks, speed } = value ?? {};
  const valid = typeof color === 'string' && /^#[0-9a-f]{6}$/iu.test(color) && isWithin(intensity, highlightIntensity) &&
    isWithin(blinks, highlightBlinks) && typeof speed === 'string' && Object.hasOwn(highlightSpeeds, speed);
  return valid ? { color: color.toLowerCase(), intensity, blinks, speed } : null;
}

// Devuelve solo los campos conocidos, o null si alguno no es válido.
export function readSongHighlight(value) {
  const dark = readStyle(value?.dark);
  const light = readStyle(value?.light);
  return dark && light ? { dark, light } : null;
}

// Lee el texto guardado en la base o en Firebase.
export function parseSongHighlight(text) {
  try {
    return readSongHighlight(JSON.parse(text));
  } catch {
    return null;
  }
}
