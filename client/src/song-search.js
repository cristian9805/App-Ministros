// Búsqueda y orden de canciones. No distingue tildes ni mayúsculas.

import { formatSongKey } from './song-key.js'

function searchText(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

export function songSearchTerms(query) {
  return searchText(query).trim().split(/\s+/u).filter(Boolean)
}

// Cada término debe aparecer en el título o el artista, en cualquier orden.
export function filterSongIds(ids, songsById, terms, key = '') {
  if (!terms.length && !key) return ids
  return ids.filter((id) => {
    const { title, artist, tone, mode } = songsById.get(id)
    if (key && formatSongKey(tone, mode) !== key) return false
    if (!terms.length) return true
    const text = searchText(`${title} ${artist ?? ''}`)
    return terms.every((term) => text.includes(term))
  })
}

// Tonalidades presentes en una lista. La elegida se conserva aunque ya no quede ninguna canción con ella.
export function availableSongKeys(ids, songsById, selected = '') {
  const keys = new Set(ids.map((id) => {
    const { tone, mode } = songsById.get(id)
    return formatSongKey(tone, mode)
  }))
  if (selected) keys.add(selected)
  return [...keys].sort((first, second) => first.localeCompare(second, 'es'))
}

const byText = new Intl.Collator('es', { numeric: true, sensitivity: 'base' }).compare
const byTitle = (first, second) => byText(first.title, second.title)

// service es el orden compartido de la lista. Los demás solo cambian cómo la ve cada persona.
export const songOrders = [
  { value: 'service', label: 'Orden del servicio' },
  { value: 'newest', label: 'Más recientes', compare: (first, second) => second.addedAt - first.addedAt },
  { value: 'oldest', label: 'Más antiguas', compare: (first, second) => first.addedAt - second.addedAt },
  { value: 'title', label: 'Título A-Z', compare: byTitle },
  { value: 'title-desc', label: 'Título Z-A', compare: (first, second) => byTitle(second, first) },
  // Las canciones sin artista quedan al final.
  { value: 'artist', label: 'Artista A-Z', compare: (first, second) => !first.artist - !second.artist
    || byText(first.artist, second.artist) || byTitle(first, second) },
]

export function sortSongIds(ids, songsById, order) {
  const compare = songOrders.find(({ value }) => value === order)?.compare
  return compare ? [...ids].sort((first, second) => compare(songsById.get(first), songsById.get(second))) : ids
}
