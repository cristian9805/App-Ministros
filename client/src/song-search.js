function searchText(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

export function songSearchTerms(query) {
  return searchText(query).trim().split(/\s+/u).filter(Boolean)
}

export function filterSongIds(ids, songsById, terms) {
  if (!terms.length) return ids
  return ids.filter((id) => {
    const { title, artist } = songsById.get(id)
    const text = searchText(`${title} ${artist ?? ''}`)
    return terms.every((term) => text.includes(term))
  })
}
