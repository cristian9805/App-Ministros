import { loadPhoto, photoFileAccept, photoFormat } from './image-thumbnail.js'

const fileLimit = 10 * 1024 * 1024
const photoLimit = 40 * 1024 * 1024
// Safari en iPhone no crea lienzos de más de 16,7 millones de píxeles.
const pixelLimit = 12_500_000
const fileError = 'Selecciona un archivo .docx, PDF o una imagen JPG, PNG, WebP, HEIC o AVIF. Los documentos admiten hasta 10 MB.'

export const songFileAccept = '.docx,.pdf,' + photoFileAccept

async function convertPhoto(file, format) {
  let image
  try {
    image = await loadPhoto(file.type === format ? file : file.slice(0, file.size, format))
    const width = image.naturalWidth ?? image.width
    const height = image.naturalHeight ?? image.height
    const scale = Math.min(1, Math.sqrt(pixelLimit / (width * height)))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    const context = canvas.getContext('2d', { alpha: false })
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', .92))
    if (!blob || blob.size > fileLimit) throw new Error('No se pudo convertir la imagen')
    return new File([blob], file.name.replace(/\.[^.]+$/u, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    throw new Error('No se pudo abrir esta imagen. Haz una captura de pantalla de la canción y selecciónala.')
  } finally {
    image?.close?.()
  }
}

// Los teléfonos entregan fotos HEIC o WebP y a veces archivos sin extensión. El formato se reconoce por el contenido.
// El servidor lee DOCX, PDF, PNG y JPG, así que las demás imágenes y las muy pesadas se convierten aquí.
export async function prepareSongFile(file) {
  const start = new TextDecoder('latin1').decode(await file.slice(0, 5).arrayBuffer())
  const document = start === '%PDF-' ? 'pdf' : start.startsWith('PK\x03\x04') ? 'docx' : null
  const photo = document ? null : await photoFormat(file)
  if ((!document && !photo) || file.size > (document ? fileLimit : photoLimit)) throw new Error(fileError)
  if (document) return { file, format: document }
  if (photo === 'image/png' && file.size <= fileLimit) return { file, format: 'png' }
  if (photo === 'image/jpeg' && file.size <= fileLimit) return { file, format: 'jpg' }
  return { file: await convertPhoto(file, photo), format: 'jpg' }
}
