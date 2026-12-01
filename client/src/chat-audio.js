const preferencesKey = 'ministros.chat.sound'

export function readChatSoundPreference() {
  try {
    return localStorage.getItem(preferencesKey) !== 'off'
  } catch {
    return true
  }
}

export function saveChatSoundPreference(enabled) {
  try {
    localStorage.setItem(preferencesKey, enabled ? 'on' : 'off')
  } catch {
    // El control sigue funcionando aunque el navegador bloquee el almacenamiento.
  }
}

export function unlockChatAudio(context) {
  try {
    const AudioContext = window.AudioContext ?? window.webkitAudioContext
    context ??= AudioContext ? new AudioContext() : null
    if (context && context.state !== 'running') context.resume().catch(() => {})
    return context
  } catch {
    return null
  }
}

export function playChatSound(context, kind) {
  if (context?.state !== 'running' || document.visibilityState !== 'visible') return

  const start = context.currentTime
  const tone = context.createOscillator()
  const gain = context.createGain()
  tone.frequency.setValueAtTime(kind === 'sent' ? 540 : 660, start)
  tone.frequency.exponentialRampToValueAtTime(kind === 'sent' ? 390 : 880, start + .1)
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
