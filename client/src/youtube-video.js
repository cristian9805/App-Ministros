// Lee los enlaces de YouTube y arma la dirección del reproductor integrado.

export const youtubeHosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']
export const playerOrigin = 'https://www.youtube-nocookie.com'

// Acepta los segundos como 90, 90s o 1h2m3s.
function startSeconds(value) {
  const [, hours = 0, minutes = 0, seconds = 0] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/u.exec(value ?? '') ?? []
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
}

// Devuelve null si el enlace no lleva a un video, por ejemplo si es un canal o una lista.
export function readYoutubeVideo(href) {
  let url
  try {
    url = new URL(href)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  if (!youtubeHosts.includes(host)) return null
  const [first, second] = url.pathname.split('/').filter(Boolean)
  const id = host === 'youtu.be' ? first
    : first === 'watch' ? url.searchParams.get('v')
      : ['shorts', 'live', 'embed'].includes(first) ? second : null
  if (!/^[\w-]{11}$/u.test(id ?? '')) return null
  return { id, start: startSeconds(url.searchParams.get('t') ?? url.searchParams.get('start')) }
}

export function youtubePlayerUrl(id, { start, autoplay, origin }) {
  const url = new URL(`/embed/${id}`, playerOrigin)
  url.search = new URLSearchParams({
    autoplay: autoplay ? 1 : 0, start: Math.floor(start), playsinline: 1, fs: 0, rel: 0, hl: 'es', enablejsapi: 1, origin,
  })
  return url.href
}
