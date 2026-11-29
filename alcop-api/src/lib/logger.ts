import pino from 'pino'
import { env } from '../config/env.js'

/**
 * Logger Pino para código fuera del ciclo de request (workers, colas, tareas
 * programadas). Dentro de un handler, usar `request.log` (CLAUDE.md §12.8).
 */
export const logger = pino({ level: env.NODE_ENV === 'production' ? 'info' : 'debug' })
