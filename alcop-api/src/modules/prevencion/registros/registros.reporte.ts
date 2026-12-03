import type { Prisma, TipoRespuesta } from '@prisma/client'
import { CSS_ENCABEZADO, encabezadoReporte } from '../../../shared/marca.js'
import { fechaHoraChile } from '../../../shared/offline.js'

/** Datos que consume el reporte (compartido por Registro Prevención y Técnico). */
export interface ReporteData {
  obra: { codigo: string; nombre: string }
  fecha: Date
  /** Etiqueta de la fecha: programada (Prevención) o de aplicación (Técnica). */
  fechaLabel: string
  /** "Realizado … · sincronizado …" si se cerró sin conexión (app-movil-offline §4.3-5). */
  sincronizacion?: string | null
  /** Estado mostrado en el encabezado (por defecto COMPLETADO; Técnica puede ser OBJETADO). */
  estadoTexto?: string
  formulario: {
    codigo: string
    nombre: string
    preguntas: Array<{
      id: number
      orden: number
      texto: string
      tipoRespuesta: TipoRespuesta
      opciones: string[]
    }>
  }
  respuesta: {
    estado: string
    fechaRevision: Date | null
    usuario: { nombre: string }
    respuestas: Array<{
      preguntaId: number
      valorTexto: string | null
      valorNumero: Prisma.Decimal | null
      valorCheckbox: string | null
      valorSeleccionMultiple: string[]
      valorLoteUnidad: { descripcion: string } | null
      fotos: Array<{ mimetype: string; data: { datos: Uint8Array } | null }>
      /** Correcciones No cumple → Cumple (registros técnicos — Docs/objetados-y-lotes.md). */
      correcciones?: Array<{
        valorAnterior: string
        valorNuevo: string
        observacion: string
        creadoEn: Date
        usuario: { nombre: string }
        foto: { mimetype: string; data: { datos: Uint8Array } | null } | null
      }>
    }>
  } | null
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
/** Marcas de revisión en Pregunta.texto: **texto** = negrita, *Rev* = rojo (import MS Forms). */
function textoPregunta(s: string): string {
  return esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*Rev\*/g, '<span class="rev">*Rev*</span>')
}
function fechaCorta(d: Date): string {
  const [y, m, day] = d.toISOString().slice(0, 10).split('-')
  return `${day}-${m}-${y}`
}

const CHECKBOX_LABEL: Record<string, string> = { CUMPLE: 'Cumple', NO_CUMPLE: 'No cumple', N_A: 'N.A.' }

type RespuestaRow = NonNullable<ReporteData['respuesta']>['respuestas'][number]

function valorTexto(tipo: TipoRespuesta, r: RespuestaRow | undefined): string {
  if (!r) return '<span class="muted">Sin respuesta.</span>'
  switch (tipo) {
    case 'NUMERO':
      return r.valorNumero !== null ? esc(String(r.valorNumero)) : '<span class="muted">Sin respuesta.</span>'
    case 'CHECKBOX':
      return r.valorCheckbox ? esc(CHECKBOX_LABEL[r.valorCheckbox] ?? r.valorCheckbox) : '<span class="muted">Sin respuesta.</span>'
    case 'SELECCION_MULTIPLE':
      return r.valorSeleccionMultiple.length ? esc(r.valorSeleccionMultiple.join(', ')) : '<span class="muted">Sin respuesta.</span>'
    case 'TEXTO':
    case 'TEXTO_LARGO':
      return r.valorTexto ? esc(r.valorTexto) : '<span class="muted">Sin respuesta.</span>'
    case 'LOTE_UNIDAD':
      // Respuestas previas a la conversión de "Ubicación" pueden tener solo el texto original.
      if (r.valorLoteUnidad) return esc(r.valorLoteUnidad.descripcion)
      return r.valorTexto ? esc(r.valorTexto) : '<span class="muted">Sin respuesta.</span>'
  }
}

/** HTML self-contained del reporte de un registro de formulario (cerrado). */
export function construirHtmlReporte(reg: ReporteData): string {
  const porPregunta = new Map((reg.respuesta?.respuestas ?? []).map((r) => [r.preguntaId, r]))

  const bloques = [...reg.formulario.preguntas]
    .sort((a, b) => a.orden - b.orden)
    .map((p) => {
      const r = porPregunta.get(p.id)
      const fotos = (r?.fotos ?? [])
        .filter((f) => f.data)
        .map((f) => `<img class="foto" src="data:${f.mimetype};base64,${Buffer.from(f.data!.datos).toString('base64')}" />`)
        .join('')
      const correcciones = (r?.correcciones ?? [])
        .map((c) => {
          const foto = c.foto?.data
            ? `<div class="fotos"><img class="foto" src="data:${c.foto.mimetype};base64,${Buffer.from(c.foto.data.datos).toString('base64')}" /></div>`
            : ''
          return `<div class="corr"><strong>Corregido de ${esc(CHECKBOX_LABEL[c.valorAnterior] ?? c.valorAnterior)} a ${esc(CHECKBOX_LABEL[c.valorNuevo] ?? c.valorNuevo)}</strong> el ${esc(fechaHoraChile(c.creadoEn))} por ${esc(c.usuario.nombre)}.<br/>Observación: ${esc(c.observacion)}${foto}</div>`
        })
        .join('')
      return `<div class="item">
        <p class="preg">${textoPregunta(p.texto)}</p>
        <p class="resp">${valorTexto(p.tipoRespuesta, r)}</p>
        ${fotos ? `<div class="fotos">${fotos}</div>` : ''}
        ${correcciones}
      </div>`
    })
    .join('')

  return `<!doctype html><html lang="es"><head><meta charset="utf-8" />
<style>${CSS_ENCABEZADO}
  * { box-sizing: border-box; }
  body { font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; color: #1a1a1a; font-size: 12px; margin: 0; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 14px; margin: 22px 0 8px; border-bottom: 2px solid #e0441b; padding-bottom: 4px; color: #e0441b; }
  .muted { color: #888; }
  .meta { width: 100%; border-collapse: collapse; margin-top: 6px; }
  .meta td { padding: 3px 8px 3px 0; vertical-align: top; }
  .meta td.k { color: #666; width: 140px; font-weight: 600; }
  .item { border: 1px solid #e3e3e3; border-radius: 6px; padding: 8px 10px; margin: 6px 0; page-break-inside: avoid; }
  .preg { font-weight: 500; margin: 0 0 4px; }
  .preg strong { font-weight: 800; }
  .preg .rev { color: #e5484d; font-weight: 700; }
  .resp { margin: 0; white-space: pre-wrap; }
  .fotos { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .foto { width: 150px; height: 110px; object-fit: cover; border-radius: 4px; border: 1px solid #ddd; }
  .corr { margin-top: 6px; padding: 6px 8px; border-left: 3px solid #1e7b34; background: #f1f8f3; white-space: pre-wrap; }
  .badge.obj { background: #fde8d7; color: #c2410c; }
  .badge { display: inline-block; font-size: 10px; font-weight: 700; padding: 2px 8px; border-radius: 10px; background: #eee; }
</style></head><body>
  ${encabezadoReporte('Registro de formulario')}
  <h1>Registro de Formulario</h1>
  <span class="badge${reg.estadoTexto === 'OBJETADO' ? ' obj' : ''}">${esc(reg.estadoTexto ?? 'COMPLETADO')}</span>
  <table class="meta">
    <tr><td class="k">Formulario</td><td>${esc(reg.formulario.nombre)} · ${esc(reg.formulario.codigo)}</td></tr>
    <tr><td class="k">Obra</td><td>${esc(reg.obra.nombre)} · ${esc(reg.obra.codigo)}</td></tr>
    <tr><td class="k">${esc(reg.fechaLabel)}</td><td>${fechaCorta(reg.fecha)}</td></tr>
    <tr><td class="k">Fecha de revisión</td><td>${reg.respuesta?.fechaRevision ? fechaCorta(reg.respuesta.fechaRevision) : '—'}</td></tr>
    <tr><td class="k">Completado por</td><td>${reg.respuesta ? esc(reg.respuesta.usuario.nombre) : '—'}</td></tr>
    ${reg.sincronizacion ? `<tr><td class="k">Sin conexión</td><td>${esc(reg.sincronizacion)}</td></tr>` : ''}
  </table>

  <h2>Respuestas</h2>
  ${bloques || '<p class="muted">Sin preguntas.</p>'}
</body></html>`
}
