const storageKey = 'ministros.theme'

function applyTheme(theme) {
  const root = document.documentElement
  root.dataset.theme = theme
  const background = getComputedStyle(root).getPropertyValue('--background').trim()
  if (background) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background)
}

export function initializeTheme() {
  let saved
  try {
    saved = localStorage.getItem(storageKey)
  } catch {
    // El tema oscuro es el predeterminado si el navegador restringe el almacenamiento.
  }
  applyTheme(saved === 'light' ? 'light' : 'dark')
}

export function changeTheme(theme) {
  applyTheme(theme)
  try {
    localStorage.setItem(storageKey, theme)
  } catch {
    // El cambio se aplica a la página aunque no pueda guardarse.
  }
}
