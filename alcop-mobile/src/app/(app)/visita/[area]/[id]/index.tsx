import { useCallback, useEffect, useState } from 'react'
import { Alert, Image, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'

import { EstadoEnvio } from '@/components/sync'
import { Aviso, Boton, Campo, Cargando, FotoRemota, Insignia, Tarjeta, TituloSeccion, ui } from '@/components/ui'
import { api } from '@/lib/api'
import { fechaCl } from '@/lib/fechas'
import { puede, useMe } from '@/lib/me'
import { ErrorAccion, finalizarVisita, quitarHallazgo } from '@/lib/offline/acciones'
import { useLocal } from '@/lib/offline/eventos'
import { hayRed, useRed } from '@/lib/offline/red'
import { esClaveLocal, guardarVisitaServidor, leerVisita, type Hallazgo, type HallazgoVista } from '@/lib/offline/repo'
import { sincronizar } from '@/lib/offline/sync'
import { AREA, ESTADO_VISITA, esArea, type HallazgoPrevencion, type HallazgoTecnico, type VisitaDetalle } from '@/lib/tipos'
import { colors } from '@/lib/theme'

/**
 * Trae la copia del servidor (si hay red) y la guarda en el teléfono. La pantalla
 * siempre lee del repositorio local, que junta esa copia con lo pendiente.
 */
function useRefrescarVisita(area: 'TECNICA' | 'PREVENCION', param: string) {
  const [estado, setEstado] = useState<{ cargando: boolean; error: boolean }>({ cargando: false, error: false })
  const refrescar = useCallback(async () => {
    if (esClaveLocal(param) || !hayRed()) return
    setEstado({ cargando: true, error: false })
    try {
      const v = await api.get(`${AREA[area].visitas}/${param}`).json<VisitaDetalle<Hallazgo>>()
      await guardarVisitaServidor(area, v)
      setEstado({ cargando: false, error: false })
    } catch {
      setEstado({ cargando: false, error: true })
    }
  }, [area, param])
  useEffect(() => {
    void refrescar()
  }, [refrescar])
  return { ...estado, refrescar }
}

/** Detalle de una visita: registros con fotos, agregar/quitar y finalizar (con o sin red). */
export default function VisitaDetallePantalla() {
  const params = useLocalSearchParams<{ area: string; id: string }>()
  const area = esArea(params.area) ? params.area : 'TECNICA'
  const param = String(params.id)
  const cfg = AREA[area]
  const router = useRouter()
  const { data: me } = useMe()
  const red = useRed()

  const { data: v, cargando } = useLocal(() => leerVisita(area, param), [area, param])
  const remoto = useRefrescarVisita(area, param)

  const [resumen, setResumen] = useState('')
  const [error, setError] = useState<string | null>(null)

  if (!v && (cargando || remoto.cargando)) return <Cargando />
  if (!v)
    return (
      <View style={ui.contenido}>
        <Aviso tono="error" texto={red ? 'No se pudo cargar la visita.' : 'Esta visita no está disponible sin conexión.'} />
      </View>
    )

  const editable = v.estado === 'EN_CURSO' && puede(me, [cfg.fnVisitas], 'TOTAL')

  const quitar = async (h: HallazgoVista) => {
    try {
      await quitarHallazgo(v, { clave: h.clave, local: h.local, id: h.h.id })
    } catch (err) {
      Alert.alert('Error', err instanceof ErrorAccion ? err.message : 'No se pudo quitar el registro.')
    }
  }

  const confirmarQuitar = (h: HallazgoVista) =>
    Alert.alert('Quitar registro', '¿Quitar este registro y sus fotos?', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Quitar', style: 'destructive', onPress: () => void quitar(h) },
    ])

  const confirmarFinalizar = () => {
    setError(null)
    Alert.alert('Finalizar visita', 'Después de finalizar no se pueden agregar ni quitar registros.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Finalizar',
        onPress: () =>
          void finalizarVisita(v, resumen.trim() || null)
            .then(() =>
              Alert.alert(
                'Visita finalizada',
                hayRed() ? 'La visita quedó registrada.' : 'Quedó finalizada en el teléfono; se enviará cuando vuelva la señal.'
              )
            )
            .catch(() => setError('No se pudo finalizar la visita.')),
      },
    ])
  }

  return (
    <KeyboardAvoidingView style={ui.pantalla} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: `Visita ${cfg.nombre}` }} />
      <ScrollView
        contentContainerStyle={ui.contenido}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={remoto.cargando}
            onRefresh={() => void sincronizar({ forzar: true }).then(remoto.refrescar)}
            tintColor={colors.primary}
          />
        }
      >
        <Tarjeta style={{ gap: 4 }}>
          <View style={styles.fila}>
            <Text style={[ui.titulo, { flex: 1 }]} numberOfLines={2}>
              {v.obra.nombre}
            </Text>
            <Insignia texto={ESTADO_VISITA[v.estado].texto} tono={ESTADO_VISITA[v.estado].tono} />
          </View>
          <Text style={ui.sub}>
            {fechaCl(v.fecha)}
            {v.horaInicio ? ` · ${v.horaInicio}` : ''}
            {v.horaTermino ? ` – ${v.horaTermino}` : ''} · {v.usuario.nombre}
          </Text>
          {v.resumenFinal ? <Text style={[ui.texto, { marginTop: 6 }]}>{v.resumenFinal}</Text> : null}
        </Tarjeta>

        <EstadoEnvio pendientes={v.pendientes} atencion={v.atencion} />

        {editable ? (
          <Boton titulo="+ Agregar registro" onPress={() => router.push(`/visita/${area}/${v.param}/hallazgo`)} />
        ) : null}

        <TituloSeccion>Registros ({v.hallazgos.length})</TituloSeccion>
        {v.hallazgos.length === 0 ? <Aviso texto="Aún no hay registros en esta visita." /> : null}
        {v.hallazgos.map((x) => (
          <Tarjeta key={x.clave} style={{ gap: 6 }}>
            {'loteUnidad' in x.h ? <CabeceraTecnica h={x.h} /> : <CabeceraPrevencion h={x.h as HallazgoPrevencion} />}
            {x.local ? <Text style={styles.pendiente}>Pendiente de enviar</Text> : null}
            {x.h.comentario ? <Text style={ui.texto}>{x.h.comentario}</Text> : null}
            {x.h.fotos.length || x.fotosLocales.length ? (
              <View style={styles.fotos}>
                {x.h.fotos.map((f) => (
                  <FotoRemota key={f.id} ruta={f.url} />
                ))}
                {x.fotosLocales.map((f) => (
                  <Image key={f.clave} source={{ uri: f.uri }} style={styles.miniatura} />
                ))}
              </View>
            ) : null}
            {editable ? (
              <View style={styles.fila}>
                <Boton
                  titulo="Editar"
                  variante="secundario"
                  onPress={() => router.push(`/visita/${area}/${v.param}/hallazgo?editar=${encodeURIComponent(x.clave)}`)}
                  style={{ minHeight: 36 }}
                />
                <Boton titulo="Quitar" variante="peligro" onPress={() => confirmarQuitar(x)} style={{ minHeight: 36 }} />
              </View>
            ) : null}
          </Tarjeta>
        ))}

        {editable ? (
          <>
            <TituloSeccion>Finalizar</TituloSeccion>
            <Campo etiqueta="Resumen final (opcional)" value={resumen} onChangeText={setResumen} multiline />
            {error ? <Aviso tono="error" texto={error} /> : null}
            <Boton titulo="Finalizar visita" variante="secundario" onPress={confirmarFinalizar} />
          </>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

function CabeceraTecnica({ h }: { h: HallazgoTecnico }) {
  return (
    <View style={styles.fila}>
      <Text style={[ui.texto, { fontWeight: '700', flex: 1 }]}>{h.loteUnidad.descripcion}</Text>
      {h.tipoRegistro === 'NOTA_TECNICA' ? (
        <Insignia texto="Nota técnica" tono="info" />
      ) : (
        <Insignia texto={h.tipoHallazgo?.nombre ?? 'Hallazgo'} tono="error" />
      )}
    </View>
  )
}

function CabeceraPrevencion({ h }: { h: HallazgoPrevencion }) {
  return (
    <View style={{ gap: 4 }}>
      <View style={styles.fila}>
        <Text style={[ui.texto, { fontWeight: '700', flex: 1 }]}>{h.subcategoria.nombre}</Text>
        <Insignia texto={h.nivelRiesgo.nombre} tono="error" />
      </View>
      <Text style={ui.sub}>
        {h.categoria.nombre} · Plazo {h.plazoValor} {h.plazoUnidad === 'DIAS' ? 'días' : 'horas'}
      </Text>
      {h.solucion ? (
        <Text style={ui.sub}>
          ✓ Solucionado por {h.solucion.usuario.nombre}: {h.solucion.observacion}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  pendiente: { fontSize: 12, fontWeight: '700', color: colors.warnFg },
  miniatura: { width: 88, height: 88, borderRadius: 8, backgroundColor: colors.border },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fotos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
})
