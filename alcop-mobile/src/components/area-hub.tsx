import { useCallback, useEffect, useState } from 'react'
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter, useFocusEffect } from 'expo-router'
import { useQuery } from '@tanstack/react-query'

import { AvisosOffline, IndicadorSync } from '@/components/sync'
import { Aviso, Boton, Cargando, Insignia, Opciones, Selector, Tarjeta, ui } from '@/components/ui'
import { api } from '@/lib/api'
import { fechaCl, hoyIso } from '@/lib/fechas'
import { puede, useMe } from '@/lib/me'
import { useObras } from '@/lib/obras'
import { useLocal } from '@/lib/offline/eventos'
import { usePaquete } from '@/lib/offline/paquete'
import { useRed } from '@/lib/offline/red'
import { registrosLocales, visitasLocales, type RegistroVista, type VisitaVista } from '@/lib/offline/repo'
import { sincronizar } from '@/lib/offline/sync'
import { AREA, type AreaCodigo, type Paginado, type RegistroLista, type VisitaLista } from '@/lib/tipos'
import { colors, radius } from '@/lib/theme'

type Seccion = 'visitas' | 'registros'

/** Pestaña de un área: sus visitas y sus registros (formularios), según permisos. */
export function AreaHub({ area }: { area: AreaCodigo }) {
  const cfg = AREA[area]
  const { data: me } = useMe()
  const verVisitas = puede(me, [cfg.fnVisitas])
  const verRegistros = puede(me, [cfg.fnRegistros])
  const [seccion, setSeccion] = useState<Seccion>('visitas')

  // Si el perfil no ve visitas, parte en registros.
  useEffect(() => {
    if (me && !verVisitas && verRegistros) setSeccion('registros')
  }, [me, verVisitas, verRegistros])

  const opciones = [
    ...(verVisitas ? [{ valor: 'visitas' as const, nombre: 'Visitas' }] : []),
    ...(verRegistros ? [{ valor: 'registros' as const, nombre: 'Registros' }] : []),
  ]

  return (
    <SafeAreaView style={ui.pantalla} edges={['top']}>
      <View style={styles.cabecera}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={[styles.titulo, { flex: 1 }]}>{cfg.nombre}</Text>
          <IndicadorSync />
        </View>
        <AvisosOffline />
        {opciones.length > 1 ? <Opciones opciones={opciones} valor={seccion} onCambio={setSeccion} /> : null}
      </View>
      {!me ? (
        <Cargando />
      ) : seccion === 'visitas' && verVisitas ? (
        <ListaVisitas area={area} puedeCrear={puede(me, [cfg.fnVisitas], 'TOTAL')} />
      ) : verRegistros ? (
        <ListaRegistros area={area} puedeCrear={puede(me, [cfg.fnRegistros], 'TOTAL')} />
      ) : (
        <View style={{ padding: 16 }}>
          <Aviso texto="No tienes acceso a esta área." />
        </View>
      )}
    </SafeAreaView>
  )
}

// ─── Visitas ──────────────────────────────────────────────────────────────────
interface FilaVisita {
  key: string
  param: string
  fecha: string
  horaInicio: string | null
  estado: 'EN_CURSO' | 'FINALIZADA'
  obra: string
  usuario: string
  hallazgos: number
  pendiente: boolean
  atencion: boolean
}

function deLocal(v: VisitaVista): FilaVisita {
  return {
    key: v.clave,
    param: v.param,
    fecha: v.fecha,
    horaInicio: v.horaInicio,
    estado: v.estado,
    obra: v.obra.nombre,
    usuario: v.usuario.nombre,
    hallazgos: v.hallazgos.length,
    pendiente: v.pendientes > 0,
    atencion: !!v.atencion,
  }
}

function ListaVisitas({ area, puedeCrear }: { area: AreaCodigo; puedeCrear: boolean }) {
  const router = useRouter()
  const red = useRed()
  const [estado, setEstado] = useState<'EN_CURSO' | 'TODAS'>('EN_CURSO')
  const { data, isLoading, isError, refetch, isRefetching } = useQuery({
    queryKey: ['visitas', area, estado],
    queryFn: () =>
      api
        .get(AREA[area].visitas, {
          searchParams: { limit: '50', orden: 'fecha', dir: 'desc', ...(estado === 'EN_CURSO' ? { estado } : {}) },
        })
        .json<Paginado<VisitaLista>>(),
  })
  const { data: locales = [] } = useLocal(() => visitasLocales(area), [area])
  useFocusEffect(
    useCallback(() => {
      void refetch()
    }, [refetch])
  )

  // Lo del teléfono va primero: con datos frescos del servidor solo lo pendiente; sin
  // ellos (sin red), todo lo guardado en el teléfono.
  const conServidor = red && !!data
  const propias = locales
    .filter((v) => (conServidor ? v.pendientes > 0 || v.serverId === null : true))
    .filter((v) => estado === 'TODAS' || v.estado === 'EN_CURSO')
    .map(deLocal)
  const enTelefono = new Set(propias.map((f) => f.param))
  const delServidor: FilaVisita[] = (data?.data ?? [])
    .filter((v) => !enTelefono.has(String(v.id)))
    .map((v) => ({
      key: `s${v.id}`,
      param: String(v.id),
      fecha: v.fecha,
      horaInicio: v.horaInicio,
      estado: v.estado,
      obra: v.obra.nombre,
      usuario: v.usuario.nombre,
      hallazgos: v.hallazgos,
      pendiente: false,
      atencion: false,
    }))
  const filas = [...propias, ...delServidor]

  return (
    <FlatList
      data={filas}
      keyExtractor={(v) => v.key}
      contentContainerStyle={ui.contenido}
      refreshControl={
        <RefreshControl
          refreshing={isRefetching}
          onRefresh={() => void sincronizar({ forzar: true }).then(() => refetch())}
          tintColor={colors.primary}
        />
      }
      ListHeaderComponent={
        <View style={{ gap: 12 }}>
          {puedeCrear ? <Boton titulo="+ Nueva visita" onPress={() => router.push({ pathname: '/visita/nueva', params: { area } })} /> : null}
          <Opciones
            opciones={[
              { valor: 'EN_CURSO', nombre: 'En curso' },
              { valor: 'TODAS', nombre: 'Todas' },
            ]}
            valor={estado}
            onCambio={setEstado}
          />
          {isLoading && red ? <Cargando /> : null}
          {isError && !data ? <Aviso tono="error" texto="No se pudieron cargar las visitas. Desliza hacia abajo para reintentar." /> : null}
        </View>
      }
      ListEmptyComponent={
        !isLoading || !red ? <Aviso texto={estado === 'EN_CURSO' ? 'No hay visitas en curso.' : 'No hay visitas.'} /> : undefined
      }
      renderItem={({ item: v }) => (
        <Pressable onPress={() => router.push(`/visita/${area}/${v.param}`)} style={({ pressed }) => pressed && { opacity: 0.7 }}>
          <Tarjeta style={styles.fila}>
            <View style={styles.filaArriba}>
              <Text style={styles.filaFecha}>
                {fechaCl(v.fecha)}
                {v.horaInicio ? ` · ${v.horaInicio}` : ''}
              </Text>
              {v.pendiente ? <Insignia texto={v.atencion ? 'Revisar envío' : 'Por enviar'} tono={v.atencion ? 'error' : 'alerta'} /> : null}
              <Insignia texto={v.estado === 'EN_CURSO' ? 'En curso' : 'Finalizada'} tono={v.estado === 'EN_CURSO' ? 'alerta' : 'ok'} />
            </View>
            <Text style={styles.filaTitulo} numberOfLines={2}>
              {v.obra}
            </Text>
            <Text style={ui.sub}>
              {v.usuario} · {v.hallazgos} {v.hallazgos === 1 ? 'registro' : 'registros'}
            </Text>
          </Tarjeta>
        </Pressable>
      )}
    />
  )
}

// ─── Registros ────────────────────────────────────────────────────────────────
const ESTADO_REG: Record<string, { texto: string; tono: 'ok' | 'alerta' | 'error' | 'neutro' | 'info' }> = {
  COMPLETADO: { texto: 'Completado', tono: 'ok' },
  OBJETADO: { texto: 'Objetado', tono: 'alerta' },
  EN_PROGRESO: { texto: 'En progreso', tono: 'alerta' },
  VIGENTE: { texto: 'Hoy', tono: 'info' },
  ATRASADO: { texto: 'Atrasado', tono: 'error' },
  POR_APLICAR: { texto: 'Por aplicar', tono: 'neutro' },
}

type FiltroPrev = 'VIGENTE' | 'ATRASADO' | 'POR_APLICAR' | 'COMPLETADO'

interface FilaRegistro {
  key: string
  param: string
  fecha: string
  estado: string
  enProgreso: boolean
  formulario: { codigo: string; nombre: string }
  responsable?: string
  pendiente: boolean
  atencion: boolean
}

/** Estado de un registro guardado en el teléfono (mismo criterio que el listado de la API). */
function estadoLocal(area: AreaCodigo, r: RegistroVista): string {
  if (r.reg.cerrado) return r.reg.estado === 'OBJETADO' ? 'OBJETADO' : 'COMPLETADO'
  if (area === 'TECNICA') return 'EN_PROGRESO'
  const hoy = hoyIso()
  const f = r.reg.fecha.slice(0, 10)
  return f === hoy ? 'VIGENTE' : f < hoy ? 'ATRASADO' : 'POR_APLICAR'
}

function ListaRegistros({ area, puedeCrear }: { area: AreaCodigo; puedeCrear: boolean }) {
  const router = useRouter()
  const red = useRed()
  const { data: obrasResp, isLoading: cargandoObras } = useObras()
  const { paquete } = usePaquete()
  const obras = obrasResp?.data ?? paquete?.obras ?? []
  const [obraId, setObraId] = useState<number | null>(null)
  const [filtroPrev, setFiltroPrev] = useState<FiltroPrev>('VIGENTE')
  const [filtroTec, setFiltroTec] = useState<'EN_PROGRESO' | 'COMPLETADO' | 'OBJETADO'>('EN_PROGRESO')

  useEffect(() => {
    if (obraId === null && obras.length) setObraId(obras[0].id)
  }, [obras, obraId])

  const estado = area === 'PREVENCION' ? filtroPrev : filtroTec
  const { data, isLoading, isError, refetch, isRefetching } = useQuery({
    queryKey: ['registros', area, obraId, estado],
    queryFn: () =>
      api
        .get(AREA[area].registros, { searchParams: { obraId: String(obraId), estado, limit: '50' } })
        .json<Paginado<RegistroLista>>(),
    enabled: obraId !== null,
  })
  const { data: locales = [] } = useLocal(() => registrosLocales(area), [area])
  useFocusEffect(
    useCallback(() => {
      if (obraId !== null) void refetch()
    }, [refetch, obraId])
  )

  // Igual que en visitas: con datos del servidor, solo lo pendiente del teléfono va
  // arriba; sin red, lo guardado en el teléfono (paquete + lo hecho sin conexión).
  const conServidor = red && !!data
  const propias: FilaRegistro[] = locales
    .filter((r) => r.reg.obra.id === obraId && estadoLocal(area, r) === estado)
    .filter((r) => (conServidor ? r.pendientes > 0 || r.serverId === null : true))
    .map((r) => ({
      key: r.clave,
      param: r.param,
      fecha: r.reg.fecha,
      estado: estadoLocal(area, r),
      enProgreso: !r.reg.cerrado && (r.reg.respuestas.length > 0 || r.valores.size > 0),
      formulario: r.reg.formulario,
      pendiente: r.pendientes > 0,
      atencion: !!r.atencion,
    }))
  const enTelefono = new Set(propias.map((f) => f.param))
  const delServidor: FilaRegistro[] = (data?.data ?? [])
    .filter((r) => !enTelefono.has(String(r.id)))
    .map((r) => ({
      key: `s${r.id}`,
      param: String(r.id),
      fecha: r.fecha,
      estado: r.estado,
      enProgreso: !!r.enProgreso,
      formulario: r.formulario,
      responsable: r.responsable,
      pendiente: false,
      atencion: false,
    }))
  const filas = [...propias, ...delServidor]

  return (
    <FlatList
      data={filas}
      keyExtractor={(r) => r.key}
      contentContainerStyle={ui.contenido}
      refreshControl={
        <RefreshControl
          refreshing={isRefetching}
          onRefresh={() => void sincronizar({ forzar: true }).then(() => refetch())}
          tintColor={colors.primary}
        />
      }
      ListHeaderComponent={
        <View style={{ gap: 12 }}>
          {area === 'TECNICA' && puedeCrear ? (
            <Boton titulo="+ Aplicar formulario" onPress={() => router.push({ pathname: '/registro/nuevo', params: { obraId: obraId ?? '' } })} />
          ) : null}
          <Selector
            etiqueta="Obra"
            items={obras.map((o) => ({ id: o.id, nombre: o.nombre, detalle: o.codigo }))}
            valor={obraId}
            onCambio={(id) => setObraId(Number(id))}
            cargando={cargandoObras && !paquete}
            vacio="No tienes obras asignadas."
          />
          {area === 'PREVENCION' ? (
            <Opciones
              opciones={[
                { valor: 'VIGENTE', nombre: 'Hoy' },
                { valor: 'ATRASADO', nombre: 'Atrasados' },
                { valor: 'POR_APLICAR', nombre: 'Próximos' },
                { valor: 'COMPLETADO', nombre: 'Completados' },
              ]}
              valor={filtroPrev}
              onCambio={setFiltroPrev}
            />
          ) : (
            <Opciones
              opciones={[
                { valor: 'EN_PROGRESO', nombre: 'En progreso' },
                { valor: 'OBJETADO', nombre: 'Objetados' },
                { valor: 'COMPLETADO', nombre: 'Completados' },
              ]}
              valor={filtroTec}
              onCambio={setFiltroTec}
            />
          )}
          {isLoading && red && obraId !== null ? <Cargando /> : null}
          {isError && !data ? <Aviso tono="error" texto="No se pudieron cargar los registros. Desliza hacia abajo para reintentar." /> : null}
        </View>
      }
      ListEmptyComponent={(!isLoading || !red) && obraId !== null ? <Aviso texto="No hay registros con este filtro." /> : undefined}
      renderItem={({ item: r }) => {
        const est = ESTADO_REG[r.estado] ?? { texto: r.estado, tono: 'neutro' as const }
        return (
          <Pressable onPress={() => router.push(`/registro/${area}/${r.param}`)} style={({ pressed }) => pressed && { opacity: 0.7 }}>
            <Tarjeta style={styles.fila}>
              <View style={styles.filaArriba}>
                <Text style={styles.filaFecha}>{fechaCl(r.fecha)}</Text>
                {r.pendiente ? <Insignia texto={r.atencion ? 'Revisar envío' : 'Por enviar'} tono={r.atencion ? 'error' : 'alerta'} /> : null}
                <Insignia texto={est.texto} tono={est.tono} />
                {r.enProgreso && r.estado !== 'EN_PROGRESO' && r.estado !== 'COMPLETADO' ? <Insignia texto="En borrador" tono="alerta" /> : null}
              </View>
              <Text style={styles.filaTitulo} numberOfLines={2}>
                {r.formulario.nombre}
              </Text>
              <Text style={ui.sub}>
                {r.formulario.codigo}
                {r.responsable ? ` · ${r.responsable}` : ''}
              </Text>
            </Tarjeta>
          </Pressable>
        )
      }}
    />
  )
}

const styles = StyleSheet.create({
  cabecera: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4, gap: 10 },
  titulo: { fontSize: 24, fontWeight: '700', color: colors.ink },
  fila: { gap: 4, padding: 14, borderRadius: radius.md },
  filaArriba: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  filaFecha: { fontSize: 14, fontWeight: '700', color: colors.ink, marginRight: 'auto' },
  filaTitulo: { fontSize: 15, fontWeight: '600', color: colors.ink },
})
