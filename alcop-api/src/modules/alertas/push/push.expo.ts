import { env } from '../../../config/env.js'

/**
 * Cliente mínimo del Expo Push Service (https://docs.expo.dev/push-notifications/sending-notifications/).
 * Un solo envío para Android (FCM) e iOS (APNs): Expo enruta según el token.
 */
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
const LOTE = 100 // máximo de mensajes por request que acepta Expo

export const TOKEN_EXPO_RE = /^Expo(nent)?PushToken\[[^\]]+\]$/

export interface MensajePush {
  to: string
  title: string
  body: string
  /** Se entrega a la app al tocar la notificación (p.ej. `{ url: '/visita/TECNICA/12' }`). */
  data?: Record<string, unknown>
}

interface TicketExpo {
  status: 'ok' | 'error'
  id?: string
  message?: string
  details?: { error?: string }
}

export interface ResultadoEnvio {
  enviados: number
  errores: number
  /** Tokens que Expo reporta como inválidos/desinstalados: hay que darlos de baja. */
  tokensInvalidos: string[]
}

export async function enviarExpo(mensajes: MensajePush[]): Promise<ResultadoEnvio> {
  const res: ResultadoEnvio = { enviados: 0, errores: 0, tokensInvalidos: [] }
  for (let i = 0; i < mensajes.length; i += LOTE) {
    const lote = mensajes.slice(i, i + LOTE)
    const r = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify(
        lote.map((m) => ({ ...m, sound: 'default', priority: 'high', channelId: 'default' }))
      ),
      signal: AbortSignal.timeout(15_000),
    })
    if (!r.ok) {
      // Error del lote completo (5xx/429): se lanza para que BullMQ reintente el job.
      throw new Error(`Expo Push respondió ${r.status}: ${(await r.text()).slice(0, 300)}`)
    }
    const { data } = (await r.json()) as { data: TicketExpo[] }
    data.forEach((t, idx) => {
      if (t.status === 'ok') res.enviados++
      else {
        res.errores++
        if (t.details?.error === 'DeviceNotRegistered') res.tokensInvalidos.push(lote[idx].to)
      }
    })
  }
  return res
}
