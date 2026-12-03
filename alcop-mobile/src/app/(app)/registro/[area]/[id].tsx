import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Image, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router'

import { EstadoEnvio } from '@/components/sync'
import {
  Aviso,
  BotonesFoto,
  Boton,
  Campo,
  Cargando,
  Etiqueta,
  FotoRemota,
  Opciones,
  Selector,
  Tarjeta,
  TituloSeccion,
  ui,
} from '@/components/ui'
import { api } from '@/lib/api'
import { esFecha, fechaCl, hoyIso } from '@/lib/fechas'
import { elegirFotos } from '@/lib/fotos'
import { puede, useMe } from '@/lib/me'
import { agregarFotoPregunta, cerrarRegistro, ErrorAccion, guardarRespuestas, quitarFotoPregunta } from '@/lib/offline/acciones'
import { useLocal } from '@/lib/offline/eventos'
import { hayRed, useRed } from '@/lib/offline/red'
import { esClaveLocal, guardarRegistroServidor, leerRegistro, type RegistroVista } from '@/lib/offline/repo'
import { sincronizar } from '@/lib/offline/sync'
import { semilla, tieneValor, UNIDAD_OTRO, VACIO, type Valor } from '@/lib/respuestas'
import { AREA, esArea, type FotoVisita, type Pregunta, type RegistroDetalle } from '@/lib/tipos'
import { colors } from '@/lib/theme'

const CHECK = [
  { valor: 'CUMPLE', nombre: 'Cumple' },
  { valor: 'NO_CUMPLE', nombre: 'No cumple' },
  { valor: 'N_A', nombre: 'N.A.' },
] as const

/** Quita las marcas de revisión del import (**negrita**, *Rev*) para mostrar el texto. */
function textoPregunta(s: string): string {
  return s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\s*\*Rev\*/g, '')
}

/** Trae la copia del servidor (si hay red) y la guarda en el teléfono. */
function useRefrescarRegistro(area: 'TECNICA' | 'PREVENCION', param: string) {
  const [estado, setEstado] = useState<{ cargando: boolean; error: boolean }>({ cargando: false, error: false })
  const refrescar = useCallback(async () => {
    if (esClaveLocal(param) || !hayRed()) return
    setEstado({ cargando: true, error: false })
    try {
      const r = await api.get(`${AREA[area].registros}/${param}`).json<RegistroDetalle>()
      await guardarRegistroServidor(area, r)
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

/**
 * Llenado de un formulario (Registro Técnica o Prevención): respuestas, fotos y cierre.
 * Todo se guarda en el teléfono y se envía solo lo cambiado (Docs/app-movil-offline.md §5.3).
 */
export default function RegistroPantalla() {
  const params = useLocalSearchParams<{ area: string; id: string }>()
  const area = esArea(params.area) ? params.area : 'TECNICA'
  const param = String(params.id)
  const cfg = AREA[area]
  const { data: me } = useMe()
  const red = useRed()

  const { data: r, cargando } = useLocal(() => leerRegistro(area, param), [area, param])
  const remoto = useRefrescarRegistro(area, param)

  // Valores en pantalla: copia del servidor + lo editado en el teléfono. Se resiembran
  // con cada copia nueva solo mientras el usuario no haya tocado nada (no pisa lo tipeado).
  const [valores, setValores] = useState<Map<number, Valor>>(new Map())
  const sembrado = useRef<string | null>(null)
  const editado = useRef(false)
  useEffect(() => {
    if (r && (sembrado.current !== r.clave || !editado.current)) {
      const m = semilla(r.reg)
      for (const [pid, v] of r.valores) m.set(pid, v)
      setValores(m)
      sembrado.current = r.clave
    }
  }, [r])

  // Preguntas cambiadas aún no guardadas en el teléfono (se guardan con una pequeña espera).
  const sucias = useRef<Set<number>>(new Set())
  const valoresRef = useRef(valores)
  valoresRef.current = valores
  const rRef = useRef<RegistroVista | null | undefined>(r)
  rRef.current = r
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null)

  const persistir = useCallback(async () => {
    if (espera.current) clearTimeout(espera.current)
    espera.current = null
    const reg = rRef.current
    if (!reg || !sucias.current.size) return
    const cambios = new Map<number, Valor>()
    for (const pid of sucias.current) cambios.set(pid, valoresRef.current.get(pid) ?? VACIO)
    sucias.current.clear()
    await guardarRespuestas(reg, cambios)
  }, [])

  // Al salir de la pantalla se guarda lo que falte.
  useFocusEffect(
    useCallback(() => {
      return () => {
        void persistir()
      }
    }, [persistir])
  )

  const [fechaRevision, setFechaRevision] = useState(hoyIso())
  const [error, setError] = useState<string | null>(null)

  if (!r && (cargando || remoto.cargando)) return <Cargando />
  if (!r)
    return (
      <View style={ui.contenido}>
        <Aviso tono="error" texto={red ? 'No se pudo cargar el registro.' : 'Este registro no está disponible sin conexión.'} />
      </View>
    )

  const reg = r.reg
  const editable = !reg.cerrado && puede(me, [cfg.fnRegistros], 'TOTAL')

  const setValor = (pid: number, patch: Partial<Valor>) => {
    editado.current = true
    setValores((prev) => {
      const next = new Map(prev)
      next.set(pid, { ...(next.get(pid) ?? VACIO), ...patch })
      valoresRef.current = next
      return next
    })
    sucias.current.add(pid)
    if (espera.current) clearTimeout(espera.current)
    espera.current = setTimeout(() => void persistir(), 800)
  }

  const fotosRemotas = (pid: number) => reg.respuestas.find((x) => x.preguntaId === pid)?.fotos ?? []
  const fotosLocales = (pid: number) => r.fotosLocales.get(pid) ?? []
  const respuestaDe = (pid: number) => reg.respuestas.find((x) => x.preguntaId === pid)

  const onGuardar = async () => {
    setError(null)
    await persistir()
    Alert.alert(
      'Guardado',
      hayRed() ? 'Las respuestas quedaron guardadas como borrador.' : 'Las respuestas quedaron guardadas en el teléfono; se enviarán cuando vuelva la señal.'
    )
  }

  const onCerrar = async () => {
    setError(null)
    if (!esFecha(fechaRevision)) return setError('La fecha de revisión debe tener el formato AAAA-MM-DD.')
    if (fechaRevision > hoyIso()) return setError('La fecha de revisión no puede ser futura.')
    // Mismas validaciones que la API, con las preguntas del paquete (§7).
    const faltan = reg.preguntas.filter((p) => p.obligatoria && !tieneValor(p, valores.get(p.id)))
    const sinFoto = reg.preguntas.filter((p) => p.permiteFoto && p.fotoObligatoria && fotosRemotas(p.id).length + fotosLocales(p.id).length === 0)
    const num = (p: Pregunta) => reg.preguntas.indexOf(p) + 1
    if (faltan.length) return setError(`Faltan respuestas obligatorias: ${faltan.map(num).join(', ')}.`)
    if (sinFoto.length) return setError(`Faltan fotos obligatorias en: ${sinFoto.map(num).join(', ')}.`)
    await persistir()
    Alert.alert('Cerrar registro', 'Después de cerrar no se pueden modificar las respuestas.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Cerrar registro',
        onPress: () =>
          void cerrarRegistro(r, fechaRevision)
            .then(() =>
              Alert.alert(
                'Registro cerrado',
                hayRed() ? 'El formulario quedó completado.' : 'Quedó cerrado en el teléfono; se enviará cuando vuelva la señal.'
              )
            )
            .catch(() => setError('No se pudo cerrar el registro.')),
      },
    ])
  }

  return (
    <KeyboardAvoidingView style={ui.pantalla} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: `Registro ${cfg.nombre}` }} />
      <ScrollView
        contentContainerStyle={ui.contenido}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={remoto.cargando}
            onRefresh={() => void persistir().then(() => sincronizar({ forzar: true })).then(remoto.refrescar)}
            tintColor={colors.primary}
          />
        }
      >
        <Tarjeta style={{ gap: 4 }}>
          <Text style={ui.titulo}>{reg.formulario.nombre}</Text>
          <Text style={ui.sub}>
            {reg.obra.nombre} · {reg.formulario.codigo} · {fechaCl(reg.fecha)}
          </Text>
        </Tarjeta>

        <EstadoEnvio pendientes={r.pendientes} atencion={r.atencion} />

        {reg.cerrado && reg.estado === 'OBJETADO' ? (
          <Aviso
            tono="alerta"
            texto={`Registro objetado: tiene respuestas No cumple. Se corrigen desde la web${reg.fechaRevision ? ` · revisión ${fechaCl(reg.fechaRevision)}` : ''}.`}
          />
        ) : reg.cerrado ? (
          <Aviso tono="ok" texto={`Registro completado${reg.fechaRevision ? ` · revisión ${fechaCl(reg.fechaRevision)}` : ''}. Solo lectura.`} />
        ) : !editable ? (
          <Aviso texto="Solo lectura: no tienes permiso para editar registros." />
        ) : null}

        {reg.preguntas.length === 0 ? <Aviso tono="alerta" texto="Este formulario no tiene preguntas configuradas." /> : null}

        {reg.preguntas.map((p, i) => (
          <PreguntaCard
            key={p.id}
            n={i + 1}
            p={p}
            v={valores.get(p.id) ?? VACIO}
            unidades={reg.unidades}
            unidadElegida={respuestaDe(p.id)?.valorLoteUnidad ?? null}
            fotos={fotosRemotas(p.id)}
            locales={fotosLocales(p.id)}
            editable={editable}
            registro={r}
            onCambio={(patch) => setValor(p.id, patch)}
          />
        ))}

        {editable && reg.preguntas.length ? (
          <>
            <Boton titulo="Guardar borrador" variante="secundario" onPress={() => void onGuardar()} />
            <TituloSeccion>Cerrar registro</TituloSeccion>
            <Campo
              etiqueta="Fecha de revisión (AAAA-MM-DD)"
              obligatoria
              value={fechaRevision}
              onChangeText={setFechaRevision}
              keyboardType="numbers-and-punctuation"
            />
            {error ? <Aviso tono="error" texto={error} /> : null}
            <Boton titulo="Cerrar registro" onPress={() => void onCerrar()} />
          </>
        ) : error ? (
          <Aviso tono="error" texto={error} />
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

function PreguntaCard({
  n,
  p,
  v,
  unidades,
  unidadElegida,
  fotos,
  locales,
  editable,
  registro,
  onCambio,
}: {
  n: number
  p: Pregunta
  v: Valor
  unidades: { id: number; descripcion: string }[]
  unidadElegida: { id: number; descripcion: string } | null
  fotos: FotoVisita[]
  locales: { clave: string; uri: string }[]
  editable: boolean
  registro: RegistroVista
  onCambio: (patch: Partial<Valor>) => void
}) {
  const [subiendo, setSubiendo] = useState(false)
  const agregar = async (origen: 'camara' | 'galeria') => {
    setSubiendo(true)
    try {
      const elegidas = await elegirFotos(origen)
      for (const f of elegidas) await agregarFotoPregunta(registro, p.id, f.uri)
    } catch {
      Alert.alert('Foto', 'No se pudo guardar la foto en el teléfono.')
    } finally {
      setSubiendo(false)
    }
  }
  const quitar = (foto: { local: true; clave: string } | { local: false; id: number }) =>
    Alert.alert('Quitar foto', '¿Quitar esta foto?', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Quitar',
        style: 'destructive',
        onPress: () =>
          void quitarFotoPregunta(registro, foto).catch((err) =>
            Alert.alert('Foto', err instanceof ErrorAccion ? err.message : 'No se pudo quitar la foto.')
          ),
      },
    ])

  // Unidades de la obra + la ya elegida si dejó de estar vigente.
  const opcionesUnidad =
    unidadElegida && !unidades.some((u) => u.id === unidadElegida.id) ? [unidadElegida, ...unidades] : unidades

  return (
    <Tarjeta style={{ gap: 10 }}>
      <Etiqueta obligatoria={p.obligatoria}>
        <Text style={styles.pregunta}>
          {n}. {textoPregunta(p.texto)}
        </Text>
      </Etiqueta>

      {p.tipoRespuesta === 'CHECKBOX' ? (
        <Opciones
          opciones={CHECK.map((c) => ({ valor: c.valor as string, nombre: c.nombre }))}
          valor={v.checkbox || null}
          onCambio={(val) => onCambio({ checkbox: v.checkbox === val ? '' : val })}
          deshabilitado={!editable}
        />
      ) : p.tipoRespuesta === 'SELECCION_MULTIPLE' ? (
        <View style={styles.multi}>
          {p.opciones.map((op) => {
            const sel = v.seleccion.includes(op)
            return (
              <Opciones
                key={op}
                opciones={[{ valor: op, nombre: `${sel ? '☑' : '☐'}  ${op}` }]}
                valor={sel ? op : null}
                onCambio={() => onCambio({ seleccion: sel ? v.seleccion.filter((x) => x !== op) : [...v.seleccion, op] })}
                deshabilitado={!editable}
              />
            )
          })}
        </View>
      ) : p.tipoRespuesta === 'NUMERO' ? (
        <Campo value={v.numero} onChangeText={(t) => onCambio({ numero: t })} keyboardType="decimal-pad" editable={editable} />
      ) : p.tipoRespuesta === 'LOTE_UNIDAD' ? (
        <View style={{ gap: 4 }}>
          <Selector
            etiqueta={undefined}
            items={[...opcionesUnidad.map((u) => ({ id: u.id, nombre: u.descripcion })), { id: UNIDAD_OTRO, nombre: 'Otro' }]}
            valor={v.unidadId}
            onCambio={(uid) => onCambio({ unidadId: Number(uid) })}
            deshabilitado={!editable}
            placeholder="Selecciona la unidad…"
            vacio="La obra no tiene unidades de lote configuradas."
          />
          {v.unidadId === UNIDAD_OTRO ? (
            <Campo
              value={v.texto}
              onChangeText={(t) => onCambio({ texto: t })}
              placeholder="Especifica la ubicación"
              maxLength={100}
              editable={editable}
            />
          ) : null}
        </View>
      ) : (
        <Campo
          value={v.texto}
          onChangeText={(t) => onCambio({ texto: t })}
          multiline={p.tipoRespuesta === 'TEXTO_LARGO'}
          editable={editable}
        />
      )}

      {p.permiteFoto ? (
        <View style={{ gap: 8 }}>
          <Etiqueta obligatoria={p.fotoObligatoria}>Fotos</Etiqueta>
          {fotos.length || locales.length ? (
            <View style={styles.fotos}>
              {fotos.map((f) => (
                <FotoRemota key={f.id} ruta={f.url} onQuitar={editable ? () => quitar({ local: false, id: f.id }) : undefined} />
              ))}
              {locales.map((f) => (
                <View key={f.clave}>
                  <Image source={{ uri: f.uri }} style={styles.miniatura} />
                  {editable ? (
                    <Pressable onPress={() => quitar({ local: true, clave: f.clave })} style={styles.quitarFoto} hitSlop={8}>
                      <Text style={styles.quitarFotoTexto}>✕</Text>
                    </Pressable>
                  ) : null}
                </View>
              ))}
            </View>
          ) : !editable ? (
            <Text style={ui.sub}>Sin fotos.</Text>
          ) : null}
          {editable ? <BotonesFoto onElegir={(o) => void agregar(o)} cargando={subiendo} /> : null}
        </View>
      ) : null}
    </Tarjeta>
  )
}

const styles = StyleSheet.create({
  pregunta: { fontSize: 15, fontWeight: '600', color: colors.ink },
  multi: { gap: 6 },
  fotos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  miniatura: { width: 88, height: 88, borderRadius: 8, backgroundColor: colors.border },
  quitarFoto: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quitarFotoTexto: { color: '#fff', fontSize: 12, fontWeight: '700' },
})
