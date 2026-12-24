// Animaciones compartidas de cierre. Con Reducir movimiento activado, todo cambia al instante.

export function motionAllowed() {
  return window.matchMedia('(prefers-reduced-motion: no-preference)').matches
}

export function isDialogBackdropClick(event) {
  if (event.target !== event.currentTarget) return false
  // El fondo y el espacio interior del diálogo pueden tener el mismo objetivo de clic.
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
  return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom
}

// Anima la salida y después ejecuta close. data-dismissing evita que otro toque repita la acción.
export function dismissWithMotion(element, keyframes, close) {
  if (element?.hasAttribute('data-dismissing')) return
  if (!motionAllowed() || !element?.animate) {
    close()
    return
  }
  // Mantiene la ventana en la capa modal hasta que termina la salida.
  const animation = element.animate(keyframes, { duration: 170, easing: 'ease-in', fill: 'forwards' })
  element.setAttribute('data-dismissing', '')
  animation.onfinish = () => {
    if (element.isConnected) close()
    element.removeAttribute('data-dismissing')
    animation.cancel()
  }
}

export function dismissDialog(element, onClosed, destination = 'translateY(10px) scale(1.015, .94)') {
  if (!element?.open || element.hasAttribute('data-dismissing')) return
  const { opacity, transform } = getComputedStyle(element)
  dismissWithMotion(element, [{ opacity, transform }, { opacity: 0, transform: destination }], () => {
    element.close()
    onClosed?.()
  })
}
