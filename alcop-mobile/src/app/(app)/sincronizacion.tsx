import { useState } from 'react'
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'

import { hace } from '@/components/sync'
import { Aviso, Boton, Insignia, Tarjeta, TituloSeccion, ui } from '@/components/ui'
import { mensajeDeError } from '@/lib/api'
import { bytesPendientes, LIMITE_FOTOS_BYTES } from '@/lib/offline/archivos'
import { opsDelUsuario, reintentarGrupo, type Op, type TipoOp } from '@/lib/offline/cola'
import { useLocal } from '@/lib/offline/eventos'
import { descargarPaquete, usePaquete } from '@/lib/offline/paquete'
import { useRed } from '@/lib/offline/red'
import { descartarGrupo, leerRegistroPorClave, leerVisitaPorClave } from '@/lib/offline/repo'
import { usuarioActual } from '@/lib/offline/sesion'
import { sincronizar, useEstadoSync } from '@/lib/offline/sync'
import { fechaCl } from '@/lib/fechas'
import { AREA } from '@/lib/tipos'
import { colors } from '@/lib/theme'

const NOMBRE_OP: Record<TipoOp, string> = {
  CREAR_VISITA: 'Crear la visita',
  CREAR_HALLAZGO: 'Agregar registro con fotos',
  BORRAR_HALLAZGO: 'Quitar registro',
  EDITAR_HALLAZGO: 'Editar registro',
  FINALIZAR_VISITA: 'Finalizar la visita',
  APLICAR_FORMULARIO: 'Aplicar el formulario',
  GUARDAR_RESPUESTAS: 'Guardar respuestas',
  SUBIR_FOTO_PREGUNTA: 'Subir foto',
  BORRAR_FOTO_PREGUNTA: 'Quitar foto',
  CERRAR_REGISTRO: 'Cerrar el registro',
}

interface Grupo {
  grupo: string
  titulo: string
  detalle: string
  ruta: string | null
  ops: Op[]
}

async function cargarGrupos(): Promise<Grupo[]> {
  const u = usuarioActual()
  if (!u) return []
  const ops = await opsDelUsuario(u.id)
  const grupos = new Map<string, Op[]>()
  for (const o of ops) grupos.set(o.grupo, [...(grupos.get(o.grupo) ?? []), o])
  const out: Grupo[] = []
  for (const [grupo, lista] of grupos) {
    const clave = grupo.slice(2)
    if (grupo.startsWith('v:')) {
      const v = await leerVisitaPorClave(clave)
      out.push({
        grupo,
        titulo: v ? `Visita ${AREA[v.area].nombre} · ${v.obra.nombre}` : 'Visita',
        detalle: v ? `${fechaCl(v.fecha)}${v.horaInicio ? ` · ${v.horaInicio}` : ''}` : '',
        ruta: v ? `/visita/${v.area}/${v.param}` : null,
        ops: lista,
      })
    } else {
      const r = await leerRegistroPorClave(clave)
      out.push({
        grupo,
        titulo: r ? `${r.reg.formulario.nombre}` : 'Registro',
        detalle: r ? `${AREA[r.area].nombre} · ${r.reg.obra.nombre} · ${fechaCl(r.reg.fecha)}` : '',
        ruta: r ? `/registro/${r.area}/${r.param}` : null,
        ops: lista,
      })
    }
  }
  return out
}

/** Pantalla "Sincronización" (Docs/app-movil-offline.md §5.6). */
export default function Sincronizacion() {
  const router = useRouter()
  const red = useRed()
  const { sincronizando, ultimoFin } = useEstadoSync()
  const { data: grupos = [] } = useLocal(cargarGrupos, [])
  const { descargadoEn } = usePaquete()
  const [actualizando, setActualizando] = useState(false)

  const total = grupos.reduce((n, g) => n + g.ops.length, 0)
  const atencion = grupos.filter((g) => g.ops.some((o) => o.estado === 'requiere_atencion')).length
  const fotosMb = Math.round(bytesPendientes() / 1024 / 1024)

  const estado = atencion
    ? `${atencion} ${atencion === 1 ? 'requiere' : 'requieren'} atención`
    : !red
      ? `Sin conexión · ${total} ${total === 1 ? 'cambio pendiente' : 'cambios pendientes'}`
      : total
        ? `Conectado · ${total} ${total === 1 ? 'cambio por enviar' : 'cambios por enviar'}`
        : 'Conectado · todo enviado'

  const sincronizarAhora = async () => {
    if (!red) return Alert.alert('Sin conexión', 'Los cambios se enviarán solos cuando vuelva la señal.')
    await sincronizar({ forzar: true })
  }

  const actualizarDatos = async () => {
    if (!red) return Alert.alert('Sin conexión', 'Necesitas conexión para actualizar los datos.')
    setActualizando(true)
    try {
      await descargarPaquete()
    } catch (err) {
      Alert.alert('Datos', await mensajeDeError(err, 'No se pudieron actualizar los datos.'))
    } finally {
      setActualizando(false)
    }
  }

  const descartar = (g: Grupo) =>
    Alert.alert('Descartar cambios', `Se borrarán del teléfono los cambios sin enviar de "${g.titulo}". No se puede deshacer.`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Descartar', style: 'destructive', onPress: () => void descartarGrupo(g.grupo) },
    ])

  return (
    <ScrollView
      style={ui.pantalla}
      contentContainerStyle={ui.contenido}
      refreshControl={<RefreshControl refreshing={sincronizando} onRefresh={() => void sincronizarAhora()} tintColor={colors.primary} />}
    >
      <Tarjeta style={{ gap: 6 }}>
        <Text style={[ui.titulo, atencion ? { color: colors.danger } : null]}>{estado}</Text>
        <Text style={ui.sub}>
          {descargadoEn ? `Datos actualizados ${hace(descargadoEn)}` : 'Aún no se descargan los datos para trabajar sin conexión.'}
          {ultimoFin ? ` · última sincronización ${hace(ultimoFin)}` : ''}
        </Text>
        {fotosMb > 0 ? <Text style={ui.sub}>Fotos por enviar: {fotosMb} MB</Text> : null}
      </Tarjeta>

      {bytesPendientes() > LIMITE_FOTOS_BYTES ? (
        <Aviso tono="alerta" texto="Hay muchas fotos por enviar. Sincroniza con conexión antes de seguir tomando fotos." />
      ) : null}

      <Boton titulo={sincronizando ? 'Sincronizando…' : 'Sincronizar ahora'} onPress={() => void sincronizarAhora()} cargando={sincronizando} />
      <Boton titulo="Actualizar datos" variante="secundario" onPress={() => void actualizarDatos()} cargando={actualizando} />

      {grupos.length ? <TituloSeccion>Pendiente de enviar</TituloSeccion> : null}
      {grupos.map((g) => {
        const err = g.ops.find((o) => o.estado === 'requiere_atencion')
        const redErr = g.ops.find((o) => o.estado === 'error_red')
        return (
          <Tarjeta key={g.grupo} style={{ gap: 8 }}>
            <Pressable disabled={!g.ruta} onPress={() => g.ruta && router.push(g.ruta as never)}>
              <Text style={styles.titulo}>{g.titulo}</Text>
              {g.detalle ? <Text style={ui.sub}>{g.detalle}</Text> : null}
            </Pressable>
            {g.ops.map((o) => (
              <View key={o.id} style={styles.op}>
                <Text style={[ui.texto, { flex: 1 }]}>{NOMBRE_OP[o.tipo]}</Text>
                <Insignia
                  texto={
                    o.estado === 'requiere_atencion'
                      ? 'Requiere atención'
                      : o.estado === 'enviando'
                        ? 'Enviando'
                        : o.estado === 'error_red'
                          ? 'Reintentará'
                          : 'Pendiente'
                  }
                  tono={o.estado === 'requiere_atencion' ? 'error' : o.estado === 'enviando' ? 'info' : 'alerta'}
                />
              </View>
            ))}
            {err ? <Aviso tono="error" texto={err.error ?? 'El servidor rechazó el cambio.'} /> : null}
            {!err && redErr?.error ? <Text style={ui.sub}>Último intento: {redErr.error}</Text> : null}
            {err ? (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Boton titulo="Reintentar" variante="secundario" onPress={() => void reintentarGrupo(g.grupo)} style={{ flex: 1 }} />
                <Boton titulo="Descartar" variante="peligro" onPress={() => descartar(g)} style={{ flex: 1 }} />
              </View>
            ) : null}
          </Tarjeta>
        )
      })}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  titulo: { fontSize: 15, fontWeight: '700', color: colors.ink },
  op: { flexDirection: 'row', alignItems: 'center', gap: 8 },
})
