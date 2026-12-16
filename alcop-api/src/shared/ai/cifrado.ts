import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { env } from '../../config/env.js'
import { BusinessError } from '../errors.js'

// Cifrado de API keys de proveedores de IA (Docs/ia-proveedores.md §4, D-4).
// AES-256-GCM con IA_SECRET_KEY (32 bytes base64). Formato: v1:<iv>:<tag>:<datos> (base64).

function clave(): Buffer {
  if (!env.IA_SECRET_KEY) {
    throw new BusinessError(
      'IA_SECRET_NO_CONFIGURADO',
      'Falta la variable IA_SECRET_KEY en el servidor: no se pueden guardar ni usar API keys de IA.',
      503
    )
  }
  return Buffer.from(env.IA_SECRET_KEY, 'base64')
}

export function cifrarSecreto(texto: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', clave(), iv)
  const datos = Buffer.concat([cipher.update(texto, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), datos.toString('base64')].join(':')
}

export function descifrarSecreto(cifrado: string): string {
  const [version, iv, tag, datos] = cifrado.split(':')
  if (version !== 'v1' || !iv || !tag || !datos) {
    throw new BusinessError('IA_SECRET_INVALIDO', 'La API key guardada tiene un formato inválido. Vuelva a ingresarla.', 409)
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', clave(), Buffer.from(iv, 'base64'))
    decipher.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(datos, 'base64')), decipher.final()]).toString('utf8')
  } catch {
    // Típicamente: IA_SECRET_KEY cambió desde que se guardó la key.
    throw new BusinessError(
      'IA_SECRET_INVALIDO',
      'No se pudo descifrar la API key guardada (¿cambió IA_SECRET_KEY?). Vuelva a ingresarla.',
      409
    )
  }
}
