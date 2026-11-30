'use client'

import { cn } from 'cn'

/**
 * Estado de los registros (formularios) por área: resumen general (todas las obras),
 * tabla por obra y una dona por obra. Los conteos vienen agregados de
 * GET /nucleo/dashboard (`registros` y `porObra[].registros`).
 */

type Area = 'PREVENCION' | 'TECNICA'

export interface EstadosRegistro {
  completados: number
  enProceso: number
  vencidos: number
  noIniciados: number
  total: number
}
export interface RegistrosAreas {
  tecnica: EstadosRegistro | null
  prevencion: EstadosRegistro | null
}
export interface ObraRegistros {
  id: number
  codigo: string
  nombre: string
  registros: RegistrosAreas
}

const ESTADOS = [
  { key: 'completados', nombre: 'Completados', color: '#1e7b34' },
  { key: 'enProceso', nombre: 'En proceso', color: '#3a78c9' },
  { key: 'vencidos', nombre: 'Vencidos', color: '#d9412f' },
  { key: 'noIniciados', nombre: 'No iniciados', color: '#9a9a95' },
] as const

const AREAS: Array<{ area: Area; campo: keyof RegistrosAreas; nombre: string; chip: string }> = [
  { area: 'TECNICA', campo: 'tecnica', nombre: 'Técnica', chip: 'bg-sky-600/10 text-sky-700' },
  { area: 'PREVENCION', campo: 'prevencion', nombre: 'Prevención', chip: 'bg-primary/10 text-primary' },
]

const fmt = new Intl.NumberFormat('es-CL')
const pct = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)}%` : '—')

function Chip({ nombre, chip }: { nombre: string; chip: string }) {
  return <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap', chip)}>{nombre}</span>
}

/** Dona SVG (sin librería): un arco por estado, total al centro. */
function Dona({ e, size = 140, grosor = 18 }: { e: EstadosRegistro; size?: number; grosor?: number }) {
  const r = (size - grosor) / 2
  const c = 2 * Math.PI * r
  let acumulado = 0
  const etiqueta = ESTADOS.map((s) => `${e[s.key]} ${s.nombre.toLowerCase()}`).join(', ')
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${e.total} registros: ${etiqueta}`} className="flex-none">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth={grosor} />
      {e.total
        ? ESTADOS.map((s) => {
            const n = e[s.key]
            if (!n) return null
            const largo = (n / e.total) * c
            const arco = (
              <circle
                key={s.key}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth={grosor}
                // 1px de separación entre arcos (salvo si es uno solo)
                strokeDasharray={`${Math.max(largo - (n === e.total ? 0 : 1.5), 0.5)} ${c}`}
                strokeDashoffset={-acumulado}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
              >
                <title>{`${s.nombre}: ${n} (${pct(n, e.total)})`}</title>
              </circle>
            )
            acumulado += largo
            return arco
          })
        : null}
      <text x="50%" y="48%" textAnchor="middle" dominantBaseline="middle" className="fill-foreground font-bold tabular-nums" fontSize={size / 5}>
        {fmt.format(e.total)}
      </text>
      <text x="50%" y="66%" textAnchor="middle" dominantBaseline="middle" className="fill-muted-foreground" fontSize={size / 13}>
        {e.total === 1 ? 'registro' : 'registros'}
      </text>
    </svg>
  )
}

function Leyenda({ e, compacta = false }: { e: EstadosRegistro; compacta?: boolean }) {
  return (
    <ul className={cn('flex w-full min-w-0 flex-1 flex-col', compacta ? 'gap-1' : 'gap-2')}>
      {ESTADOS.map((s) => (
        <li
          key={s.key}
          className={cn('flex items-center gap-2.5 rounded-xl', compacta ? 'px-0 text-xs' : 'h-9 px-3 text-sm')}
          style={compacta ? undefined : { background: `color-mix(in oklab, ${s.color} 12%, transparent)` }}
        >
          <span className={cn('min-w-6 font-bold leading-none tabular-nums', compacta ? 'text-sm' : 'text-lg')}>{fmt.format(e[s.key])}</span>
          <i className="size-2.5 flex-none rounded-full" style={{ background: s.color }} />
          <span className="truncate">{s.nombre}</span>
          <span className="ml-auto text-muted-foreground tabular-nums">{pct(e[s.key], e.total)}</span>
        </li>
      ))}
    </ul>
  )
}

function TablaPorObra({ obras, total, areas }: { obras: ObraRegistros[]; total: RegistrosAreas; areas: typeof AREAS }) {
  const celda = 'px-3 py-2 text-right tabular-nums'
  const fila = (e: EstadosRegistro) => (
    <>
      {ESTADOS.map((s) => (
        <td key={s.key} className={celda}>
          {fmt.format(e[s.key])}
        </td>
      ))}
      <td className={cn(celda, 'font-semibold')}>{fmt.format(e.total)}</td>
      <td className={celda}>{pct(e.completados, e.total)}</td>
      <td className={cn(celda, e.vencidos ? 'font-semibold text-destructive' : '')}>{pct(e.vencidos, e.total)}</td>
    </>
  )
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card">
      <table className="w-full min-w-[760px] text-sm">
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            <th className="px-3 py-2.5 text-left font-semibold">Obra</th>
            {areas.length > 1 ? <th className="px-3 py-2.5 text-left font-semibold">Área</th> : null}
            {ESTADOS.map((s) => (
              <th key={s.key} className="px-3 py-2.5 text-right font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <i className="size-2 rounded-full" style={{ background: s.color }} />
                  {s.nombre}
                </span>
              </th>
            ))}
            <th className="px-3 py-2.5 text-right font-semibold">Total</th>
            <th className="px-3 py-2.5 text-right font-semibold">% completados</th>
            <th className="px-3 py-2.5 text-right font-semibold">% vencidos</th>
          </tr>
        </thead>
        <tbody>
          {obras.map((o) =>
            areas.map((a, i) => {
              const e = o.registros[a.campo]
              if (!e) return null
              return (
                <tr key={`${o.id}-${a.area}`} className={cn('border-border/60', i === areas.length - 1 && 'border-b')}>
                  {i === 0 ? (
                    <td className="px-3 py-2 align-top font-medium" rowSpan={areas.length}>
                      {o.nombre}
                    </td>
                  ) : null}
                  {areas.length > 1 ? (
                    <td className="px-3 py-2">
                      <Chip nombre={a.nombre} chip={a.chip} />
                    </td>
                  ) : null}
                  {fila(e)}
                </tr>
              )
            })
          )}
          {areas.map((a, i) => {
            const e = total[a.campo]
            if (!e) return null
            return (
              <tr key={`total-${a.area}`} className="bg-muted/60 font-semibold">
                {i === 0 ? (
                  <td className="px-3 py-2 align-top font-bold" rowSpan={areas.length}>
                    Total general
                  </td>
                ) : null}
                {areas.length > 1 ? (
                  <td className="px-3 py-2">
                    <Chip nombre={a.nombre} chip={a.chip} />
                  </td>
                ) : null}
                {fila(e)}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function RegistrosEstado({ total, obras }: { total: RegistrosAreas; obras: ObraRegistros[] }) {
  const areas = AREAS.filter((a) => total[a.campo] !== null)
  if (!areas.length) return null
  return (
    <section className="space-y-4" aria-labelledby="h-registros">
      <div>
        <h2 id="h-registros" className="text-[17px] font-bold">Estado de los registros</h2>
        <p className="text-sm text-muted-foreground">
          Formularios agendados y registros de cada área, sumando todas tus obras.
        </p>
      </div>

      {/* Resumen general */}
      <div className={cn('grid gap-4', areas.length > 1 && 'lg:grid-cols-2')}>
        {areas.map((a) => {
          const e = total[a.campo]!
          return (
            <article key={a.area} className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xl font-bold leading-tight">Registros {a.nombre}</h3>
                <span className="text-xs text-muted-foreground">Todas las obras</span>
              </div>
              <div className="my-4 h-px bg-border" />
              <div className="flex flex-col items-center gap-5 sm:flex-row">
                <Dona e={e} size={160} grosor={22} />
                <Leyenda e={e} />
              </div>
            </article>
          )
        })}
      </div>

      {obras.length ? <TablaPorObra obras={obras} total={total} areas={areas} /> : null}
      <p className="text-xs italic text-muted-foreground">
        Criterio: <b>Completado</b> si el registro está cerrado; <b>Vencido</b> si no se cerró y ya pasó su plazo (Prevención: el día
        agendado; Técnica: el término de la ventana); <b>En proceso</b> si está en borrador dentro del plazo; <b>No iniciado</b> si aún no
        se registra. En Técnica, el registro se asocia al agendamiento de la misma obra y formulario hecho en su ventana; los registros
        sin agendamiento se cuentan según su estado.
      </p>

      {/* Por obra */}
      {obras.length ? (
        <div className="grid gap-3.5 sm:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]">
          {obras.map((o) => (
            <article key={o.id} className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4">
              <div className="min-w-0">
                <div className="font-semibold leading-tight">{o.nombre}</div>
                <span className="font-mono text-xs text-muted-foreground">{o.codigo}</span>
              </div>
              {areas.map((a, i) => {
                const e = o.registros[a.campo]
                if (!e) return null
                return (
                  <div key={a.area} className={cn('space-y-2', i > 0 && 'border-t border-border pt-4')}>
                    <Chip nombre={a.nombre} chip={a.chip} />
                    <div className="flex items-center gap-4">
                      <Dona e={e} size={104} grosor={14} />
                      <Leyenda e={e} compacta />
                    </div>
                  </div>
                )
              })}
            </article>
          ))}
        </div>
      ) : null}
    </section>
  )
}
