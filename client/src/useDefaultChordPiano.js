// Instrumento con que se abre un acorde, según el servicio musical de la cuenta.

import { createContext, useContext } from 'react'
import { usesPianoForChords } from '../../shared/musical-positions.js'

export const MusicalPositionContext = createContext('')

export function useDefaultChordPiano() {
  return usesPianoForChords(useContext(MusicalPositionContext))
}
