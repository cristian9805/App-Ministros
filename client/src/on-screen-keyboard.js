// Una barra del navegador que se pliega también cambia la altura visible. El teclado ocupa bastante más.
const minimumHeight = 120

// Android y iPhone abren el teclado encima de la página sin reducirla.
// Las medidas del área que queda libre permiten que el CSS acomode el chat y las ventanas.
export function trackOnScreenKeyboard() {
  const viewport = window.visualViewport
  if (!viewport) return
  const root = document.documentElement

  function update() {
    const height = window.innerHeight - viewport.height * viewport.scale
    const open = height > minimumHeight && Boolean(document.activeElement?.matches('input, textarea, select'))
    const opened = open && !root.hasAttribute('data-keyboard')
    root.toggleAttribute('data-keyboard', open)
    if (!open) return

    root.style.setProperty('--viewport-top', `${viewport.offsetTop}px`)
    root.style.setProperty('--viewport-height', `${viewport.height}px`)
    // La ventana se encoge después de que el navegador mostró el campo, así que hay que volver a mostrarlo.
    if (opened) document.activeElement.scrollIntoView({ block: 'nearest' })
  }

  viewport.addEventListener('resize', update)
  viewport.addEventListener('scroll', update)
}
