import type { AreaProgramacion } from '@prisma/client'
import type { Queue, Worker } from 'bullmq'
import { env } from '../../../config/env.js'
import { logger } from '../../../lib/logger.js'
import { createQueue, createWorker } from '../../../lib/queue.js'
import { pushService } from './push.service.js'

/**
 * Cola `push` (BullMQ): los eventos se encolan desde los services al cerrar una
 * visita/registro (no bloquean la respuesta ni la hacen fallar) y el recordatorio
 * diario de agenda se agenda como job repetible (hora de Chile).
 */
export type JobPush =
  | { tipo: 'visita-finalizada'; area: AreaProgramacion; visitaId: number; actorId: string }
  | {
      tipo: 'registro-cerrado'
      area: AreaProgramacion
      respuestaId?: number
      formularioProgramadoId?: number
      actorId: string
    }
  | { tipo: 'recordatorio-agenda' }

const COLA = 'push'
let cola: Queue<JobPush> | null = null
let worker: Worker<JobPush> | null = null

function obtenerCola(): Queue<JobPush> {
  cola ??= createQueue<JobPush>(COLA, {
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 500,
      removeOnFail: 1000,
    },
  })
  return cola
}

async function procesar(job: { data: JobPush }) {
  const d = job.data
  switch (d.tipo) {
    case 'visita-finalizada':
      return pushService.avisarVisitaFinalizada(d.area, d.visitaId, d.actorId)
    case 'registro-cerrado':
      return pushService.avisarRegistroCerrado(
        d.area,
        d.respuestaId != null ? { respuestaId: d.respuestaId } : { formularioProgramadoId: d.formularioProgramadoId! },
        d.actorId
      )
    case 'recordatorio-agenda': {
      const r = await pushService.recordatorioAgenda()
      logger.info(r, 'push: recordatorio de agenda enviado')
      return r
    }
  }
}

/** Encola un aviso. Nunca lanza: un problema de push no debe romper la operación de negocio. */
export function encolarPush(data: Exclude<JobPush, { tipo: 'recordatorio-agenda' }>): void {
  if (!env.PUSH_ENABLED || env.NODE_ENV === 'test') return
  obtenerCola()
    .add(data.tipo, data)
    .catch((err) => logger.error({ err, data }, 'push: no se pudo encolar el aviso'))
}

/** Arranca el worker y agenda el recordatorio diario (idempotente entre instancias). */
export async function iniciarPush(): Promise<void> {
  if (!env.PUSH_ENABLED || env.NODE_ENV === 'test') return
  worker = createWorker<JobPush>(COLA, procesar, { concurrency: 2 })
  worker.on('failed', (job, err) => logger.error({ err, job: job?.name, data: job?.data }, 'push: job fallido'))
  await obtenerCola().upsertJobScheduler(
    'recordatorio-agenda',
    { pattern: env.PUSH_RECORDATORIO_CRON, tz: 'America/Santiago' },
    { name: 'recordatorio-agenda', data: { tipo: 'recordatorio-agenda' }, opts: { attempts: 1 } }
  )
  logger.info({ cron: env.PUSH_RECORDATORIO_CRON }, 'push: worker iniciado')
}

export async function detenerPush(): Promise<void> {
  await worker?.close()
  await cola?.close()
}
