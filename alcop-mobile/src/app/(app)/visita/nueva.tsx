import { useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'

import { Aviso, Boton, Campo, Selector, ui } from '@/components/ui'
import { esFecha, esHora, horaActual, hoyIso } from '@/lib/fechas'
import { crearVisita } from '@/lib/offline/acciones'
import { usePaquete } from '@/lib/offline/paquete'
import { useObras } from '@/lib/obras'
import { AREA, esArea } from '@/lib/tipos'

// Nueva visita (Técnica o Prevención): obra + fecha + hora de inicio. Se guarda en el
// teléfono y se envía al tiro si hay red (Docs/app-movil-offline.md §5.2); al crearla
// se abre su detalle para ir agregando registros.
export default function NuevaVisita() {
  const params = useLocalSearchParams<{ area: string }>()
  const area = esArea(params.area) ? params.area : 'TECNICA'
  const router = useRouter()
  const { paquete, cargando: cargandoPaquete } = usePaquete()
  const { data: obrasResp, isLoading: cargandoObras } = useObras()
  // Obras del paquete (sirven sin red); si aún no se descarga, las de la API.
  const obras = paquete?.obras ?? obrasResp?.data ?? []
  const isLoading = cargandoPaquete || (!paquete && cargandoObras)

  const [obraId, setObraId] = useState<number | null>(null)
  const [fecha, setFecha] = useState(hoyIso())
  const [horaInicio, setHoraInicio] = useState(horaActual())
  const [error, setError] = useState<string | null>(null)

  const [creando, setCreando] = useState(false)

  const enviar = () => {
    setError(null)
    if (!obraId) return setError('Selecciona la obra.')
    if (!esFecha(fecha)) return setError('La fecha debe tener el formato AAAA-MM-DD.')
    if (horaInicio.trim() && !esHora(horaInicio.trim())) return setError('La hora debe tener el formato HH:MM.')
    const obra = obras.find((o) => o.id === obraId)
    if (!obra) return setError('Selecciona la obra.')
    setCreando(true)
    crearVisita({ area, obra: { id: obra.id, codigo: obra.codigo, nombre: obra.nombre }, fecha, horaInicio: horaInicio.trim() || null })
      .then((clave) => router.replace(`/visita/${area}/${clave}`))
      .catch(() => setError('No se pudo guardar la visita en el teléfono.'))
      .finally(() => setCreando(false))
  }

  return (
    <KeyboardAvoidingView style={ui.pantalla} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: `Nueva visita ${AREA[area].nombre}` }} />
      <ScrollView contentContainerStyle={ui.contenido} keyboardShouldPersistTaps="handled">
        <Selector
          etiqueta="Obra"
          obligatoria
          items={obras.map((o) => ({ id: o.id, nombre: o.nombre, detalle: o.codigo }))}
          valor={obraId}
          onCambio={(id) => setObraId(Number(id))}
          cargando={isLoading}
          vacio="No tienes obras asignadas."
        />
        <Campo etiqueta="Fecha (AAAA-MM-DD)" obligatoria value={fecha} onChangeText={setFecha} keyboardType="numbers-and-punctuation" />
        <Campo etiqueta="Hora de inicio (HH:MM)" value={horaInicio} onChangeText={setHoraInicio} keyboardType="numbers-and-punctuation" />
        {error ? <Aviso tono="error" texto={error} /> : null}
        <Boton titulo="Crear visita" onPress={enviar} cargando={creando} />
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
