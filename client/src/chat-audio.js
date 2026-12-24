// Sonido breve de un mensaje nuevo mientras el chat está abierto.

// El navegador solo permite el sonido después de un toque o una tecla. Reutiliza el contexto recibido.
export function unlockChatAudio(context) {
  const session = navigator.audioSession
  if (!context && session && 'type' in session) {
    try {
      // El sistema puede silenciar los avisos ambientales al activar su modo de silencio.
      session.type = 'ambient'
    } catch {
      // Si el navegador no acepta esta categoría, conserva su comportamiento de audio.
    }
  }
  try {
    const AudioContext = window.AudioContext ?? window.webkitAudioContext
    context ??= AudioContext ? new AudioContext() : null
    if (context && context.state !== 'running') context.resume().catch(() => {})
    return context
  } catch {
    return null
  }
}

export function playChatSound(context) {
  if (context?.state !== 'running' || document.visibilityState !== 'visible') return

  const start = context.currentTime
  const tone = context.createOscillator()
  const gain = context.createGain()
  tone.frequency.setValueAtTime(660, start)
  tone.frequency.exponentialRampToValueAtTime(880, start + .1)
  gain.gain.setValueAtTime(0, start)
  gain.gain.linearRampToValueAtTime(.045, start + .012)
  gain.gain.linearRampToValueAtTime(0, start + .14)
  tone.connect(gain).connect(context.destination)
  tone.onended = () => {
    tone.disconnect()
    gain.disconnect()
  }
  tone.start(start)
  tone.stop(start + .14)
}
