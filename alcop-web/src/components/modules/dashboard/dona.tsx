'use client'

import { cn } from 'cn'

/**
 * Dona SVG (sin librería: render inmediato) + leyenda, usada en todo el Dashboard.
 * El número del centro puede ser distinto de la suma de los segmentos (p. ej. en
 * Visitas el centro son las visitas y el anillo, sus hallazgos por tipo).
 */

export interface Segmento {
  key: string
  nombre: string
  color: string
  n: number
}

const fmt = new Intl.NumberFormat('es-CL')
export const pct = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)}%` : '—')

export function Dona({
  segmentos,
  centro,
  etiqueta,
  size = 140,
  grosor = 18,
}: {
  segmentos: Segmento[]
  centro: number
  etiqueta: string
  size?: number
  grosor?: number
}) {
  const total = segmentos.reduce((s, x) => s + x.n, 0)
  const r = (size - grosor) / 2
  const c = 2 * Math.PI * r
  const medio = size / 2
  let acumulado = 0
  const aria = `${centro} ${etiqueta}${total ? ': ' + segmentos.map((s) => `${s.n} ${s.nombre.toLowerCase()}`).join(', ') : ''}`
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={aria} className="flex-none">
      <circle cx={medio} cy={medio} r={r} fill="none" stroke="var(--muted)" strokeWidth={grosor} />
      {total
        ? segmentos.map((s) => {
            if (!s.n) return null
            const largo = (s.n / total) * c
            const arco = (
              <circle
                key={s.key}
                cx={medio}
                cy={medio}
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth={grosor}
                // pequeña separación entre arcos (salvo si es uno solo)
                strokeDasharray={`${Math.max(largo - (s.n === total ? 0 : 1.5), 0.5)} ${c}`}
                strokeDashoffset={-acumulado}
                transform={`rotate(-90 ${medio} ${medio})`}
              >
                <title>{`${s.nombre}: ${s.n} (${pct(s.n, total)})`}</title>
              </circle>
            )
            acumulado += largo
            return arco
          })
        : null}
      <text x="50%" y="47%" textAnchor="middle" dominantBaseline="middle" className="fill-foreground font-bold tabular-nums" fontSize={size / 5}>
        {fmt.format(centro)}
      </text>
      <text x="50%" y="66%" textAnchor="middle" dominantBaseline="middle" className="fill-muted-foreground" fontSize={Math.max(9, size / 13)}>
        {etiqueta}
      </text>
    </svg>
  )
}

export function Leyenda({
  segmentos,
  compacta = false,
  conPct = true,
}: {
  segmentos: Segmento[]
  compacta?: boolean
  conPct?: boolean
}) {
  const total = segmentos.reduce((s, x) => s + x.n, 0)
  return (
    <ul className={cn('flex w-full min-w-0 flex-1 flex-col', compacta ? 'gap-1' : 'gap-2')}>
      {segmentos.map((s) => (
        <li
          key={s.key}
          className={cn('flex items-center gap-2.5 rounded-xl', compacta ? 'text-xs' : 'h-9 px-3 text-sm')}
          style={compacta ? undefined : { background: `color-mix(in oklab, ${s.color} 12%, transparent)` }}
        >
          <span className={cn('min-w-6 font-bold leading-none tabular-nums', compacta ? 'text-sm' : 'text-lg')}>{fmt.format(s.n)}</span>
          <i className="size-2.5 flex-none rounded-full" style={{ background: s.color }} />
          <span className="truncate" title={s.nombre}>{s.nombre}</span>
          {conPct ? <span className="ml-auto text-muted-foreground tabular-nums">{pct(s.n, total)}</span> : null}
        </li>
      ))}
    </ul>
  )
}

/** Tarjeta grande: título, dona y leyenda (resumen general). */
export function TarjetaDona({
  titulo,
  nota,
  segmentos,
  centro,
  etiqueta,
  pie,
  className,
}: {
  titulo: string
  nota?: string
  segmentos: Segmento[]
  centro: number
  etiqueta: string
  pie?: React.ReactNode
  className?: string
}) {
  return (
    <article className={cn('flex min-w-0 flex-col rounded-2xl border border-border bg-card p-5', className)}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xl font-bold leading-tight">{titulo}</h3>
        {nota ? <span className="text-xs text-muted-foreground">{nota}</span> : null}
      </div>
      <div className="my-4 h-px bg-border" />
      <div className="flex flex-1 flex-col items-center gap-5 sm:flex-row">
        <Dona segmentos={segmentos} centro={centro} etiqueta={etiqueta} size={160} grosor={22} />
        <Leyenda segmentos={segmentos} />
      </div>
      {pie}
    </article>
  )
}

/** Bloque compacto (tarjeta por obra): título, dona chica y leyenda. */
export function MiniDona({
  titulo,
  segmentos,
  centro,
  etiqueta,
  conPct = true,
}: {
  titulo: React.ReactNode
  segmentos: Segmento[]
  centro: number
  etiqueta: string
  conPct?: boolean
}) {
  return (
    <div className="min-w-0 space-y-2">
      <div className="text-xs font-semibold">{titulo}</div>
      <div className="flex items-center gap-3">
        <Dona segmentos={segmentos} centro={centro} etiqueta={etiqueta} size={84} grosor={11} />
        <Leyenda segmentos={segmentos} compacta conPct={conPct} />
      </div>
    </div>
  )
}
