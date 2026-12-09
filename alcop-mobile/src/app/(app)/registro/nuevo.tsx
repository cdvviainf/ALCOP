import { useEffect, useState } from 'react'
import { Alert, ScrollView, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'

import { Aviso, Boton, Cargando, Selector, ui } from '@/components/ui'
import { aplicarFormularioTecnico, ErrorAccion } from '@/lib/offline/acciones'
import { descargarPaquete, usePaquete } from '@/lib/offline/paquete'
import { hayRed } from '@/lib/offline/red'

/**
 * Aplicar un formulario técnico a una obra (si ya hay uno en progreso, se retoma). Se
 * arma con el paquete offline, así funciona sin red (Docs/app-movil-offline.md §5.3).
 */
export default function AplicarFormulario() {
  const params = useLocalSearchParams<{ obraId?: string }>()
  const router = useRouter()
  const { paquete, cargando } = usePaquete()
  // Con red, se pide el paquete al entrar para listar la versión vigente de cada formulario.
  useEffect(() => {
    if (hayRed()) void descargarPaquete().catch(() => undefined)
  }, [])

  const [obraId, setObraId] = useState<number | null>(params.obraId ? Number(params.obraId) : null)
  const [formularioId, setFormularioId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  if (cargando) return <Cargando />
  if (!paquete)
    return (
      <View style={ui.contenido}>
        <Aviso tono="alerta" texto="Aún no se descargan los datos para trabajar. Conéctate y vuelve a intentarlo." />
      </View>
    )

  const enviar = async () => {
    setError(null)
    if (!obraId) return setError('Selecciona la obra.')
    if (!formularioId) return setError('Selecciona el formulario.')
    setEnviando(true)
    try {
      const { param, retomado } = await aplicarFormularioTecnico(paquete, obraId, formularioId)
      if (retomado) Alert.alert('Formulario en progreso', 'Este formulario ya estaba en progreso en la obra; se retoma ese registro.')
      router.replace(`/registro/TECNICA/${param}`)
    } catch (err) {
      setError(err instanceof ErrorAccion ? err.message : 'No se pudo aplicar el formulario.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <ScrollView style={ui.pantalla} contentContainerStyle={ui.contenido}>
      <Selector
        etiqueta="Obra"
        obligatoria
        items={paquete.obras.map((o) => ({ id: o.id, nombre: o.nombre, detalle: o.codigo }))}
        valor={obraId}
        onCambio={(id) => setObraId(Number(id))}
        vacio="No tienes obras asignadas."
      />
      <Selector
        etiqueta="Formulario"
        obligatoria
        items={paquete.formulariosTecnicos.map((f) => ({ id: f.id, nombre: f.nombre, detalle: f.codigo }))}
        valor={formularioId}
        onCambio={(id) => setFormularioId(Number(id))}
        vacio="No hay formularios técnicos disponibles."
      />
      {error ? <Aviso tono="error" texto={error} /> : null}
      <Boton titulo="Comenzar" onPress={() => void enviar()} cargando={enviando} />
    </ScrollView>
  )
}
