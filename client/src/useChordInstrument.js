import { useState } from 'react'

const instrumentStorageKey = 'ministros.chords.instrument'

export function useChordInstrument() {
  const [piano, setPiano] = useState(() => {
    try { return localStorage.getItem(instrumentStorageKey) === 'piano' } catch { return false }
  })

  function chooseInstrument(showPiano) {
    setPiano(showPiano)
    try {
      localStorage.setItem(instrumentStorageKey, showPiano ? 'piano' : 'guitar')
    } catch {
      // La selección sigue disponible en esta vista.
    }
  }

  return [piano, chooseInstrument]
}
