import { isHTTPError, isNetworkError, isTimeoutError } from 'ky'

/**
 * Preparación de fotos en el navegador antes de subirlas.
 *
 * 1. Orientación: el iPhone (Safari) entrega la foto vertical con los píxeles
 *    "acostados" y una marca EXIF de rotación. Al dibujarla en un canvas, el
 *    navegador aplica esa marca, y el JPEG resultante (sin EXIF) queda con la
 *    orientación tal como se ve en pantalla.
 * 2. Tamaño: se limita el lado mayor a FOTO_MAX_LADO (el mismo tope de la calidad
 *    ORIGINAL en la API), así una foto de 24–48 MP no excede el límite de subida
 *    ni la memoria del servidor.
 *
 * Si algo falla (formato que el navegador no decodifica, etc.) se sube el
 * archivo original y la API decide.
 */
const FOTO_MAX_LADO = 4000

/** Timeout de las subidas de fotos (ky corta a los 10 s por defecto: poco para 4G en obra). */
export const SUBIDA_TIMEOUT_MS = 180_000
const CALIDAD_JPEG = 0.9

export const MENSAJE_FOTO_GRANDE =
  'La foto es demasiado grande. Elige una resolución menor en la cámara (o una foto más liviana) e intenta de nuevo.'

function cargarImagen(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('No se pudo leer la imagen.'))
    }
    img.src = url
  })
}

export async function prepararFoto(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  try {
    const img = await cargarImagen(file)
    // naturalWidth/Height ya vienen con la orientación EXIF aplicada.
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (!w || !h) return file
    const escala = Math.min(1, FOTO_MAX_LADO / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w * escala)
    canvas.height = Math.round(h * escala)
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', CALIDAD_JPEG))
    canvas.width = 0
    canvas.height = 0
    if (!blob) return file
    const nombre = file.name.replace(/\.[^.]+$/, '') || 'foto'
    return new File([blob], `${nombre}.jpg`, { type: 'image/jpeg', lastModified: file.lastModified })
  } catch {
    return file
  }
}

export function prepararFotos(files: File[]): Promise<File[]> {
  // En serie: varias fotos grandes decodificadas a la vez agotan la memoria del iPhone.
  return files.reduce<Promise<File[]>>(
    async (acc, f) => [...(await acc), await prepararFoto(f)],
    Promise.resolve([])
  )
}

/**
 * Mensaje de error al subir fotos. Si la API no explicó el motivo (413 de un proxy,
 * conexión cortada por el tamaño, error interno al procesar), se asume que la foto
 * es demasiado grande y se pide una resolución menor.
 */
export function mensajeErrorFoto(err: unknown, porDefecto = 'No se pudo subir la foto.'): string {
  if (isHTTPError(err)) {
    const status = err.response.status
    const data = err.data as { error?: { message?: string } } | undefined
    const msgApi = data?.error?.message
    if (status === 413) return msgApi || MENSAJE_FOTO_GRANDE
    if (msgApi && status < 500) return msgApi
    return `${porDefecto} ${MENSAJE_FOTO_GRANDE}`
  }
  if (isTimeoutError(err)) {
    return `${porDefecto} La subida tardó demasiado: revisa tu conexión o elige una resolución menor en la cámara.`
  }
  // fetch cortado ("Load failed" en Safari, "Failed to fetch" en Chrome): típico de
  // un cuerpo demasiado grande o de una conexión débil.
  if (isNetworkError(err) || err instanceof TypeError) {
    return `${porDefecto} Revisa tu conexión; si la foto es muy pesada, elige una resolución menor en la cámara.`
  }
  return (err as Error)?.message || porDefecto
}
