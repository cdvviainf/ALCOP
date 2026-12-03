import { useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useQuery } from '@tanstack/react-query'

import { Aviso, Boton, Campo, Cargando, Etiqueta, FotosLocales, Opciones, Selector, ui } from '@/components/ui'
import { api } from '@/lib/api'
import type { ArchivoFoto } from '@/lib/fotos'
import { agregarHallazgo, editarHallazgo, ErrorAccion } from '@/lib/offline/acciones'
import { useLocal } from '@/lib/offline/eventos'
import { usePaquete } from '@/lib/offline/paquete'
import { leerVisita, type HallazgoLocalDatos, type HallazgoVista, type VisitaVista } from '@/lib/offline/repo'
import type { HallazgoPrevencion, HallazgoTecnico } from '@/lib/tipos'
import { esArea, type AreaCodigo, type Paquete } from '@/lib/tipos'

// Tope de fotos por alta (igual que MAX_FOTOS_ALTA del backend).
const MAX_FOTOS = 10

/**
 * Alta (o edición, con `?editar=<clave>`) de un registro dentro de una visita. La
 * edición cambia los datos, no las fotos (QA-OFF-APP-001 / R-3b). Se guarda en el teléfono (el alta, con sus
 * fotos) y se envía en un solo multipart cuando hay red (Docs/app-movil-offline.md §5.2).
 * Los catálogos salen del paquete offline.
 */
export default function AgregarHallazgo() {
  const params = useLocalSearchParams<{ area: string; id: string; editar?: string }>()
  const area: AreaCodigo = esArea(params.area) ? params.area : 'TECNICA'
  const { data: visita, cargando } = useLocal(() => leerVisita(area, String(params.id)), [area, params.id])
  const { paquete, cargando: cargandoPaquete } = usePaquete()
  const inicial = params.editar ? visita?.hallazgos.find((h) => h.clave === params.editar) : undefined
  const titulo = params.editar ? (area === 'TECNICA' ? 'Editar registro' : 'Editar hallazgo') : area === 'TECNICA' ? 'Agregar registro' : 'Agregar hallazgo'
  return (
    <>
      <Stack.Screen options={{ title: titulo }} />
      {cargando || cargandoPaquete ? (
        <Cargando />
      ) : !visita ? (
        <View style={ui.contenido}>
          <Aviso tono="error" texto="La visita no está disponible." />
        </View>
      ) : !paquete ? (
        <View style={ui.contenido}>
          <Aviso tono="alerta" texto="Aún no se descargan los datos para trabajar. Conéctate y vuelve a intentarlo." />
        </View>
      ) : params.editar && !inicial ? (
        <View style={ui.contenido}>
          <Aviso tono="error" texto="El registro ya no está en la visita." />
        </View>
      ) : area === 'TECNICA' ? (
        <FormTecnico visita={visita} paquete={paquete} inicial={inicial} />
      ) : (
        <FormPrevencion visita={visita} paquete={paquete} inicial={inicial} />
      )}
    </>
  )
}

/** Guarda el registro en el teléfono (y la cola lo envía). */
function useEnviar(visita: VisitaVista, inicial?: HallazgoVista) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const enviar = ({ datos, fotos }: { datos: HallazgoLocalDatos; fotos: ArchivoFoto[] }) => {
    setEnviando(true)
    const accion = inicial
      ? editarHallazgo(visita, { clave: inicial.clave, local: inicial.local, id: inicial.h.id }, datos)
      : agregarHallazgo(
          visita,
          datos,
          fotos.map((f) => f.uri)
        )
    accion
      .then(() => router.back())
      .catch((err) => setError(err instanceof ErrorAccion ? err.message : 'No se pudo guardar el registro en el teléfono.'))
      .finally(() => setEnviando(false))
  }
  return { enviar, enviando, error, setError }
}

function Contenedor({ children }: { children: React.ReactNode }) {
  return (
    <KeyboardAvoidingView style={ui.pantalla} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={ui.contenido} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

// ─── Técnica ──────────────────────────────────────────────────────────────────
function FormTecnico({ visita, paquete, inicial }: { visita: VisitaVista; paquete: Paquete; inicial?: HallazgoVista }) {
  const { enviar, enviando, error, setError } = useEnviar(visita, inicial)
  const ini = inicial?.h as HallazgoTecnico | undefined
  const obraPaquete = paquete.obras.find((o) => o.id === visita.obra.id)
  // Si la obra no vino en el paquete (p. ej. visita ajena), se piden sus unidades a la API.
  const { data: unidadesResp, isLoading: cargandoUnidades } = useQuery({
    queryKey: ['obra-unidades', visita.obra.id],
    queryFn: () => api.get(`nucleo/obras/${visita.obra.id}/unidades`).json<{ data: { id: number; descripcion: string }[] }>(),
    enabled: !obraPaquete,
  })
  const unidades = obraPaquete?.unidades ?? unidadesResp?.data ?? []
  const tipos = paquete.catalogos.tiposHallazgo

  const [unidadId, setUnidadId] = useState<number | null>(ini?.loteUnidad.id ?? null)
  const [tipoRegistro, setTipoRegistro] = useState<'HALLAZGO' | 'NOTA_TECNICA'>(ini?.tipoRegistro ?? 'HALLAZGO')
  const [tipoHallazgoId, setTipoHallazgoId] = useState<number | null>(ini?.tipoHallazgo?.id ?? null)
  const [comentario, setComentario] = useState(ini?.comentario ?? '')
  const [fotos, setFotos] = useState<ArchivoFoto[]>([])

  const guardar = () => {
    setError(null)
    if (!unidadId) return setError('Selecciona la unidad de lote.')
    if (tipoRegistro === 'HALLAZGO' && !tipoHallazgoId) return setError('Selecciona el tipo de hallazgo.')
    if (!comentario.trim()) return setError('El comentario es obligatorio.')
    const fotosActuales = inicial ? inicial.h.fotos.length + inicial.fotosLocales.length : fotos.length
    if (tipoRegistro === 'HALLAZGO' && fotosActuales === 0) return setError('Un hallazgo requiere al menos una foto.')
    const unidad = unidades.find((u) => u.id === unidadId) ?? (ini?.loteUnidad.id === unidadId ? ini.loteUnidad : undefined)
    if (!unidad) return setError('Selecciona la unidad de lote.')
    const tipo = tipoRegistro === 'HALLAZGO' ? tipos.find((t) => t.id === tipoHallazgoId) : undefined
    enviar({
      datos: {
        h: {
          id: 0,
          loteUnidad: { id: unidad.id, descripcion: unidad.descripcion },
          tipoRegistro,
          tipoHallazgo: tipo ? { id: tipo.id, nombre: tipo.nombre } : null,
          comentario: comentario.trim(),
          fotos: [],
        },
        campos: {
          loteUnidadId: String(unidadId),
          tipoRegistro,
          ...(tipoRegistro === 'HALLAZGO' ? { tipoHallazgoId: String(tipoHallazgoId) } : {}),
          comentario: comentario.trim(),
        },
      },
      fotos,
    })
  }

  return (
    <Contenedor>
      <Selector
        etiqueta="Unidad de lote"
        obligatoria
        items={unidades.map((u) => ({ id: u.id, nombre: u.descripcion }))}
        valor={unidadId}
        onCambio={(id) => setUnidadId(Number(id))}
        cargando={!obraPaquete && cargandoUnidades}
        vacio="La obra no tiene unidades de lote configuradas."
      />
      <View style={{ gap: 6 }}>
        <Etiqueta obligatoria>Tipo de registro</Etiqueta>
        <Opciones
          opciones={[
            { valor: 'HALLAZGO', nombre: 'Hallazgo' },
            { valor: 'NOTA_TECNICA', nombre: 'Nota técnica' },
          ]}
          valor={tipoRegistro}
          onCambio={setTipoRegistro}
        />
      </View>
      {tipoRegistro === 'HALLAZGO' ? (
        <Selector
          etiqueta="Tipo de hallazgo"
          obligatoria
          items={tipos.map((t) => ({ id: t.id, nombre: t.nombre }))}
          valor={tipoHallazgoId}
          onCambio={(id) => setTipoHallazgoId(Number(id))}
        />
      ) : null}
      <Campo etiqueta="Comentario" obligatoria value={comentario} onChangeText={setComentario} multiline />
      {inicial ? (
        <Aviso texto="Las fotos no se cambian al editar." />
      ) : (
        <View style={{ gap: 6 }}>
          <Etiqueta obligatoria={tipoRegistro === 'HALLAZGO'}>Fotos</Etiqueta>
          <FotosLocales fotos={fotos} onCambio={setFotos} max={MAX_FOTOS} />
        </View>
      )}
      {error ? <Aviso tono="error" texto={error} /> : null}
      <Boton titulo={inicial ? 'Guardar cambios' : 'Guardar registro'} onPress={guardar} cargando={enviando} />
    </Contenedor>
  )
}

// ─── Prevención ───────────────────────────────────────────────────────────────
function FormPrevencion({ visita, paquete, inicial }: { visita: VisitaVista; paquete: Paquete; inicial?: HallazgoVista }) {
  const { enviar, enviando, error, setError } = useEnviar(visita, inicial)
  const ini = inicial?.h as HallazgoPrevencion | undefined
  const categorias = paquete.catalogos.categoriasPrevencion
  const niveles = paquete.catalogos.nivelesRiesgo
  const [categoriaId, setCategoriaId] = useState<number | null>(ini?.categoria.id ?? null)
  const categoria = categorias.find((c) => c.id === categoriaId)
  const subcategorias = categoria?.subcategorias ?? []
  const [subcategoriaId, setSubcategoriaId] = useState<number | null>(ini?.subcategoria.id ?? null)
  const [nivelId, setNivelId] = useState<number | null>(ini?.nivelRiesgo.id ?? null)
  const [plazoValor, setPlazoValor] = useState(ini ? String(ini.plazoValor) : '')
  const [plazoUnidad, setPlazoUnidad] = useState<'DIAS' | 'HORAS'>(ini?.plazoUnidad ?? 'DIAS')
  const [comentario, setComentario] = useState(ini?.comentario ?? '')
  const [fotos, setFotos] = useState<ArchivoFoto[]>([])

  const guardar = () => {
    setError(null)
    const plazo = Number(plazoValor)
    if (!categoriaId) return setError('Selecciona la categoría.')
    if (!subcategoriaId) return setError('Selecciona la subcategoría.')
    if (!nivelId) return setError('Selecciona el nivel de riesgo.')
    if (!Number.isInteger(plazo) || plazo <= 0) return setError('El plazo debe ser un número entero mayor a 0.')
    if (!comentario.trim()) return setError('El comentario es obligatorio.')
    if (!inicial && fotos.length === 0) return setError('Agrega al menos una foto.')
    const sub = subcategorias.find((x) => x.id === subcategoriaId) ?? (ini?.subcategoria.id === subcategoriaId ? ini.subcategoria : undefined)
    const nivel = niveles.find((n) => n.id === nivelId) ?? (ini?.nivelRiesgo.id === nivelId ? ini.nivelRiesgo : undefined)
    if (!sub || !nivel || !categoria) return setError('Revisa la clasificación: alguna opción ya no está disponible.')
    enviar({
      datos: {
        h: {
          id: 0,
          categoria: { id: categoria.id, nombre: categoria.nombre },
          subcategoria: { id: sub.id, nombre: sub.nombre },
          nivelRiesgo: { id: nivel.id, nombre: nivel.nombre },
          plazoValor: plazo,
          plazoUnidad,
          comentario: comentario.trim(),
          fotos: [],
        },
        campos: {
        categoriaId: String(categoriaId),
        subcategoriaId: String(subcategoriaId),
        nivelRiesgoId: String(nivelId),
        plazoValor: String(plazo),
        plazoUnidad,
        comentario: comentario.trim(),
        },
      },
      fotos,
    })
  }

  return (
    <Contenedor>
      <Selector
        etiqueta="Categoría"
        obligatoria
        items={categorias.map((c) => ({ id: c.id, nombre: c.nombre }))}
        valor={categoriaId}
        onCambio={(id) => {
          setCategoriaId(Number(id))
          setSubcategoriaId(null) // al cambiar la categoría se limpia la subcategoría
        }}
      />
      <Selector
        etiqueta="Subcategoría"
        obligatoria
        items={subcategorias.map((x) => ({ id: x.id, nombre: x.nombre }))}
        valor={subcategoriaId}
        onCambio={(id) => setSubcategoriaId(Number(id))}
        deshabilitado={!categoriaId}
        placeholder={categoriaId ? 'Selecciona…' : 'Primero elige la categoría'}
        vacio={categoriaId ? 'La categoría no tiene subcategorías.' : 'Primero elige la categoría'}
      />
      <Selector
        etiqueta="Nivel de riesgo"
        obligatoria
        items={niveles.map((n) => ({ id: n.id, nombre: n.nombre }))}
        valor={nivelId}
        onCambio={(id) => setNivelId(Number(id))}
      />
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          <Campo etiqueta="Plazo" obligatoria value={plazoValor} onChangeText={setPlazoValor} keyboardType="number-pad" />
        </View>
        <Opciones
          opciones={[
            { valor: 'DIAS', nombre: 'Días' },
            { valor: 'HORAS', nombre: 'Horas' },
          ]}
          valor={plazoUnidad}
          onCambio={setPlazoUnidad}
        />
      </View>
      <Campo etiqueta="Comentario" obligatoria value={comentario} onChangeText={setComentario} multiline />
      {inicial ? (
        <Aviso texto="Las fotos no se cambian al editar." />
      ) : (
        <View style={{ gap: 6 }}>
          <Etiqueta obligatoria>Fotos</Etiqueta>
          <FotosLocales fotos={fotos} onCambio={setFotos} max={MAX_FOTOS} />
        </View>
      )}
      {error ? <Aviso tono="error" texto={error} /> : null}
      <Boton titulo={inicial ? 'Guardar cambios' : 'Guardar hallazgo'} onPress={guardar} cargando={enviando} />
    </Contenedor>
  )
}
