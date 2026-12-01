export function motionAllowed() {
  return window.matchMedia('(prefers-reduced-motion: no-preference)').matches
}

export function dismissWithMotion(element, keyframes, close) {
  if (element?.hasAttribute('data-dismissing')) return
  if (!motionAllowed() || !element?.animate) {
    close()
    return
  }
  // Mantiene la ventana en la capa modal hasta que termina la salida.
  const animation = element.animate(keyframes, { duration: 160, easing: 'ease-in', fill: 'forwards' })
  element.setAttribute('data-dismissing', '')
  animation.onfinish = () => {
    if (element.isConnected) close()
    element.removeAttribute('data-dismissing')
    animation.cancel()
  }
}

export const dialogExit = [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(12px)' }]
