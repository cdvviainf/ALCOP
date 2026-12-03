'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { AlertCircle, Building2, ChevronRight } from 'lucide-react'

import { api } from '@/lib/api'
import { cn } from 'cn'
import { TopBar } from '@/components/layout/top-bar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { SerieMensualChart } from '@/components/modules/dashboard/serie-mensual-chart'
import { MiniDona, TarjetaDona, type Segmento } from '@/components/modules/dashboard/dona'

// Dashboard (Panel de obras y resumen): un solo GET agregado a /nucleo/dashboard.
// El backend ya acota a las obras con acceso (UsuarioObra; esAdmin ve todas) y
// devuelve null en el área que el perfil no permite ver.

type Area = 'PREVENCION' | 'TECNICA'
type EstadoObra = 'SIN_INICIAR' | 'EN_EJECUCION' | 'SUSPENDIDA' | 'TERMINADA'

interface Categoria {
  id: number | null
  codigo: string
  nombre: string
  n: number
}
interface AreaResumen {
  visitas: number
  hallazgos: Categoria[]
}
interface EstadosRegistro {
  completados: number
  objetados: number
  enProceso: number
  vencidos: number
  noIniciados: number
  total: number
}
interface RegistrosAreas {
  tecnica: EstadosRegistro | null
  prevencion: EstadosRegistro | null
}
interface ObraResumen {
  id: number
  codigo: string
  nombre: string
  estado: EstadoObra
  tecnica: AreaResumen | null
  prevencion: AreaResumen | null
  registros: RegistrosAreas
}
interface AgendaItem {
  id: number
  area: Area
  fecha: string
  vence: string
  enBorrador: boolean
  obra: { id: number; codigo: string; nombre: string }
  formulario: { id: number; codigo: string; nombre: string }
}
interface Dashboard {
  hoy: string
  permisos: { tecnica: boolean; prevencion: boolean; agenda: Area[]; registrar: Area[]; registros: Area[] }
  obras: { total: number; porEstado: Record<EstadoObra, number> }
  tecnica: AreaResumen | null
  prevencion: AreaResumen | null
  registros: RegistrosAreas
  porObra: ObraResumen[]
  agenda: { dias: number; atrasadas: AgendaItem[]; proximas: AgendaItem[] }
}

// ─── Colores por área: el color sigue a la entidad (catálogos por código; fallback por índice) ──
const COLOR_CATEGORIA: Record<Area, Record<string, string>> = {
  // Técnica — tipo de hallazgo (severidad: rojo › naranjo › amarillo)
  TECNICA: { NO_CONFORMIDAD: '#d9412f', MEJORA: '#f08a24', SUGERENCIA: '#f2c230', SIN_TIPO: '#9a9a95' },
  // Prevención — nivel de riesgo
  PREVENCION: { ALTO: '#d9412f', MEDIO: '#e29a1c', OBSERVACION: '#3a78c9', NO_CONFORMIDAD: '#3d3a36' },
}
const PALETA = ['#3a78c9', '#14807f', '#6a4cc2', '#e29a1c', '#d9412f', '#3d3a36']
const colorDe = (area: Area, c: Categoria, i: number) => COLOR_CATEGORIA[area][c.codigo] ?? PALETA[i % PALETA.length]

const AREA = {
  PREVENCION: { nombre: 'Prevención', chip: 'bg-primary/10 text-primary' },
  TECNICA: { nombre: 'Técnica', chip: 'bg-sky-600/10 text-sky-700' },
} as const

const COLOR_ESTADO: Record<EstadoObra, { nombre: string; color: string }> = {
  EN_EJECUCION: { nombre: 'En ejecución', color: '#1e7b34' },
  SIN_INICIAR: { nombre: 'Sin iniciar', color: '#0284c7' },
  SUSPENDIDA: { nombre: 'Suspendida', color: '#c2410c' },
  TERMINADA: { nombre: 'Terminada', color: '#8f8a82' },
}

const ESTADOS_REGISTRO = [
  { key: 'completados', nombre: 'Completados', color: '#1e7b34' },
  { key: 'objetados', nombre: 'Objetados', color: '#e8820c' },
  { key: 'enProceso', nombre: 'En proceso', color: '#3a78c9' },
  { key: 'vencidos', nombre: 'Vencidos', color: '#d9412f' },
  { key: 'noIniciados', nombre: 'No iniciados', color: '#9a9a95' },
] as const

// ─── Fechas (strings YYYY-MM-DD; sin zona: se comparan como días) ─────────────
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const aUtc = (s: string) => new Date(`${s}T00:00:00Z`)
function fechaCorta(s: string) {
  const d = aUtc(s)
  const t = `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} ${MESES[d.getUTCMonth()]}`
  return t.charAt(0).toUpperCase() + t.slice(1)
}
const difDias = (a: string, b: string) => Math.round((aUtc(a).getTime() - aUtc(b).getTime()) / 86_400_000)
function relativo(fecha: string, hoy: string): { texto: string; tono: 'hoy' | 'mal' | '' } {
  const d = difDias(fecha, hoy)
  if (d === 0) return { texto: 'Hoy', tono: 'hoy' }
  if (d === 1) return { texto: 'Mañana', tono: '' }
  if (d === -1) return { texto: 'Hace 1 día', tono: 'mal' }
  if (d < 0) return { texto: `Hace ${-d} días`, tono: 'mal' }
  return { texto: `En ${d} días`, tono: '' }
}
const pl = (n: number, s: string, p: string) => (n === 1 ? s : p)

// ─── Piezas ──────────────────────────────────────────────────────────────────
function ChipArea({ area }: { area: Area }) {
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap', AREA[area].chip)}>
      {AREA[area].nombre}
    </span>
  )
}

// Segmentos de las donas
const segObras = (porEstado: Record<EstadoObra, number>): Segmento[] =>
  (['EN_EJECUCION', 'SIN_INICIAR', 'SUSPENDIDA', 'TERMINADA'] as const).map((e) => ({
    key: e,
    n: porEstado[e],
    nombre: COLOR_ESTADO[e].nombre,
    color: COLOR_ESTADO[e].color,
  }))
const segHallazgos = (area: Area, data: AreaResumen): Segmento[] =>
  data.hallazgos.map((c, i) => ({ key: c.codigo, n: c.n, nombre: c.nombre, color: colorDe(area, c, i) }))
// Objetados solo existe en Técnica (Prevención no tiene ciclo de corrección).
const segRegistros = (e: EstadosRegistro, area: Area): Segmento[] =>
  ESTADOS_REGISTRO.filter((s) => area === 'TECNICA' || s.key !== 'objetados').map((s) => ({ ...s, n: e[s.key] }))
const totalHallazgos = (data: AreaResumen) => data.hallazgos.reduce((s, c) => s + c.n, 0)

/** Fila de un área en el resumen general: Visitas (anillo = hallazgos) + Registros (anillo = estados). */
function FilaArea({ area, visitas, registros }: { area: Area; visitas: AreaResumen | null; registros: EstadosRegistro | null }) {
  if (!visitas && !registros) return null
  const nombre = AREA[area].nombre
  const criterio = area === 'TECNICA' ? 'Técnica' : 'Prevención'
  return (
    <section className="space-y-3" aria-label={nombre}>
      <h2 className="flex items-center gap-2 text-[17px] font-bold">
        <ChipArea area={area} />
        {nombre}
      </h2>
      <div className={cn('grid gap-4', visitas && registros && 'lg:grid-cols-2')}>
        {visitas ? (
          <TarjetaDona
            titulo={area === 'TECNICA' ? 'Visitas Técnicas' : 'Visitas de Prevención'}
            nota={`${totalHallazgos(visitas)} ${pl(totalHallazgos(visitas), 'hallazgo', 'hallazgos')} · ${area === 'TECNICA' ? 'por tipo' : 'por nivel de riesgo'}`}
            centro={visitas.visitas}
            etiqueta={pl(visitas.visitas, 'visita', 'visitas')}
            segmentos={segHallazgos(area, visitas)}
          />
        ) : null}
        {registros ? (
          <TarjetaDona
            titulo={`Registros ${criterio}`}
            nota="Por estado"
            centro={registros.total}
            etiqueta={pl(registros.total, 'registro', 'registros')}
            segmentos={segRegistros(registros, area)}
          />
        ) : null}
      </div>
    </section>
  )
}

function FilaAgenda({ a, hoy, puedeRegistrar }: { a: AgendaItem; hoy: string; puedeRegistrar: boolean }) {
  const enCurso = a.area === 'TECNICA' && a.fecha < hoy && a.vence >= hoy
  const rel = enCurso ? { texto: `Vence ${fechaCorta(a.vence).toLowerCase()}`, tono: '' as const } : relativo(a.vence < hoy ? a.vence : a.fecha, hoy)
  const href = a.area === 'PREVENCION' ? `/registro/prevencion/${a.id}` : '/registro/tecnica'
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-border/60 px-5 py-3 last:border-b-0 hover:bg-muted/40">
      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        <span>{fechaCorta(a.fecha)}</span>
        <span
          className={cn(
            'rounded-full px-2 py-px text-[11px] font-semibold',
            rel.tono === 'hoy' && 'bg-primary text-primary-foreground',
            rel.tono === 'mal' && 'bg-destructive/10 text-destructive',
            rel.tono === '' && 'bg-muted text-muted-foreground'
          )}
        >
          {rel.texto}
        </span>
      </div>
      <div className="col-span-2 row-start-2 min-w-0">
        <div className="truncate font-semibold">{a.formulario.nombre}</div>
        <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <ChipArea area={a.area} />
          <span className="truncate">
            {a.obra.nombre} · <span className="font-mono">{a.formulario.codigo}</span>
          </span>
          {a.enBorrador ? <span className="text-[11px] font-semibold text-warn-fg">En borrador</span> : null}
        </div>
      </div>
      <div className="col-start-2 row-start-1">
        {puedeRegistrar ? (
          <Button variant="outline" size="sm" className="font-semibold" render={<Link href={href} />} nativeButton={false}>
            {a.enBorrador ? 'Continuar' : 'Iniciar'}
          </Button>
        ) : null}
      </div>
    </li>
  )
}

function Agenda({ d }: { d: Dashboard }) {
  const { atrasadas, proximas, dias } = d.agenda
  const lista = (arr: AgendaItem[], vacio: string) =>
    arr.length ? (
      <ul>
        {arr.map((a) => (
          <FilaAgenda key={a.id} a={a} hoy={d.hoy} puedeRegistrar={d.permisos.registrar.includes(a.area)} />
        ))}
      </ul>
    ) : (
      <p className="px-5 py-4 text-sm text-muted-foreground">{vacio}</p>
    )
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card" aria-labelledby="h-agenda">
      <div className="flex flex-wrap items-start justify-between gap-3 p-5 pb-4">
        <div>
          <h2 id="h-agenda" className="text-[17px] font-bold">Mi agenda de inspecciones</h2>
          <p className="text-sm text-muted-foreground">Atrasadas y próximos {dias} días, a tu nombre.</p>
        </div>
        <div className="flex gap-2">
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-xs font-semibold',
              atrasadas.length ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground'
            )}
          >
            {atrasadas.length} {pl(atrasadas.length, 'atrasada', 'atrasadas')}
          </span>
          <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
            {proximas.length} {pl(proximas.length, 'programada', 'programadas')}
          </span>
        </div>
      </div>
      <div className="max-h-[340px] flex-1 overflow-y-auto border-t border-border">
        <div className="sticky top-0 z-[1] border-b border-border bg-[color-mix(in_oklab,var(--destructive)_5%,var(--card))] px-5 py-3 text-xs font-bold uppercase tracking-wider text-destructive">
          Atrasadas · {atrasadas.length}
        </div>
        {lista(atrasadas, 'No tienes inspecciones atrasadas.')}
        <div className="sticky top-0 z-[1] border-y border-border bg-muted px-5 py-3 text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Próximos {dias} días · {proximas.length}
        </div>
        {lista(proximas, 'No tienes inspecciones programadas.')}
      </div>
    </section>
  )
}

function TarjetaObra({ o }: { o: ObraResumen }) {
  const terminada = o.estado === 'TERMINADA'
  const areas = [
    { area: 'TECNICA' as const, visitas: o.tecnica, registros: o.registros.tecnica },
    { area: 'PREVENCION' as const, visitas: o.prevencion, registros: o.registros.prevencion },
  ]
  const titulo = (area: Area, texto: string, extra?: string) => (
    <span className="flex items-center gap-2">
      <ChipArea area={area} />
      {texto}
      {extra ? <span className="font-normal text-muted-foreground">· {extra}</span> : null}
    </span>
  )

  return (
    <article className={cn('flex flex-col gap-4 rounded-2xl border border-border bg-card p-4 sm:p-5', terminada && 'bg-muted/40')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {o.registros.tecnica ? (
            <Link href={`/dashboard/obras/${o.id}`} className="font-semibold leading-tight hover:text-primary hover:underline">
              {o.nombre}
            </Link>
          ) : (
            <div className="font-semibold leading-tight">{o.nombre}</div>
          )}
          <span className="block font-mono text-xs text-muted-foreground">{o.codigo}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {o.estado !== 'EN_EJECUCION' ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
              {COLOR_ESTADO[o.estado].nombre}
            </span>
          ) : null}
          {o.registros.tecnica ? (
            <Button variant="outline" size="sm" render={<Link href={`/dashboard/obras/${o.id}`} />} nativeButton={false}>
              Detalle por lote <ChevronRight className="size-4" />
            </Button>
          ) : null}
        </div>
      </div>
      {/* 4 secciones: Visitas y Registros de Técnica y de Prevención */}
      <div className="grid gap-x-6 gap-y-5 border-t border-border pt-4 md:grid-cols-2 xl:grid-cols-4">
        {areas.flatMap(({ area, visitas, registros }) => [
          visitas ? (
            <MiniDona
              key={`v-${area}`}
              titulo={titulo(area, 'Visitas', `${totalHallazgos(visitas)} ${pl(totalHallazgos(visitas), 'hallazgo', 'hallazgos')}`)}
              centro={visitas.visitas}
              etiqueta={pl(visitas.visitas, 'visita', 'visitas')}
              segmentos={segHallazgos(area, visitas)}
              conPct={false}
            />
          ) : null,
          registros ? (
            <MiniDona
              key={`r-${area}`}
              titulo={titulo(area, 'Registros')}
              centro={registros.total}
              etiqueta={pl(registros.total, 'registro', 'registros')}
              segmentos={segRegistros(registros, area)}
              conPct={false}
            />
          ) : null,
        ])}
      </div>
    </article>
  )
}

function Cargando() {
  return (
    <div className="space-y-7" aria-busy="true" aria-label="Cargando dashboard">
      <div className="grid gap-4 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-60 rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Skeleton className="h-[380px] rounded-2xl" />
        <Skeleton className="h-[380px] rounded-2xl" />
      </div>
      <div className="grid gap-3.5 sm:grid-cols-[repeat(auto-fill,minmax(260px,1fr))]">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-48 rounded-2xl" />
        ))}
      </div>
    </div>
  )
}

// ─── Página ──────────────────────────────────────────────────────────────────
export default function DashboardPage() {
  const { data: d, isLoading, isError, refetch } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get('nucleo/dashboard').json<Dashboard>(),
    staleTime: 60_000,
  })

  const verAgenda = !!d && d.permisos.agenda.length > 0
  const hayObras = !!d && d.obras.total > 0
  const verTec = !!d && (!!d.tecnica || !!d.registros.tecnica)
  const verPrev = !!d && (!!d.prevencion || !!d.registros.prevencion)
  const verPorObra = hayObras && (verTec || verPrev)

  return (
    <>
      <TopBar />
      <main className="flex-1 p-4 sm:p-8">
        <div className="mx-auto max-w-[1280px] space-y-7">
          <header className="flex items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-foreground">Dashboard</h1>
              <p className="text-sm text-muted-foreground">Resumen de obras, visitas y registros.</p>
            </div>
            {d ? <div className="hidden text-right text-sm font-semibold sm:block">{fechaCorta(d.hoy)} {d.hoy.slice(0, 4)}</div> : null}
          </header>

          {isLoading ? <Cargando /> : null}

          {isError ? (
            <div className="flex items-center gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-sm">
              <AlertCircle className="size-5 text-destructive" />
              <span className="flex-1">No se pudo cargar el dashboard.</span>
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                Reintentar
              </Button>
            </div>
          ) : null}

          {d ? (
            <>
              {/* 1. Obras y agenda */}
              <div className={cn('grid gap-4', verAgenda && 'lg:grid-cols-2')}>
                <TarjetaDona
                  titulo="Obras"
                  nota="Por estado"
                  centro={d.obras.total}
                  etiqueta={pl(d.obras.total, 'obra', 'obras')}
                  segmentos={segObras(d.obras.porEstado)}
                />
                {verAgenda ? <Agenda d={d} /> : null}
              </div>

              {/* 2–3. Totales por área: visitas y registros */}
              {hayObras ? (
                <>
                  <FilaArea area="TECNICA" visitas={d.tecnica} registros={d.registros.tecnica} />
                  <FilaArea area="PREVENCION" visitas={d.prevencion} registros={d.registros.prevencion} />
                  {d.registros.tecnica || d.registros.prevencion ? (
                    <p className="-mt-3 text-xs italic text-muted-foreground">
                      Registros: <b>Completado</b> si está cerrado; <b>Objetado</b> (Técnica) si está cerrado con alguna respuesta No cumple; <b>Vencido</b> si no se cerró y pasó su plazo (Prevención: el día
                      agendado; Técnica: el término de la ventana); <b>En proceso</b> si está en borrador dentro del plazo; <b>No iniciado</b>{' '}
                      si aún no se registra. En Técnica el registro se asocia al agendamiento de la misma obra y formulario; los registros
                      sin agendamiento cuentan según su estado.
                    </p>
                  ) : null}
                </>
              ) : null}

              {/* 4. Gráficos mensuales por área */}
              {hayObras && (verTec || verPrev) ? (
                <div className={cn('grid gap-4', verTec && verPrev && 'xl:grid-cols-2')}>
                  {verTec ? <SerieMensualChart area="TECNICA" obras={d.porObra} /> : null}
                  {verPrev ? <SerieMensualChart area="PREVENCION" obras={d.porObra} /> : null}
                </div>
              ) : null}

              {/* 5. Por obra */}
              {verPorObra ? (
                <section className="space-y-3" aria-labelledby="h-obras">
                  <div>
                    <h2 id="h-obras" className="text-[17px] font-bold">Por obra</h2>
                    <p className="text-sm text-muted-foreground">Visitas y registros de Técnica y Prevención en cada obra a la que tienes acceso.</p>
                  </div>
                  <div className="grid gap-3.5">
                    {d.porObra.map((o) => (
                      <TarjetaObra key={o.id} o={o} />
                    ))}
                  </div>
                </section>
              ) : null}

              {d.obras.total === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
                  <Building2 className="size-6" />
                  Sin obras asignadas: el resumen aparecerá cuando se te dé acceso a una obra.
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </main>
    </>
  )
}
