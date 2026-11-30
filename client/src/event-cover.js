export const eventCoverLimit = 20 * 1024 * 1024
export const eventCoverAccept = [
  '.jpg', '.jpeg', '.jpe', '.jfif', '.png', '.webp', '.avif', '.heic', '.heif',
  'image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/heic', 'image/heif',
].join(',')

const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10]
const thumbnailLimit = 32 * 1024
const heifBrands = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1', 'mif2'])

export async function coverFormat(file) {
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

async function loadCover(blob) {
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

function coverData(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = () => reject(new Error('No se pudo leer la foto de portada.'))
    reader.readAsDataURL(blob)
  })
}

export async function prepareEventCover(file) {
  const format = await coverFormat(file)
  if (!format) throw new Error('Selecciona una foto JPG, PNG, WebP, HEIC, HEIF o AVIF.')

  // Algunos teléfonos y gestores de archivos asignan un MIME vacío o genérico.
  const blob = file.type === format ? file : file.slice(0, file.size, format)
  let image
  try {
    image = await loadCover(blob)
    const width = image.naturalWidth ?? image.width
    const height = image.naturalHeight ?? image.height
    const scale = Math.min(1, 384 / width, 216 / height)
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('Canvas 2D no disponible')
    // Si una imagen muy detallada excede el presupuesto, reduce las dimensiones de la miniatura.
    for (const ratio of [1, 0.75, 0.5, 0.25]) {
      canvas.width = Math.max(1, Math.round(width * scale * ratio))
      canvas.height = Math.max(1, Math.round(height * scale * ratio))
      context.fillStyle = '#18221f'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const thumbnail = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.45))
      if (thumbnail?.size > 0 && thumbnail.size <= thumbnailLimit) return await coverData(thumbnail)
    }
    throw new Error('No se pudo codificar la portada')
  } catch {
    throw new Error('No se pudo abrir esta foto. Comprueba que el archivo se vea en tu galería.')
  } finally {
    image?.close?.()
  }
}
