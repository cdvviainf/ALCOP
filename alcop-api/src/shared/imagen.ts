import Jimp from 'jimp'
import type { CalidadImagen } from '@prisma/client'
import { BusinessError } from './errors.js'

/**
 * Optimización de imágenes de hallazgos (Docs/tecnica.md §4, dec. #2). Cada foto se
 * guarda EN LA BD a la calidad elegida; se redimensiona y comprime para evitar
 * grandes volúmenes. Se usa `jimp` (JavaScript puro) en lugar de `sharp`: el
 * servidor de despliegue tiene un CPU sin x86-64-v2 y los binarios prebuilt de
 * sharp 0.33+ (y su fallback WASM-SIMD) lo requieren. jimp no tiene binario nativo.
 * `ORIGINAL` conserva los bytes (solo recorta si excede el tope); el resto re-encodea
 * a JPEG con calidad decreciente.
 */

interface Preset {
  maxDim: number
  /** null = conservar bytes originales (solo tope de dimensiones). */
  jpegQuality: number | null
}

const PRESETS: Record<CalidadImagen, Preset> = {
  ORIGINAL: { maxDim: 4000, jpegQuality: null },
  OPTIMIZADA: { maxDim: 2000, jpegQuality: 82 },
  MEDIA: { maxDim: 1280, jpegQuality: 70 },
  BAJA: { maxDim: 800, jpegQuality: 55 },
}

export interface ImagenOptimizada {
  buffer: Buffer
  mimetype: string
  tamano: number
  ancho: number | null
  alto: number | null
}

/** Mensaje para el usuario cuando la foto excede lo que el servidor procesa. */
export const MENSAJE_IMAGEN_GRANDE =
  'La foto es demasiado grande. Elige una resolución menor en la cámara (o una foto más liviana) e intenta de nuevo.'

/** jimp (jpeg-js) corta la decodificación de imágenes enormes por memoria. */
function esErrorDeTamano(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /maxMemoryUsageInMB|maxResolutionInMP|memory|allocat/i.test(msg)
}

/**
 * ¿El buffer es una imagen decodificable? Si no se puede decodificar por su tamaño
 * (resolución), lanza 413 con un mensaje que lo explica en vez de "imagen inválida".
 */
export async function esImagenValida(entrada: Buffer): Promise<boolean> {
  try {
    await Jimp.read(entrada)
    return true
  } catch (err) {
    if (esErrorDeTamano(err)) throw new BusinessError('IMAGEN_DEMASIADO_GRANDE', MENSAJE_IMAGEN_GRANDE, 413)
    return false
  }
}

export async function optimizarImagen(entrada: Buffer, calidad: CalidadImagen): Promise<ImagenOptimizada> {
  const preset = PRESETS[calidad]
  let image: Jimp
  try {
    image = await Jimp.read(entrada)
  } catch (err) {
    if (esErrorDeTamano(err)) throw new BusinessError('IMAGEN_DEMASIADO_GRANDE', MENSAJE_IMAGEN_GRANDE, 413)
    throw new BusinessError('ARCHIVO_INVALIDO', 'El archivo no es una imagen válida.', 422)
  }
  const w = image.getWidth()
  const h = image.getHeight()

  // ORIGINAL dentro del tope: se conservan los bytes tal cual.
  if (preset.jpegQuality === null && w <= preset.maxDim && h <= preset.maxDim) {
    return { buffer: entrada, mimetype: image.getMIME(), tamano: entrada.length, ancho: w, alto: h }
  }

  if (w > preset.maxDim || h > preset.maxDim) {
    // scaleToFit mantiene el aspecto y encaja dentro del tope.
    image.scaleToFit(preset.maxDim, preset.maxDim)
  }
  image.quality(preset.jpegQuality ?? 90)
  const buffer = await image.getBufferAsync(Jimp.MIME_JPEG)
  return {
    buffer,
    mimetype: 'image/jpeg',
    tamano: buffer.length,
    ancho: image.getWidth(),
    alto: image.getHeight(),
  }
}
