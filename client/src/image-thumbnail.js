// Lee fotos en los formatos habituales de los teléfonos y las reduce antes de subirlas.

const photoFileLimit = 20 * 1024 * 1024
export const photoFileAccept = [
  '.jpg', '.jpeg', '.jpe', '.jfif', '.png', '.webp', '.avif', '.heic', '.heif',
  'image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/heic', 'image/heif',
].join(',')

const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10]
const heifBrands = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1', 'mif2'])

// Reconoce el formato por los primeros bytes, porque el nombre y el tipo del archivo pueden faltar.
export async function photoFormat(file) {
  const bytes = new Uint8Array(await file.slice(0, 64).arrayBuffer())
  const text = new TextDecoder('latin1').decode(bytes)
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (pngHeader.every((byte, index) => bytes[index] === byte)) return 'image/png'
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'image/webp'
  if (bytes.length < 16 || text.slice(4, 8) !== 'ftyp') return null

  const end = Math.min(new DataView(bytes.buffer).getUint32(0), bytes.length)
  const brands = [text.slice(8, 12)]
  for (let offset = 16; offset + 4 <= end; offset += 4) brands.push(text.slice(offset, offset + 4))
  if (brands.includes('avif') || brands.includes('avis')) return 'image/avif'
  if (brands.some((brand) => heifBrands.has(brand))) return 'image/heif'
  return null
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = url
  })
}

export async function loadPhoto(blob) {
  const url = URL.createObjectURL(blob)
  try {
    return await loadImage(url)
  } catch (error) {
    if (!['image/heif', 'image/avif'].includes(blob.type)) throw error
    // El decodificador alternativo se descarga solo si el navegador no puede leer la foto.
    const { heicTo } = await import('heic-to/csp')
    return await heicTo({ blob, type: 'bitmap' })
  } finally {
    URL.revokeObjectURL(url)
  }
}

// Devuelve la imagen en base64, sin el prefijo data:.
function photoData(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = () => reject(new Error('No se pudo leer la foto.'))
    reader.readAsDataURL(blob)
  })
}

// square recorta la foto al centro. preferWebP usa ese formato si el navegador puede generarlo.
async function prepareThumbnail(file, { maxWidth, maxHeight, byteLimit, quality, square = false, preferWebP = false }) {
  if (file.size > photoFileLimit) throw new Error('Selecciona una foto de hasta 20 MB.')
  const format = await photoFormat(file)
  if (!format) throw new Error('Selecciona una foto JPG, PNG, WebP, HEIC, HEIF o AVIF.')

  // Algunos teléfonos y gestores de archivos asignan un MIME vacío o genérico.
  const blob = file.type === format ? file : file.slice(0, file.size, format)
  let image
  try {
    image = await loadPhoto(blob)
    const width = image.naturalWidth ?? image.width
    const height = image.naturalHeight ?? image.height
    const cropWidth = square ? Math.min(width, height) : width
    const cropHeight = square ? cropWidth : height
    const scale = Math.min(1, maxWidth / cropWidth, maxHeight / cropHeight)
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('Canvas 2D no disponible')
    const encode = (type) => new Promise((resolve) => canvas.toBlob(resolve, type, quality))
    let useWebP = preferWebP
    // Si una imagen muy detallada excede el presupuesto, reduce las dimensiones de la miniatura.
    for (const ratio of [1, 0.75, 0.5, 0.25]) {
      canvas.width = Math.max(1, Math.round(cropWidth * scale * ratio))
      canvas.height = Math.max(1, Math.round(cropHeight * scale * ratio))
      context.fillStyle = '#18221f'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, (width - cropWidth) / 2, (height - cropHeight) / 2, cropWidth, cropHeight,
        0, 0, canvas.width, canvas.height)
      let thumbnail = useWebP ? await encode('image/webp') : null
      // Un navegador sin codificador WebP puede devolver PNG en su lugar.
      useWebP = thumbnail?.type === 'image/webp'
      if (!useWebP) thumbnail = await encode('image/jpeg')
      if (thumbnail?.size > 0 && thumbnail.size <= byteLimit) return await photoData(thumbnail)
    }
    throw new Error('No se pudo codificar la foto')
  } catch {
    throw new Error('No se pudo abrir esta foto. Comprueba que el archivo se vea en tu galería.')
  } finally {
    image?.close?.()
  }
}

export const prepareEventCover = (file) => prepareThumbnail(file, {
  maxWidth: 1280, maxHeight: 800, byteLimit: 128 * 1024, quality: 0.87, preferWebP: true,
})
export const prepareProfilePhoto = (file) => prepareThumbnail(file, {
  maxWidth: 256, maxHeight: 256, byteLimit: 32 * 1024, quality: 0.45, square: true,
})
