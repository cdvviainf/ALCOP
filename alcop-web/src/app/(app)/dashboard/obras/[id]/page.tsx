'use client'

import { Fragment, use, useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { AlertCircle, ArrowLeft, FileText, Loader2, Search } from 'lucide-react'

import { api } from '@/lib/api'
import { cn } from 'cn'
import { TopBar } from '@/components/layout/top-bar'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

// Detalle por lote de una obra (Docs/objetados-y-lotes.md §5.3): avance de los
// registros técnicos por unidad de lote, de peor a mejor (el orden lo da la API).

type Estado = 'COMPLETADO' | 'OBJETADO' | 'EN_PROCESO' | 'VENCIDO' | 'NO_INICIADO'
interface FormularioLote {
  formulario: { id: number; codigo: string; nombre: string }
  estado: Estado
  registroId: number | null
  fecha: string | null
  cerrado: boolean
}
interface LoteFila {
  unidad: { id: number; descripcion: string; tipoLote: string } | null
  completados: number
  objetados: number
  enProceso: number
  vencidos: number
  noIniciados: number
  formularios: FormularioLote[]
}
interface LotesObra {
  obra: { id: number; codigo: string; nombre: string }
  hoy: string
  lotes: LoteFila[]
}

// Mismos colores que la dona de estados del Dashboard.
const COLUMNAS: Array<{ estado: Estado; campo: keyof Omit<LoteFila, 'unidad' | 'formularios'>; nombre: string; color: string }> = [
  { estado: 'COMPLETADO', campo: 'completados', nombre: 'Completados', color: '#1e7b34' },
  { estado: 'OBJETADO', campo: 'objetados', nombre: 'Objetados', color: '#e8820c' },
  { estado: 'EN_PROCESO', campo: 'enProceso', nombre: 'En proceso', color: '#3a78c9' },
  { estado: 'VENCIDO', campo: 'vencidos', nombre: 'Vencidos', color: '#d9412f' },
  { estado: 'NO_INICIADO', campo: 'noIniciados', nombre: 'No iniciados', color: '#9a9a95' },
]
const NOMBRE_ESTADO: Record<Estado, string> = {
  COMPLETADO: 'Completado',
  OBJETADO: 'Objetado',
  EN_PROCESO: 'En proceso',
  VENCIDO: 'Vencido',
  NO_INICIADO: 'No iniciado',
}

const claveFila = (l: LoteFila) => (l.unidad ? `u${l.unidad.id}` : 'sin-lote')

export default function DetalleLotesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['dashboard', 'lotes', id],
    queryFn: () => api.get(`nucleo/dashboard/obras/${id}/lotes`).json<LotesObra>(),
  })
  // Celda abierta: lote + estado cuyos formularios se listan debajo.
  const [abierto, setAbierto] = useState<{ fila: string; estado: Estado } | null>(null)

  const totales = COLUMNAS.map((c) => (data?.lotes ?? []).reduce((s, l) => s + l[c.campo], 0))

  return (
    <>
      <TopBar />
      <main className="flex-1 p-4 sm:p-8">
        <div className="mx-auto max-w-[1100px] space-y-5">
          <div className="space-y-1">
            <Button variant="ghost" size="sm" className="-ml-2" render={<Link href="/" />} nativeButton={false}>
              <ArrowLeft className="size-4" /> Dashboard
            </Button>
            <h1 className="text-2xl font-bold text-foreground">{data ? data.obra.nombre : 'Detalle por lote'}</h1>
            <p className="text-sm text-muted-foreground">
              {data ? <span className="font-mono">{data.obra.codigo}</span> : null}
              {data ? ' · ' : ''}Registros técnicos por lote, de peor a mejor: más objetados, luego vencidos y no iniciados.
            </p>
          </div>

          {isLoading ? (
            <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Cargando…
            </p>
          ) : null}
          {isError ? (
            <div className="flex items-center gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-sm">
              <AlertCircle className="size-5 text-destructive" />
              <span className="flex-1">No se pudo cargar el detalle de la obra.</span>
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                Reintentar
              </Button>
            </div>
          ) : null}

          {data && data.lotes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
              La obra no tiene unidades de lote ni registros técnicos.
            </div>
          ) : null}

          {data && data.lotes.length > 0 ? (
            <div className="overflow-x-auto rounded-2xl border border-border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Lote</TableHead>
                    {COLUMNAS.map((c) => (
                      <TableHead key={c.estado} className="text-right">
                        <span className="inline-flex items-center gap-1.5">
                          <i className="size-2 rounded-full" style={{ background: c.color }} />
                          {c.nombre}
                        </span>
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.lotes.map((l) => {
                    const fila = claveFila(l)
                    const abiertoAqui = abierto?.fila === fila ? abierto.estado : null
                    return (
                      <Fragment key={fila}>
                        <TableRow className={cn(l.objetados > 0 && 'bg-warn-bg/20')}>
                          <TableCell>
                            <div className="font-semibold">{l.unidad ? l.unidad.descripcion : 'Sin lote'}</div>
                            <div className="text-xs text-muted-foreground">
                              {l.unidad ? l.unidad.tipoLote : 'Registros sin unidad de lote'}
                            </div>
                          </TableCell>
                          {COLUMNAS.map((c) => {
                            const n = l[c.campo]
                            const activo = abiertoAqui === c.estado
                            return (
                              <TableCell key={c.estado} className="text-right tabular-nums">
                                {n > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() => setAbierto(activo ? null : { fila, estado: c.estado })}
                                    aria-expanded={activo}
                                    aria-label={`${c.nombre} de ${l.unidad?.descripcion ?? 'Sin lote'}: ${n}`}
                                    className={cn(
                                      'min-w-9 rounded-md px-2 py-1 font-semibold hover:bg-accent/60',
                                      activo && 'ring-2 ring-primary/40'
                                    )}
                                    style={{ color: c.estado === 'COMPLETADO' || c.estado === 'NO_INICIADO' ? undefined : c.color }}
                                  >
                                    {n}
                                  </button>
                                ) : (
                                  <span className="px-2 text-muted-foreground">0</span>
                                )}
                              </TableCell>
                            )
                          })}
                        </TableRow>
                        {abiertoAqui ? (
                          <TableRow className="bg-muted/30 hover:bg-muted/30">
                            <TableCell colSpan={COLUMNAS.length + 1}>
                              <ListaFormularios
                                titulo={`${COLUMNAS.find((c) => c.estado === abiertoAqui)!.nombre} · ${l.unidad?.descripcion ?? 'Sin lote'}`}
                                formularios={l.formularios.filter((f) => f.estado === abiertoAqui)}
                              />
                            </TableCell>
                          </TableRow>
                        ) : null}
                      </Fragment>
                    )
                  })}
                  <TableRow className="border-t-2 font-semibold hover:bg-transparent">
                    <TableCell>Total</TableCell>
                    {totales.map((t, i) => (
                      <TableCell key={COLUMNAS[i].estado} className="px-4 text-right tabular-nums">
                        {t}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          ) : null}

          <p className="text-xs italic text-muted-foreground">
            Cada formulario técnico que aplica al tipo de lote (según sus procedimientos) cuenta una vez por lote, con el estado de su
            registro más reciente. <b>Objetado</b>: cerrado con alguna respuesta No cumple. <b>Vencido</b>: el formulario estaba
            agendado en la obra y su plazo terminó sin cerrarse. <b>No iniciado</b>: aún no se aplica. Los registros sin unidad de lote
            van en &quot;Sin lote&quot;, uno por registro.
          </p>
        </div>
      </main>
    </>
  )
}

function ListaFormularios({ titulo, formularios }: { titulo: string; formularios: FormularioLote[] }) {
  return (
    <div className="space-y-2 py-1">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</p>
      <ul className="divide-y divide-border/60 rounded-lg border border-border bg-card">
        {formularios.map((f, i) => (
          <li key={`${f.formulario.id}-${f.registroId ?? i}`} className="flex flex-wrap items-center gap-3 px-3 py-2">
            <span className="font-mono text-xs text-muted-foreground">{f.formulario.codigo}</span>
            <span className="min-w-0 flex-1 truncate text-sm">{f.formulario.nombre}</span>
            {f.fecha ? (
              <span className="text-xs tabular-nums text-muted-foreground">{f.fecha.split('-').reverse().join('-')}</span>
            ) : null}
            {f.registroId ? (
              <span className="flex gap-1.5">
                <Button variant="outline" size="sm" render={<Link href={`/registro/tecnica/${f.registroId}`} />} nativeButton={false}>
                  <Search className="size-4" /> Ver
                </Button>
                {f.cerrado ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => window.open(`/api/tecnica/registros/${f.registroId}/reporte.pdf`, '_blank')}
                  >
                    <FileText className="size-4" /> PDF
                  </Button>
                ) : null}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">{NOMBRE_ESTADO[f.estado]} · sin registro</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
