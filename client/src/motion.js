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
export function dismissWithMotion(element, keyframes, close, timing) {
  if (element?.hasAttribute('data-dismissing')) return
  if (!motionAllowed() || !element?.animate) {
    close()
    return
  }
  // Mantiene la ventana en la capa modal hasta que termina la salida.
  const animation = element.animate(keyframes, { duration: 170, easing: 'ease-in', ...timing, fill: 'forwards' })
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

// Fotograma en el que la ventana ocupa el lugar de la tarjeta que la abrió.
// Usa la posición sin animar de la ventana y necesita transform-origin: top.
function cardFrame(dialog, card) {
  const { left, top, width, height } = card.getBoundingClientRect()
  const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = dialog
  const x = left + width / 2 - offsetLeft - offsetWidth / 2
  return {
    transform: `translate(${x}px, ${top - offsetTop}px) scaleX(${width / offsetWidth})`,
    clipPath: `inset(0px 0px ${Math.max(0, offsetHeight - height)}px 0px round 12px)`,
  }
}

// El recorte final queda por fuera de la ventana para no cortar su sombra.
const openFrame = { transform: 'none', clipPath: 'inset(-60px -60px -60px -60px round 15px)' }

export function growFromCard(dialog, card) {
  if (!motionAllowed() || !dialog.animate || !card?.isConnected) return
  const start = cardFrame(dialog, card)
  dialog.animate([{ ...start, opacity: 0 }, { opacity: 1, offset: .22 }, { ...openFrame, opacity: 1 }],
    { duration: 380, easing: 'cubic-bezier(.2, .85, .25, 1)' })
}

export function dismissToCard(dialog, card, onClosed) {
  if (!dialog?.open || dialog.hasAttribute('data-dismissing')) return
  if (!card?.isConnected) {
    dismissDialog(dialog, onClosed)
    return
  }
  // Si se cierra mientras todavía crece, sigue desde el tamaño que tenga en ese momento.
  const { opacity, transform, clipPath } = getComputedStyle(dialog)
  const start = clipPath === 'none' ? { ...openFrame, opacity: 1 } : { opacity, transform, clipPath }
  dismissWithMotion(dialog, [start, { opacity: 1, offset: .6 }, { ...cardFrame(dialog, card), opacity: 0 }], () => {
    dialog.close()
    onClosed?.()
  }, { duration: 260, easing: 'cubic-bezier(.4, 0, .3, 1)' })
}
