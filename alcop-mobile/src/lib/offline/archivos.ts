import { Directory, File, Paths } from 'expo-file-system'
import { randomUUID } from 'expo-crypto'

/**
 * Fotos pendientes en `documentDirectory/pendientes/` (no en la caché temporal, que el
 * sistema puede borrar): aguantan si la app se cierra. Se borran al confirmarse.
 */
function carpeta(): Directory {
  const d = new Directory(Paths.document, 'pendientes')
  if (!d.exists) d.create({ intermediates: true, idempotent: true })
  return d
}

/** Copia la foto (recién tomada o elegida) a la carpeta de pendientes; devuelve su URI. */
export async function guardarFotoPendiente(uriOrigen: string): Promise<string> {
  const destino = new File(carpeta(), `${randomUUID()}.jpg`)
  await new File(uriOrigen).copy(destino)
  return destino.uri
}

export function borrarArchivo(uri: string) {
  try {
    const f = new File(uri)
    if (f.exists) f.delete()
  } catch {
    // ya no existe
  }
}

/** Bytes ocupados por las fotos pendientes. */
export function bytesPendientes(): number {
  try {
    return carpeta().size ?? 0
  } catch {
    return 0
  }
}

/** Límite de aviso de espacio (Docs/app-movil-offline.md §7). */
export const LIMITE_FOTOS_BYTES = 500 * 1024 * 1024
