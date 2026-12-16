'use client'

import { useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, KeyRound, Loader2, Pencil, Plug, Plus, Sparkles, Trash2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { z } from 'zod'

import { api } from '@/lib/api'
import { cn } from 'cn'
import { TopBar } from '@/components/layout/top-bar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

// Maestro de Proveedores de IA (Docs/ia-proveedores.md). Solo administradores.

type TipoProveedor = 'MOCK' | 'GEMINI' | 'OPENAI' | 'ANTHROPIC'
type Uso = 'ASISTENTE_VISITAS'

interface ProveedorIA {
  id: number
  nombre: string
  proveedor: TipoProveedor
  modelo: string
  tieneApiKey: boolean
  apiKeyFinal: string | null
  baseUrl: string | null
  temperatura: number | null
  maxTokens: number | null
  activo: boolean
  notas: string | null
  ultimaPrueba: { en: string; ok: boolean; mensaje: string | null } | null
  precioEntradaUsd: number | null
  precioSalidaUsd: number | null
  presupuestoMensualUsd: number | null
  alertaPorcentaje: number
  consumoMes: {
    costoUsd: number
    llamadas: number
    tokensEntrada: number
    tokensSalida: number
    porcentaje: number | null
    estado: 'SIN_PRESUPUESTO' | 'OK' | 'ALERTA' | 'AGOTADO'
  }
  usos: Uso[]
}

interface UsoIA {
  uso: Uso
  descripcion: string
  proveedor: { id: number; nombre: string; proveedor: TipoProveedor; modelo: string } | null
  actualizadoEn: string | null
}

interface ResultadoPrueba {
  ok: boolean
  mensaje: string
  latenciaMs: number
  respuesta: string | null
}

const PROVEEDORES: Record<TipoProveedor, { label: string; modelos: string[]; ayuda: string; precios?: string }> = {
  GEMINI: {
    label: 'Google Gemini',
    modelos: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    ayuda: 'API key desde Google AI Studio (aistudio.google.com).',
    precios: 'https://ai.google.dev/gemini-api/docs/pricing',
  },
  OPENAI: {
    label: 'OpenAI',
    modelos: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1'],
    ayuda: 'API key desde platform.openai.com. La URL base permite usar un servicio compatible con OpenAI.',
    precios: 'https://openai.com/api/pricing',
  },
  ANTHROPIC: {
    label: 'Anthropic Claude',
    modelos: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'],
    ayuda: 'API key desde console.anthropic.com.',
    precios: 'https://www.anthropic.com/pricing',
  },
  MOCK: { label: 'Simulado (pruebas)', modelos: ['demo'], ayuda: 'No llama a ningún servicio: respuestas de prueba, sin costo.' },
}

// Perfil típico de una consulta del asistente de visitas (Docs/ia-proveedores.md §11 P-7).
const TOKENS_ENTRADA_CONSULTA = 4000
const TOKENS_SALIDA_CONSULTA = 800

const usd = (n: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: n !== 0 && Math.abs(n) < 0.01 ? 5 : 2,
  }).format(n)

const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })

type DialogState = { mode: 'crear' } | { mode: 'editar'; row: ProveedorIA } | null

export default function ProveedoresIAPage() {
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState<DialogState>(null)
  const [eliminando, setEliminando] = useState<ProveedorIA | null>(null)
  const [probandoId, setProbandoId] = useState<number | null>(null)

  const proveedores = useQuery({
    queryKey: ['ia-proveedores'],
    queryFn: () => api.get('nucleo/ia/proveedores').json<{ data: ProveedorIA[] }>(),
  })
  const usos = useQuery({
    queryKey: ['ia-usos'],
    queryFn: () => api.get('nucleo/ia/usos').json<{ data: UsoIA[] }>(),
  })
  const refrescar = () => {
    queryClient.invalidateQueries({ queryKey: ['ia-proveedores'] })
    queryClient.invalidateQueries({ queryKey: ['ia-usos'] })
  }

  const asignar = useMutation({
    mutationFn: ({ uso, id }: { uso: Uso; id: number | null }) =>
      id === null
        ? api.delete(`nucleo/ia/usos/${uso}`).json()
        : api.put(`nucleo/ia/usos/${uso}`, { json: { proveedorIAId: id } }).json(),
    onSuccess: (_d, v) => {
      toast.success(v.id === null ? 'Asistente desactivado.' : 'Proveedor activo actualizado.')
      refrescar()
    },
    onError: (err: Error) => toast.error(err.message || 'No se pudo actualizar.'),
  })

  const probar = useMutation({
    mutationFn: (id: number) => api.post(`nucleo/ia/proveedores/${id}/probar`).json<ResultadoPrueba>(),
    onMutate: (id) => setProbandoId(id),
    onSuccess: (r) => {
      if (r.ok) toast.success(`Conexión correcta (${(r.latenciaMs / 1000).toFixed(1)} s)`)
      else toast.error(r.mensaje)
      refrescar()
    },
    onError: (err: Error) => toast.error(err.message || 'No se pudo probar.'),
    onSettled: () => setProbandoId(null),
  })

  const eliminar = useMutation({
    mutationFn: (id: number) => api.delete(`nucleo/ia/proveedores/${id}`),
    onSuccess: () => {
      toast.success('Configuración eliminada.')
      setEliminando(null)
      refrescar()
    },
    onError: (err: Error) => toast.error(err.message || 'No se pudo eliminar.'),
  })

  const lista = proveedores.data?.data ?? []
  const activos = lista.filter((p) => p.activo)

  return (
    <>
      <TopBar />
      <main className="flex-1 p-4 sm:p-8">
        <div className="max-w-4xl space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-1">
              <h1 className="text-2xl font-bold text-foreground">Proveedores de IA</h1>
              <p className="text-sm text-muted-foreground">
                Configuraciones de inteligencia artificial disponibles y cuál atiende cada función del sistema.
              </p>
            </div>
            <Button size="lg" className="font-semibold" onClick={() => setDialog({ mode: 'crear' })}>
              <Plus />
              Nueva configuración
            </Button>
          </div>

          {/* Uso activo */}
          <section className="space-y-3 rounded-xl border border-border bg-card p-5">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" />
              <h2 className="font-semibold text-foreground">Uso activo</h2>
            </div>
            {usos.isLoading ? (
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            ) : (
              (usos.data?.data ?? []).map((u) => (
                <div key={u.uso} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-medium text-foreground">{u.descripcion}</p>
                    <p className="text-xs text-muted-foreground">
                      {u.proveedor
                        ? `${PROVEEDORES[u.proveedor.proveedor].label} · ${u.proveedor.modelo}`
                        : 'Sin proveedor asignado: el asistente no está disponible para los usuarios.'}
                    </p>
                  </div>
                  <Select
                    value={u.proveedor ? String(u.proveedor.id) : 'ninguno'}
                    onValueChange={(v) =>
                      typeof v === 'string' && asignar.mutate({ uso: u.uso, id: v === 'ninguno' ? null : Number(v) })
                    }
                    items={{ ninguno: 'Desactivado', ...Object.fromEntries(activos.map((p) => [String(p.id), p.nombre])) }}
                  >
                    <SelectTrigger className="w-full sm:w-72" disabled={asignar.isPending}>
                      <SelectValue placeholder="Selecciona…" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ninguno">Desactivado</SelectItem>
                      {activos.map((p) => (
                        <SelectItem key={p.id} value={String(p.id)}>
                          {p.nombre}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))
            )}
          </section>

          {/* Configuraciones */}
          {proveedores.isLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Cargando…
            </div>
          ) : lista.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              Aún no hay configuraciones de IA. Crea la primera con “Nueva configuración”.
            </div>
          ) : (
            <div className="grid gap-3">
              {lista.map((p) => (
                <article
                  key={p.id}
                  className={cn('space-y-3 rounded-xl border border-border bg-card p-5', !p.activo && 'opacity-60')}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-foreground">{p.nombre}</h3>
                        {p.usos.length ? <Badge>En uso</Badge> : null}
                        {!p.activo ? <Badge variant="outline">Inactivo</Badge> : null}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {PROVEEDORES[p.proveedor].label} · <span className="font-mono">{p.modelo}</span>
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <Button variant="outline" size="sm" disabled={probandoId !== null} onClick={() => probar.mutate(p.id)}>
                        {probandoId === p.id ? <Loader2 className="animate-spin" /> : <Plug />}
                        Probar
                      </Button>
                      <Button variant="ghost" size="icon-sm" aria-label="Editar" onClick={() => setDialog({ mode: 'editar', row: p })}>
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Eliminar"
                        disabled={p.usos.length > 0}
                        title={p.usos.length ? 'Está en uso: asigna otra configuración antes de eliminarla' : undefined}
                        onClick={() => setEliminando(p)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                    {p.proveedor !== 'MOCK' ? (
                      <span className="inline-flex items-center gap-1">
                        <KeyRound className="size-3.5" />
                        {p.tieneApiKey ? `API key ••••${p.apiKeyFinal ?? ''}` : 'Sin API key'}
                      </span>
                    ) : null}
                    {p.ultimaPrueba ? (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1',
                          p.ultimaPrueba.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'
                        )}
                        title={p.ultimaPrueba.mensaje ?? undefined}
                      >
                        {p.ultimaPrueba.ok ? <CheckCircle2 className="size-3.5" /> : <XCircle className="size-3.5" />}
                        {p.ultimaPrueba.ok ? 'Conexión OK' : 'Falló la prueba'} · {fechaHora(p.ultimaPrueba.en)}
                      </span>
                    ) : (
                      <span>Sin probar</span>
                    )}
                    {p.baseUrl ? <span className="font-mono">{p.baseUrl}</span> : null}
                  </div>
                  {p.ultimaPrueba && !p.ultimaPrueba.ok && p.ultimaPrueba.mensaje ? (
                    <p className="text-xs text-destructive">{p.ultimaPrueba.mensaje}</p>
                  ) : null}
                  <ConsumoMes p={p} />
                  {p.notas ? <p className="text-sm text-muted-foreground">{p.notas}</p> : null}
                </article>
              ))}
            </div>
          )}
        </div>
      </main>

      <Dialog open={dialog !== null} onOpenChange={(open) => (!open ? setDialog(null) : undefined)}>
        {dialog ? (
          <ProveedorFormDialog
            key={dialog.mode === 'editar' ? dialog.row.id : 'nuevo'}
            estado={dialog}
            onDone={() => {
              setDialog(null)
              refrescar()
            }}
            onCancel={() => setDialog(null)}
          />
        ) : null}
      </Dialog>

      <Dialog open={eliminando !== null} onOpenChange={(open) => (!open ? setEliminando(null) : undefined)}>
        {eliminando ? (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Eliminar configuración</DialogTitle>
              <DialogDescription>
                ¿Seguro que quieres eliminar <span className="font-semibold text-foreground">{eliminando.nombre}</span>? Se
                borra también su API key guardada del uso del sistema.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setEliminando(null)}>
                Cancelar
              </Button>
              <Button variant="destructive" disabled={eliminar.isPending} onClick={() => eliminar.mutate(eliminando.id)}>
                {eliminar.isPending ? <Loader2 className="animate-spin" /> : null}
                Eliminar
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  )
}

// ─── Alta / edición (React Hook Form + Zod) ───────────────────────────────────
const numeroOpcional = (min: number, max: number, entero: boolean) =>
  z
    .string()
    .trim()
    .refine((v) => v === '' || (!Number.isNaN(Number(v)) && (!entero || Number.isInteger(Number(v)))), 'Número inválido')
    .refine((v) => v === '' || (Number(v) >= min && Number(v) <= max), `Debe estar entre ${min} y ${max}`)

const formSchema = z.object({
  nombre: z.string().trim().min(1, 'El nombre es obligatorio').max(80),
  proveedor: z.enum(['GEMINI', 'OPENAI', 'ANTHROPIC', 'MOCK']),
  modelo: z.string().trim().min(1, 'El modelo es obligatorio').max(120),
  apiKey: z.string().trim().refine((v) => v === '' || (v.length >= 8 && !/\s/.test(v)), 'API key inválida'),
  baseUrl: z.string().trim().refine((v) => v === '' || /^https:\/\/\S+$/.test(v), 'Debe ser una URL https'),
  temperatura: numeroOpcional(0, 2, false),
  maxTokens: numeroOpcional(1, 32000, true),
  notas: z.string().max(1000),
  activo: z.boolean(),
  precioEntradaUsd: numeroOpcional(0, 1000, false),
  precioSalidaUsd: numeroOpcional(0, 1000, false),
  presupuestoMensualUsd: numeroOpcional(0.01, 100000, false),
  alertaPorcentaje: numeroOpcional(1, 100, true),
})
type Form = z.infer<typeof formSchema>

function ProveedorFormDialog({
  estado,
  onDone,
  onCancel,
}: {
  estado: { mode: 'crear' } | { mode: 'editar'; row: ProveedorIA }
  onDone: () => void
  onCancel: () => void
}) {
  const row = estado.mode === 'editar' ? estado.row : null
  const [guardando, setGuardando] = useState(false)
  const {
    register,
    handleSubmit,
    control,
    watch,
    setError,
    formState: { errors },
  } = useForm<Form>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      nombre: row?.nombre ?? '',
      proveedor: row?.proveedor ?? 'GEMINI',
      modelo: row?.modelo ?? '',
      apiKey: '',
      baseUrl: row?.baseUrl ?? '',
      temperatura: row?.temperatura != null ? String(row.temperatura) : '',
      maxTokens: row?.maxTokens != null ? String(row.maxTokens) : '',
      notas: row?.notas ?? '',
      activo: row?.activo ?? true,
      precioEntradaUsd: row?.precioEntradaUsd != null ? String(row.precioEntradaUsd) : '',
      precioSalidaUsd: row?.precioSalidaUsd != null ? String(row.precioSalidaUsd) : '',
      presupuestoMensualUsd: row?.presupuestoMensualUsd != null ? String(row.presupuestoMensualUsd) : '',
      alertaPorcentaje: String(row?.alertaPorcentaje ?? 80),
    },
  })
  const proveedor = watch('proveedor')
  const info = PROVEEDORES[proveedor]
  const esMock = proveedor === 'MOCK'
  const cambiaProveedor = row !== null && row.proveedor !== proveedor
  const keyObligatoria = !esMock && (!row || cambiaProveedor || !row.tieneApiKey)

  async function onSubmit(v: Form) {
    if (keyObligatoria && !v.apiKey) {
      setError('apiKey', { message: 'La API key es obligatoria' })
      return
    }
    if (!esMock && v.presupuestoMensualUsd && (!v.precioEntradaUsd || !v.precioSalidaUsd)) {
      setError(!v.precioEntradaUsd ? 'precioEntradaUsd' : 'precioSalidaUsd', {
        message: 'Requerido para controlar el presupuesto',
      })
      return
    }
    const n = (x: string) => (x === '' ? null : Number(x))
    const payload = {
      nombre: v.nombre,
      proveedor: v.proveedor,
      modelo: v.modelo,
      ...(v.apiKey && !esMock ? { apiKey: v.apiKey } : {}),
      baseUrl: esMock || !v.baseUrl ? null : v.baseUrl,
      temperatura: v.temperatura === '' ? null : Number(v.temperatura),
      maxTokens: v.maxTokens === '' ? null : Number(v.maxTokens),
      notas: v.notas.trim() || null,
      precioEntradaUsd: esMock ? null : n(v.precioEntradaUsd),
      precioSalidaUsd: esMock ? null : n(v.precioSalidaUsd),
      presupuestoMensualUsd: n(v.presupuestoMensualUsd),
      alertaPorcentaje: Number(v.alertaPorcentaje || 80),
      ...(row ? { activo: v.activo } : {}),
    }
    setGuardando(true)
    try {
      if (row) await api.patch(`nucleo/ia/proveedores/${row.id}`, { json: payload })
      else await api.post('nucleo/ia/proveedores', { json: payload })
      toast.success(row ? 'Configuración actualizada.' : 'Configuración creada. Usa “Probar” para verificar la conexión.')
      onDone()
    } catch (err) {
      toast.error((err as Error).message || 'No se pudo guardar.')
    } finally {
      setGuardando(false)
    }
  }

  const err = (m?: string) => (m ? <p className="text-xs text-destructive">{m}</p> : null)

  return (
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{row ? 'Editar configuración de IA' : 'Nueva configuración de IA'}</DialogTitle>
        <DialogDescription>{info.ayuda}</DialogDescription>
      </DialogHeader>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="ia-nombre">Nombre</Label>
          <Input id="ia-nombre" placeholder="Ej. Gemini principal" aria-invalid={errors.nombre ? true : undefined} {...register('nombre')} />
          {err(errors.nombre?.message)}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Proveedor</Label>
            <Controller
              name="proveedor"
              control={control}
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(v) => typeof v === 'string' && field.onChange(v)}
                  items={Object.fromEntries(Object.entries(PROVEEDORES).map(([k, p]) => [k, p.label]))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(PROVEEDORES) as TipoProveedor[]).map((k) => (
                      <SelectItem key={k} value={k}>
                        {PROVEEDORES[k].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ia-modelo">Modelo</Label>
            <Input
              id="ia-modelo"
              list="ia-modelos"
              placeholder={info.modelos[0]}
              className="font-mono"
              aria-invalid={errors.modelo ? true : undefined}
              {...register('modelo')}
            />
            <datalist id="ia-modelos">
              {info.modelos.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            {err(errors.modelo?.message)}
          </div>
        </div>
        {!esMock ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="ia-key">API key</Label>
              <Input
                id="ia-key"
                type="password"
                autoComplete="new-password"
                placeholder={
                  row?.tieneApiKey && !cambiaProveedor ? `Guardada (••••${row.apiKeyFinal ?? ''}) — vacío para conservarla` : 'Pega la API key'
                }
                aria-invalid={errors.apiKey ? true : undefined}
                {...register('apiKey')}
              />
              {err(errors.apiKey?.message)}
              <p className="text-xs text-muted-foreground">Se guarda cifrada y nunca se vuelve a mostrar.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ia-url">URL base (opcional)</Label>
              <Input id="ia-url" placeholder="Por defecto, la del proveedor" className="font-mono" {...register('baseUrl')} />
              {err(errors.baseUrl?.message)}
            </div>
          </>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ia-temp">Temperatura (opcional)</Label>
            <Input id="ia-temp" inputMode="decimal" placeholder="0 – 2 · por defecto del proveedor" {...register('temperatura')} />
            {err(errors.temperatura?.message)}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ia-max">Máx. tokens de respuesta (opcional)</Label>
            <Input id="ia-max" inputMode="numeric" placeholder="2048" {...register('maxTokens')} />
            {err(errors.maxTokens?.message)}
          </div>
        </div>
        <PresupuestoCampos register={register} errors={errors} watch={watch} esMock={esMock} preciosUrl={info.precios} />
        <div className="space-y-1.5">
          <Label htmlFor="ia-notas">Notas (opcional)</Label>
          <textarea
            id="ia-notas"
            rows={2}
            className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            placeholder="Ej. cuenta de facturación, límites, contacto"
            {...register('notas')}
          />
        </div>
        {row ? (
          <Controller
            name="activo"
            control={control}
            render={({ field }) => (
              <div className="flex items-center gap-2.5">
                <Checkbox checked={field.value} onCheckedChange={(c) => field.onChange(Boolean(c))} />
                <Label className="cursor-pointer">Activo</Label>
              </div>
            )}
          />
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" disabled={guardando}>
            {guardando ? <Loader2 className="animate-spin" /> : null}
            {row ? 'Guardar' : 'Crear'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

// ─── Presupuesto: gasto del mes en la tarjeta (§11 P-6, P-8) ───────────────────
function ConsumoMes({ p }: { p: ProveedorIA }) {
  const c = p.consumoMes
  const color =
    c.estado === 'AGOTADO' ? 'bg-destructive' : c.estado === 'ALERTA' ? 'bg-amber-500' : 'bg-emerald-500'
  const texto =
    c.estado === 'AGOTADO'
      ? 'Presupuesto agotado: el asistente está bloqueado hasta el próximo mes.'
      : c.estado === 'ALERTA'
        ? `Superó el ${p.alertaPorcentaje}% del presupuesto.`
        : null
  return (
    <div className="space-y-1.5 rounded-lg bg-muted/50 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-foreground">Este mes</span>
        <span className="text-muted-foreground">
          <span className="font-semibold text-foreground">{usd(c.costoUsd)}</span>
          {p.presupuestoMensualUsd != null ? ` de ${usd(p.presupuestoMensualUsd)}` : ' · sin presupuesto definido'}
          {' · '}
          {c.llamadas} {c.llamadas === 1 ? 'consulta' : 'consultas'}
        </span>
      </div>
      {c.porcentaje != null ? (
        <div className="h-1.5 overflow-hidden rounded-full bg-border" role="progressbar" aria-valuenow={c.porcentaje} aria-valuemin={0} aria-valuemax={100}>
          <div className={cn('h-full rounded-full', color)} style={{ width: `${Math.min(100, c.porcentaje)}%` }} />
        </div>
      ) : null}
      {texto ? (
        <p className={cn('text-xs', c.estado === 'AGOTADO' ? 'text-destructive' : 'text-amber-600 dark:text-amber-400')}>{texto}</p>
      ) : null}
      {p.proveedor !== 'MOCK' && (p.precioEntradaUsd == null || p.precioSalidaUsd == null) ? (
        <p className="text-xs text-muted-foreground">Sin precios: el gasto no se puede calcular.</p>
      ) : null}
    </div>
  )
}

// ─── Presupuesto: campos del formulario + estimación (§11 P-1, P-4, P-7) ──────
function PresupuestoCampos({
  register,
  errors,
  watch,
  esMock,
  preciosUrl,
}: {
  register: ReturnType<typeof useForm<Form>>['register']
  errors: ReturnType<typeof useForm<Form>>['formState']['errors']
  watch: ReturnType<typeof useForm<Form>>['watch']
  esMock: boolean
  preciosUrl?: string
}) {
  const pe = Number(watch('precioEntradaUsd'))
  const ps = Number(watch('precioSalidaUsd'))
  const tope = Number(watch('presupuestoMensualUsd'))
  const hayPrecios = !esMock && watch('precioEntradaUsd') !== '' && watch('precioSalidaUsd') !== '' && !Number.isNaN(pe + ps)
  const porConsulta = hayPrecios ? (TOKENS_ENTRADA_CONSULTA * pe + TOKENS_SALIDA_CONSULTA * ps) / 1_000_000 : 0
  const err = (m?: string) => (m ? <p className="text-xs text-destructive">{m}</p> : null)

  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-4">
      <legend className="px-1 text-sm font-semibold text-foreground">Presupuesto</legend>
      {!esMock ? (
        <>
          <div className="grid items-end gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="ia-pe">Precio entrada (USD / 1M tokens)</Label>
              <Input id="ia-pe" inputMode="decimal" placeholder="Ej. 0.30" {...register('precioEntradaUsd')} />
              {err(errors.precioEntradaUsd?.message)}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ia-ps">Precio salida (USD / 1M tokens)</Label>
              <Input id="ia-ps" inputMode="decimal" placeholder="Ej. 2.50" {...register('precioSalidaUsd')} />
              {err(errors.precioSalidaUsd?.message)}
            </div>
          </div>
          {preciosUrl ? (
            <p className="text-xs text-muted-foreground">
              Precios vigentes del modelo en{' '}
              <a href={preciosUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                la página de precios del proveedor
              </a>
              .
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">El proveedor simulado no tiene costo.</p>
      )}
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ia-tope">Presupuesto mensual (USD, opcional)</Label>
          <Input id="ia-tope" inputMode="decimal" placeholder="Sin límite" {...register('presupuestoMensualUsd')} />
          {err(errors.presupuestoMensualUsd?.message)}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ia-alerta">Alertar al (% del presupuesto)</Label>
          <Input id="ia-alerta" inputMode="numeric" placeholder="80" {...register('alertaPorcentaje')} />
          {err(errors.alertaPorcentaje?.message)}
        </div>
      </div>
      {hayPrecios ? (
        <div className="rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">
          <p>
            Costo aproximado por consulta: <span className="font-semibold text-foreground">{usd(porConsulta)}</span>{' '}
            <span>
              (≈ {TOKENS_ENTRADA_CONSULTA.toLocaleString('es-CL')} tokens de entrada con 3 fotos y{' '}
              {TOKENS_SALIDA_CONSULTA.toLocaleString('es-CL')} de salida).
            </span>
          </p>
          {tope > 0 && porConsulta > 0 ? (
            <p className="pt-1">
              Con {usd(tope)} al mes alcanzan ≈{' '}
              <span className="font-semibold text-foreground">{Math.floor(tope / porConsulta).toLocaleString('es-CL')}</span>{' '}
              consultas. Es una referencia: el gasto real se mide con los tokens de cada respuesta.
            </p>
          ) : null}
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Al alcanzar el presupuesto, el asistente se bloquea hasta el mes siguiente (o hasta subir el tope).
      </p>
    </fieldset>
  )
}
