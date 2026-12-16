import type { ProveedorIA, UsoIA } from '@prisma/client'
import {
  crearAdaptadorIA,
  type AdaptadorIA,
  type ConfigAdaptadorIA,
} from '../../../shared/ai/analisis-ia.adapter.js'
import { cifrarSecreto, descifrarSecreto } from '../../../shared/ai/cifrado.js'
import { BusinessError, ConflictError, NotFoundError } from '../../../shared/errors.js'
import { iaRepository } from './ia.repository.js'
import type { ActualizarProveedorInput, CrearProveedorInput } from './ia.schema.js'
import type { ProveedorIADTO, ResultadoPruebaDTO, UsoIADTO } from './ia.types.js'

// Maestro de proveedores de IA y asignación por uso (Docs/ia-proveedores.md).

export const DESCRIPCION_USOS: Record<UsoIA, string> = {
  ASISTENTE_VISITAS: 'Asistente IA para la elaboración de visitas',
}

type FilaConUsos = ProveedorIA & { asignaciones: Array<{ uso: UsoIA }> }

function toDTO(r: FilaConUsos): ProveedorIADTO {
  return {
    id: r.id,
    nombre: r.nombre,
    proveedor: r.proveedor,
    modelo: r.modelo,
    tieneApiKey: !!r.apiKeyCifrada,
    apiKeyFinal: r.apiKeyFinal,
    baseUrl: r.baseUrl,
    temperatura: r.temperatura === null ? null : Number(r.temperatura),
    maxTokens: r.maxTokens,
    activo: r.activo,
    notas: r.notas,
    ultimaPrueba:
      r.ultimaPruebaEn && r.ultimaPruebaOk !== null
        ? { en: r.ultimaPruebaEn.toISOString(), ok: r.ultimaPruebaOk, mensaje: r.ultimaPruebaMsg }
        : null,
    usos: r.asignaciones.map((a) => a.uso),
    creadoEn: r.creadoEn.toISOString(),
    actualizadoEn: r.actualizadoEn?.toISOString() ?? null,
  }
}

const finalKey = (k: string) => k.slice(-4)

async function asegurarNombreLibre(nombre: string, excluirId?: number) {
  if (await iaRepository.existeNombre(nombre, excluirId)) {
    throw new ConflictError(`Ya existe una configuración de IA llamada "${nombre}".`)
  }
}

async function obtenerFila(id: number) {
  const fila = await iaRepository.buscarPorId(id)
  if (!fila) throw new NotFoundError('Configuración de IA', String(id))
  return fila
}

/** Config para el adaptador, con la key descifrada SOLO en memoria. */
function configAdaptador(fila: ProveedorIA): ConfigAdaptadorIA {
  if (fila.proveedor !== 'MOCK' && !fila.apiKeyCifrada) {
    throw new BusinessError('IA_SIN_API_KEY', `La configuración "${fila.nombre}" no tiene API key.`, 409)
  }
  return {
    proveedor: fila.proveedor,
    modelo: fila.modelo,
    apiKey: fila.apiKeyCifrada ? descifrarSecreto(fila.apiKeyCifrada) : null,
    baseUrl: fila.baseUrl,
    temperatura: fila.temperatura === null ? null : Number(fila.temperatura),
    maxTokens: fila.maxTokens,
  }
}

export const iaService = {
  async listar(): Promise<ProveedorIADTO[]> {
    return (await iaRepository.listar()).map(toDTO)
  },

  async obtener(id: number): Promise<ProveedorIADTO> {
    return toDTO(await obtenerFila(id))
  },

  async crear(data: CrearProveedorInput, usuarioId: string): Promise<ProveedorIADTO> {
    await asegurarNombreLibre(data.nombre)
    const conKey = data.proveedor !== 'MOCK' && data.apiKey
    const fila = await iaRepository.crear({
      nombre: data.nombre,
      proveedor: data.proveedor,
      modelo: data.modelo,
      apiKeyCifrada: conKey ? cifrarSecreto(data.apiKey!) : null,
      apiKeyFinal: conKey ? finalKey(data.apiKey!) : null,
      baseUrl: data.baseUrl ?? null,
      temperatura: data.temperatura ?? null,
      maxTokens: data.maxTokens ?? null,
      activo: data.activo ?? true,
      notas: data.notas || null,
      creadoPor: usuarioId,
    })
    return toDTO(fila)
  },

  async actualizar(id: number, data: ActualizarProveedorInput, usuarioId: string): Promise<ProveedorIADTO> {
    const actual = await obtenerFila(id)
    if (data.nombre !== undefined) await asegurarNombreLibre(data.nombre, id)

    const proveedor = data.proveedor ?? actual.proveedor
    const keyNueva = data.apiKey ? data.apiKey : undefined
    const cambiaProveedor = proveedor !== actual.proveedor
    // §7: al cambiar entre proveedores reales la key anterior no sirve → se exige una nueva.
    if (cambiaProveedor && proveedor !== 'MOCK' && !keyNueva) {
      throw new BusinessError('IA_API_KEY_REQUERIDA', 'Al cambiar de proveedor debe ingresar la API key del nuevo proveedor.')
    }
    // R-4: no se puede desactivar lo que está asignado a un uso.
    if (data.activo === false && actual.asignaciones.length) {
      throw new ConflictError('Esta configuración está asignada a un uso: asigne otra antes de desactivarla.')
    }

    let keyCampos: { apiKeyCifrada?: string | null; apiKeyFinal?: string | null } = {}
    if (proveedor === 'MOCK') keyCampos = { apiKeyCifrada: null, apiKeyFinal: null }
    else if (keyNueva) keyCampos = { apiKeyCifrada: cifrarSecreto(keyNueva), apiKeyFinal: finalKey(keyNueva) }

    const cambiaConexion = cambiaProveedor || !!keyNueva || data.modelo !== undefined || data.baseUrl !== undefined
    const fila = await iaRepository.actualizar(id, {
      ...(data.nombre !== undefined ? { nombre: data.nombre } : {}),
      proveedor,
      ...(data.modelo !== undefined ? { modelo: data.modelo } : {}),
      ...keyCampos,
      ...(data.baseUrl !== undefined ? { baseUrl: data.baseUrl } : {}),
      ...(data.temperatura !== undefined ? { temperatura: data.temperatura } : {}),
      ...(data.maxTokens !== undefined ? { maxTokens: data.maxTokens } : {}),
      ...(data.activo !== undefined ? { activo: data.activo } : {}),
      ...(data.notas !== undefined ? { notas: data.notas || null } : {}),
      // La última prueba deja de ser representativa si cambió la conexión.
      ...(cambiaConexion ? { ultimaPruebaEn: null, ultimaPruebaOk: null, ultimaPruebaMsg: null } : {}),
      actualizadoPor: usuarioId,
    })
    return toDTO(fila)
  },

  async eliminar(id: number, usuarioId: string): Promise<void> {
    const actual = await obtenerFila(id)
    if (actual.asignaciones.length) {
      throw new ConflictError('Esta configuración está asignada a un uso: asigne otra antes de eliminarla.')
    }
    await iaRepository.eliminar(id, usuarioId)
  },

  async probar(id: number): Promise<ResultadoPruebaDTO> {
    const fila = await obtenerFila(id)
    const inicio = Date.now()
    let ok = false
    let mensaje: string
    let respuesta: string | null = null
    try {
      const r = await crearAdaptadorIA(configAdaptador(fila)).generar({
        sistema: 'Eres una prueba de conexión. Responde únicamente: OK',
        mensajes: [{ rol: 'usuario', texto: 'Prueba de conexión del sistema ALCOP.' }],
        maxTokens: 256,
      })
      ok = true
      respuesta = r.texto.slice(0, 200) || null
      mensaje = 'Conexión correcta'
    } catch (err) {
      mensaje = err instanceof BusinessError ? err.message : 'Error inesperado al contactar al proveedor'
    }
    const latenciaMs = Date.now() - inicio
    await iaRepository.registrarPrueba(id, ok, mensaje)
    return { ok, mensaje, latenciaMs, respuesta, en: new Date().toISOString() }
  },

  async listarUsos(): Promise<UsoIADTO[]> {
    const asignaciones = new Map((await iaRepository.listarAsignaciones()).map((a) => [a.uso, a]))
    return (Object.keys(DESCRIPCION_USOS) as UsoIA[]).map((uso) => {
      const a = asignaciones.get(uso)
      return {
        uso,
        descripcion: DESCRIPCION_USOS[uso],
        proveedor: a ? a.proveedorIA : null,
        actualizadoEn: a?.actualizadoEn.toISOString() ?? null,
      }
    })
  },

  async asignarUso(uso: UsoIA, proveedorIAId: number, usuarioId: string): Promise<UsoIADTO[]> {
    const fila = await obtenerFila(proveedorIAId)
    if (!fila.activo) throw new ConflictError('Solo se puede asignar una configuración activa.') // R-3
    await iaRepository.asignar(uso, proveedorIAId, usuarioId)
    return this.listarUsos()
  },

  async quitarUso(uso: UsoIA): Promise<UsoIADTO[]> {
    await iaRepository.quitarAsignacion(uso)
    return this.listarUsos()
  },

  async disponible(uso: UsoIA): Promise<boolean> {
    const a = await iaRepository.buscarAsignacion(uso)
    return !!a && a.proveedorIA.activo && !a.proveedorIA.eliminadoEn
  },

  /**
   * Punto de entrada para los módulos consumidores (p. ej. el asistente de visitas):
   * entrega el adaptador del proveedor asignado al uso. R-5: sin asignación → no disponible.
   */
  async adaptadorParaUso(uso: UsoIA): Promise<{ adaptador: AdaptadorIA; proveedor: string; modelo: string }> {
    const a = await iaRepository.buscarAsignacion(uso)
    if (!a || !a.proveedorIA.activo || a.proveedorIA.eliminadoEn) {
      throw new BusinessError('IA_NO_DISPONIBLE', 'El asistente de IA no está configurado. Contacte al administrador.', 409)
    }
    return {
      adaptador: crearAdaptadorIA(configAdaptador(a.proveedorIA)),
      proveedor: a.proveedorIA.proveedor,
      modelo: a.proveedorIA.modelo,
    }
  },
}
