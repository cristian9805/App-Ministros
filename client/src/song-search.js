import { formatSongKey } from './song-key.js'

function searchText(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

export function songSearchTerms(query) {
  return searchText(query).trim().split(/\s+/u).filter(Boolean)
}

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
