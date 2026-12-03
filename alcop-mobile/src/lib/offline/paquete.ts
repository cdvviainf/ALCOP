import { api } from '../api'
import type { AreaCodigo, Paquete } from '../tipos'
import { db, json } from './db'
import { emitirCambio, useLocal } from './eventos'
import { guardarRegistroServidor, guardarVisitaServidor, podarTrabajo } from './repo'
import { usuarioActual } from './sesion'

/**
 * Paquete offline (Docs/app-movil-offline.md §5.1): lo necesario para trabajar sin
 * red. Se guarda entero por usuario y su trabajo abierto se copia al repositorio local.
 */
const VERSION_PAQUETE = 1
/** Se vuelve a pedir al volver al primer plano si tiene más de 15 min. */
export const PAQUETE_VIGENTE_MS = 15 * 60_000
/** Con más de 7 días sin actualizar se avisa (§7). */
export const PAQUETE_VIEJO_MS = 7 * 24 * 3600_000

interface Guardado {
  paquete: Paquete
  descargadoEn: string
}

let cache: { usuarioId: string; g: Guardado | null } | null = null

export async function paqueteGuardado(): Promise<Guardado | null> {
  const u = usuarioActual()
  if (!u) return null
  if (cache?.usuarioId === u.id) return cache.g
  const row = await db().getFirstAsync<{ json: string; descargadoEn: string }>(
    'SELECT json, descargadoEn FROM paquete WHERE usuarioId = ?',
    u.id
  )
  const p = row ? json<Paquete | null>(row.json, null) : null
  const g = p && p.version === VERSION_PAQUETE ? { paquete: p, descargadoEn: row!.descargadoEn } : null
  cache = { usuarioId: u.id, g }
  return g
}

export function usePaquete() {
  const { data, cargando } = useLocal(() => paqueteGuardado(), [usuarioActual()?.id])
  return { paquete: data?.paquete ?? null, descargadoEn: data?.descargadoEn ?? null, cargando }
}

let descargando: Promise<void> | null = null

/** Descarga el paquete y actualiza el trabajo local. Una sola descarga a la vez. */
export function descargarPaquete(): Promise<void> {
  if (descargando) return descargando
  descargando = (async () => {
    const u = usuarioActual()
    if (!u) return
    const p = await api.get('movil/paquete', { timeout: 90_000 }).json<Paquete>()
    if (usuarioActual()?.id !== u.id) return // cambió la sesión mientras tanto
    const descargadoEn = new Date().toISOString()
    await db().runAsync(
      'INSERT OR REPLACE INTO paquete (usuarioId, json, generadoEn, descargadoEn) VALUES (?, ?, ?, ?)',
      u.id,
      JSON.stringify(p),
      p.generadoEn,
      descargadoEn
    )
    cache = { usuarioId: u.id, g: { paquete: p, descargadoEn } }
    await importar(u.id, p)
    emitirCambio()
  })().finally(() => {
    descargando = null
  })
  return descargando
}

async function importar(usuarioId: string, p: Paquete) {
  const visitas = new Set<string>()
  const registros = new Set<string>()
  for (const area of ['TECNICA', 'PREVENCION'] as AreaCodigo[]) {
    for (const v of p.visitas[area]) {
      await guardarVisitaServidor(area, v, p.generadoEn)
      visitas.add(`${area}-${v.id}`)
    }
  }
  for (const r of p.registrosPrevencion) {
    await guardarRegistroServidor('PREVENCION', r, p.generadoEn)
    registros.add(`PREVENCION-${r.id}`)
  }
  for (const r of p.registrosTecnicos) {
    await guardarRegistroServidor('TECNICA', r, p.generadoEn)
    registros.add(`TECNICA-${r.id}`)
  }
  await podarTrabajo(usuarioId, { visitas, registros })
}

/** Olvida el paquete en memoria (cambio de usuario). */
export function olvidarPaquete() {
  cache = null
}
