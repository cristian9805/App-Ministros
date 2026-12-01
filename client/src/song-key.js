export function formatSongKey(tone, mode) {
  return mode === 'minor' ? tone + 'm' : tone
}
