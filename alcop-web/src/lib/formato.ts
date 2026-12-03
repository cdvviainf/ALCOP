/** Tamaño de archivo legible (es-CL): 850 KB, 4,2 MB. */
export function formatearTamano(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.round(kb)} KB`
  return `${(kb / 1024).toLocaleString('es-CL', { maximumFractionDigits: 1 })} MB`
}

// Fecha/hora en la zona de las obras (igual que la API y la app móvil).
const TZ_OBRAS = 'America/Santiago'
const diaFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ_OBRAS, year: 'numeric', month: '2-digit', day: '2-digit' })
const horaFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ_OBRAS, hour: '2-digit', minute: '2-digit', hour12: false })

/** Hoy como YYYY-MM-DD (zona America/Santiago). */
export function hoyObra(): string {
  return diaFmt.format(new Date())
}

/** Hora actual como HH:MM (zona America/Santiago). */
export function horaActualObra(): string {
  return horaFmt.format(new Date())
}
