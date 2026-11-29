import { z } from 'zod'

export const registrarDispositivoSchema = z.object({
  token: z.string().trim().min(1).max(255),
  plataforma: z.enum(['ANDROID', 'IOS']),
})

export const quitarDispositivoSchema = z.object({
  token: z.string().trim().min(1).max(255),
})

export type RegistrarDispositivoInput = z.infer<typeof registrarDispositivoSchema>
