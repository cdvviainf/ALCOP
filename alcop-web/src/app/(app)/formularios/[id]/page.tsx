'use client'

import { use } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CopyPlus, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@/lib/api'
import { cn } from 'cn'
import { BreadcrumbBar } from '@/components/layout/top-bar'
import { Button } from '@/components/ui/button'
import { FormularioBuilder, type BuilderValues } from '@/components/modules/formulario-builder'

interface PreguntaDetalle {
  id: number
  texto: string
  tipoRespuesta: 'CHECKBOX' | 'SELECCION_MULTIPLE' | 'NUMERO' | 'TEXTO' | 'TEXTO_LARGO' | 'LOTE_UNIDAD'
  obligatoria: boolean
  permiteFoto: boolean
  fotoObligatoria: boolean
  opciones: string[]
}
interface FormularioDetalle {
  id: number
  codigo: string
  nombre: string
  areaId: number
  areaCodigo: string
  categoriaId: number
  requiereObra: boolean
  activo: boolean
  tieneRespuestas: boolean
  preguntas: PreguntaDetalle[]
  version: number
  vigente: boolean
  versiones: Array<{ id: number; version: number; vigente: boolean; creadoEn: string }>
}

interface Me {
  esAdmin: boolean
  permisos: Record<string, string>
}

const FORM_FUNCION: Record<string, string> = { PREVENCION: 'PREV_FORMULARIOS', TECNICA: 'TEC_FORMULARIOS' }

const TIPO_TEXTO: Record<PreguntaDetalle['tipoRespuesta'], string> = {
  CHECKBOX: 'Cumple / No cumple / N.A.',
  SELECCION_MULTIPLE: 'Selección múltiple',
  NUMERO: 'Número',
  TEXTO: 'Texto',
  TEXTO_LARGO: 'Texto largo',
  LOTE_UNIDAD: 'Unidad (Lote)',
}

/** Preguntas en solo lectura (sin permiso TOTAL en Formularios del área — QA-VF-004). */
function PreguntasSoloLectura({ preguntas }: { preguntas: PreguntaDetalle[] }) {
  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="border-b border-border px-4 py-3 text-sm font-semibold">Preguntas</div>
      <ol className="divide-y divide-border">
        {preguntas.map((p, i) => (
          <li key={p.id} className="flex gap-3 px-4 py-3 text-sm">
            <span className="w-6 shrink-0 text-muted-foreground">{i + 1}.</span>
            <div className="space-y-1">
              <div>{p.texto}</div>
              <div className="text-xs text-muted-foreground">
                {TIPO_TEXTO[p.tipoRespuesta]}
                {p.obligatoria ? ' · obligatoria' : ' · opcional'}
                {p.permiteFoto ? (p.fotoObligatoria ? ' · foto obligatoria' : ' · foto opcional') : ''}
                {p.tipoRespuesta === 'SELECCION_MULTIPLE' && p.opciones.length ? ` · ${p.opciones.join(', ')}` : ''}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

export default function EditarFormularioPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const queryClient = useQueryClient()

  // Nueva versión (formularios-dinamicos.md §15.2): clona la vigente y abre su edición.
  const nuevaVersion = useMutation({
    mutationFn: () => api.post(`nucleo/formularios/${id}/versiones`).json<{ id: number; version: number }>(),
    onSuccess: (v) => {
      toast.success(`Versión ${v.version} creada. Ahora puedes agregar, quitar y modificar preguntas.`)
      // Cambió qué versión está vigente: todo lo que lista o muestra formularios
      // (pickers, agenda, detalle de la versión anterior) se vuelve a pedir.
      void queryClient.invalidateQueries()
      router.push(`/formularios/${v.id}`)
    },
    onError: (err: Error) => toast.error(err.message || 'No se pudo crear la versión.'),
  })

  const { data: me } = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get('usuarios/me').json<Me>(),
    retry: false,
  })

  const { data, isLoading, isError } = useQuery({
    queryKey: ['formulario', id],
    queryFn: () => api.get(`nucleo/formularios/${id}`).json<FormularioDetalle>(),
    retry: false,
    // Sin caché: el editor toma sus valores al montarse, así que nunca debe partir de
    // una copia vieja (versión o preguntas ya cambiadas).
    staleTime: 0,
    gcTime: 0,
  })

  // Editar y crear versiones exige TOTAL en Formularios del área (QA-VF-004).
  const puedeEditar = !!data && (me?.esAdmin === true || me?.permisos?.[FORM_FUNCION[data.areaCodigo]] === 'TOTAL')

  const initial: BuilderValues | null = data
    ? {
        codigo: data.codigo,
        nombre: data.nombre,
        areaId: data.areaId,
        categoriaId: data.categoriaId,
        requiereObra: data.requiereObra,
        activo: data.activo,
        preguntas: data.preguntas.map((p) => ({
          preguntaId: p.id,
          texto: p.texto,
          tipoRespuesta: p.tipoRespuesta,
          obligatoria: p.obligatoria,
          permiteFoto: p.permiteFoto,
          fotoObligatoria: p.fotoObligatoria,
          opcionesText: p.opciones.join('\n'),
        })),
      }
    : null

  return (
    <>
      <BreadcrumbBar backHref="/formularios" trail="Formularios" current={data?.nombre ?? 'Formulario'} />
      <main className="flex-1 p-4 sm:p-8">
        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Cargando…
          </div>
        ) : isError || !initial ? (
          <p className="text-sm text-destructive">No se pudo cargar el formulario.</p>
        ) : (
          <div className="max-w-3xl space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card p-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  Versión {data!.version}
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[11px] font-semibold',
                      data!.vigente ? 'bg-ok-bg text-ok-fg' : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {data!.vigente ? 'Vigente' : 'Anterior'}
                  </span>
                </div>
                {data!.versiones.length > 1 ? (
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {data!.versiones.map((v) => (
                      <Link
                        key={v.id}
                        href={`/formularios/${v.id}`}
                        className={cn(
                          'rounded-md border px-2 py-0.5',
                          v.id === data!.id ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border hover:bg-accent/40'
                        )}
                      >
                        v{v.version}
                        {v.vigente ? ' · vigente' : ''}
                      </Link>
                    ))}
                  </div>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  {data!.vigente
                    ? 'Los registros nuevos se crean con esta versión.'
                    : 'Los registros pendientes de esta versión se siguen completando con ella; los nuevos usan la vigente.'}
                </p>
              </div>
              {data!.vigente && puedeEditar ? (
                <Button type="button" variant="outline" disabled={nuevaVersion.isPending} onClick={() => nuevaVersion.mutate()}>
                  {nuevaVersion.isPending ? <Loader2 className="size-4 animate-spin" /> : <CopyPlus className="size-4" />}
                  Nueva versión
                </Button>
              ) : null}
            </div>
            {puedeEditar ? (
              <FormularioBuilder
                key={data!.id}
                modo="editar"
                initial={initial}
                formularioId={Number(id)}
                preguntasEditables={!data?.tieneRespuestas}
                versionAnterior={!data!.vigente}
              />
            ) : (
              <PreguntasSoloLectura preguntas={data!.preguntas} />
            )}
          </div>
        )}
      </main>
    </>
  )
}
