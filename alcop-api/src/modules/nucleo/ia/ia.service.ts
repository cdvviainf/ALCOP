import type { ProveedorIA, UsoIA } from '@prisma/client'
import {
  crearAdaptadorIA,
  type AdaptadorIA,
  type ConfigAdaptadorIA,
  type RespuestaIA,
  type SolicitudIA,
} from '../../../shared/ai/analisis-ia.adapter.js'
import { cifrarSecreto, descifrarSecreto } from '../../../shared/ai/cifrado.js'
import { BusinessError, ConflictError, NotFoundError } from '../../../shared/errors.js'
import { iaRepository } from './ia.repository.js'
import type { ActualizarProveedorInput, CrearProveedorInput } from './ia.schema.js'
import type { ConsumoMesDTO, ProveedorIADTO, ResultadoPruebaDTO, UsoIADTO } from './ia.types.js'

// Maestro de proveedores de IA, asignación por uso y control de presupuesto
// (Docs/ia-proveedores.md, §11).

export const DESCRIPCION_USOS: Record<UsoIA, string> = {
  ASISTENTE_VISITAS: 'Asistente IA para la elaboración de visitas',
}

type FilaConUsos = ProveedorIA & { asignaciones: Array<{ uso: UsoIA }> }
type Gasto = { costoUsd: number; llamadas: number; tokensEntrada: number; tokensSalida: number }
const SIN_GASTO: Gasto = { costoUsd: 0, llamadas: 0, tokensEntrada: 0, tokensSalida: 0 }

const num = (d: { toString(): string } | null) => (d === null ? null : Number(d))

/** Costo de una llamada (§11 P-2). Sin precios → 0 (no se puede calcular). */
export function costoLlamada(fila: Pick<ProveedorIA, 'precioEntradaUsd' | 'precioSalidaUsd'>, tokensEntrada = 0, tokensSalida = 0) {
  const pe = num(fila.precioEntradaUsd) ?? 0
  const ps = num(fila.precioSalidaUsd) ?? 0
  return (tokensEntrada * pe + tokensSalida * ps) / 1_000_000
}

function consumoMesDTO(fila: ProveedorIA, g: Gasto): ConsumoMesDTO {
  const tope = num(fila.presupuestoMensualUsd)
  const porcentaje = tope ? Math.round((g.costoUsd / tope) * 1000) / 10 : null
  const estado: ConsumoMesDTO['estado'] =
    porcentaje === null ? 'SIN_PRESUPUESTO' : porcentaje >= 100 ? 'AGOTADO' : porcentaje >= fila.alertaPorcentaje ? 'ALERTA' : 'OK'
  return { ...g, costoUsd: Math.round(g.costoUsd * 1e6) / 1e6, porcentaje, estado }
}

function toDTO(r: FilaConUsos, gasto: Gasto = SIN_GASTO): ProveedorIADTO {
  return {
    id: r.id,
    nombre: r.nombre,
    proveedor: r.proveedor,
    modelo: r.modelo,
    tieneApiKey: !!r.apiKeyCifrada,
    apiKeyFinal: r.apiKeyFinal,
    baseUrl: r.baseUrl,
    temperatura: num(r.temperatura),
    maxTokens: r.maxTokens,
    activo: r.activo,
    notas: r.notas,
    ultimaPrueba:
      r.ultimaPruebaEn && r.ultimaPruebaOk !== null
        ? { en: r.ultimaPruebaEn.toISOString(), ok: r.ultimaPruebaOk, mensaje: r.ultimaPruebaMsg }
        : null,
    precioEntradaUsd: num(r.precioEntradaUsd),
    precioSalidaUsd: num(r.precioSalidaUsd),
    presupuestoMensualUsd: num(r.presupuestoMensualUsd),
    alertaPorcentaje: r.alertaPorcentaje,
    consumoMes: consumoMesDTO(r, gasto),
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

/** §11 P-4: con presupuesto, los dos precios son obligatorios (salvo MOCK, que cuesta 0). */
function validarPrecios(proveedor: string, presupuesto: unknown, pe: unknown, ps: unknown) {
  if (proveedor !== 'MOCK' && presupuesto != null && (pe == null || ps == null)) {
    throw new BusinessError(
      'IA_PRECIOS_REQUERIDOS',
      'Para definir un presupuesto mensual ingrese los precios de entrada y salida del modelo.'
    )
  }
}

async function obtenerFila(id: number) {
  const fila = await iaRepository.buscarPorId(id)
  if (!fila) throw new NotFoundError('Configuración de IA', String(id))
  return fila
}

async function gastoDe(id: number): Promise<Gasto> {
  return (await iaRepository.consumoMes([id])).get(id) ?? SIN_GASTO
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
    temperatura: num(fila.temperatura),
    maxTokens: fila.maxTokens,
  }
}

/** ¿Se agotó el presupuesto del mes? (§11 P-5) */
function presupuestoAgotado(fila: ProveedorIA, gasto: Gasto) {
  const tope = num(fila.presupuestoMensualUsd)
  return tope !== null && gasto.costoUsd >= tope
}

/**
 * Envuelve el adaptador: antes de cada llamada verifica el presupuesto (P-5) y
 * después registra tokens y costo reales (P-2, P-3), exitosa o no.
 */
function adaptadorMedido(fila: ProveedorIA, uso: UsoIA | null, usuarioId: string | null, controlar: boolean): AdaptadorIA {
  const base = crearAdaptadorIA(configAdaptador(fila))
  return {
    async generar(solicitud: SolicitudIA): Promise<RespuestaIA> {
      if (controlar && presupuestoAgotado(fila, await gastoDe(fila.id))) {
        throw new BusinessError(
          'IA_PRESUPUESTO_AGOTADO',
          'Se alcanzó el presupuesto mensual del asistente de IA. Contacte al administrador.',
          409
        )
      }
      try {
        const r = await base.generar(solicitud)
        const tokensEntrada = r.tokensEntrada ?? 0
        const tokensSalida = r.tokensSalida ?? 0
        await iaRepository.registrarConsumo({
          proveedorIAId: fila.id,
          uso,
          usuarioId,
          tokensEntrada,
          tokensSalida,
          costoUsd: costoLlamada(fila, tokensEntrada, tokensSalida),
          ok: true,
        })
        return r
      } catch (err) {
        await iaRepository.registrarConsumo({
          proveedorIAId: fila.id,
          uso,
          usuarioId,
          costoUsd: 0,
          ok: false,
          error: (err instanceof Error ? err.message : 'Error desconocido').slice(0, 500),
        })
        throw err
      }
    },
  }
}

export const iaService = {
  async listar(): Promise<ProveedorIADTO[]> {
    const filas = await iaRepository.listar()
    const gastos = await iaRepository.consumoMes(filas.map((f) => f.id))
    return filas.map((f) => toDTO(f, gastos.get(f.id)))
  },

  async obtener(id: number): Promise<ProveedorIADTO> {
    return toDTO(await obtenerFila(id), await gastoDe(id))
  },

  async crear(data: CrearProveedorInput, usuarioId: string): Promise<ProveedorIADTO> {
    await asegurarNombreLibre(data.nombre)
    validarPrecios(data.proveedor, data.presupuestoMensualUsd, data.precioEntradaUsd, data.precioSalidaUsd)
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
      precioEntradaUsd: data.precioEntradaUsd ?? null,
      precioSalidaUsd: data.precioSalidaUsd ?? null,
      presupuestoMensualUsd: data.presupuestoMensualUsd ?? null,
      ...(data.alertaPorcentaje !== undefined ? { alertaPorcentaje: data.alertaPorcentaje } : {}),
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
    const pick = <K extends 'presupuestoMensualUsd' | 'precioEntradaUsd' | 'precioSalidaUsd'>(k: K) =>
      data[k] !== undefined ? data[k] : num(actual[k])
    validarPrecios(proveedor, pick('presupuestoMensualUsd'), pick('precioEntradaUsd'), pick('precioSalidaUsd'))

    let keyCampos: { apiKeyCifrada?: string | null; apiKeyFinal?: string | null } = {}
    if (proveedor === 'MOCK') keyCampos = { apiKeyCifrada: null, apiKeyFinal: null }
    else if (keyNueva) keyCampos = { apiKeyCifrada: cifrarSecreto(keyNueva), apiKeyFinal: finalKey(keyNueva) }

    const cambiaConexion = cambiaProveedor || !!keyNueva || data.modelo !== undefined || data.baseUrl !== undefined
    const opcionales = [
      'nombre',
      'modelo',
      'baseUrl',
      'temperatura',
      'maxTokens',
      'activo',
      'precioEntradaUsd',
      'precioSalidaUsd',
      'presupuestoMensualUsd',
      'alertaPorcentaje',
    ] as const
    const fila = await iaRepository.actualizar(id, {
      ...Object.fromEntries(opcionales.filter((k) => data[k] !== undefined).map((k) => [k, data[k]])),
      proveedor,
      ...keyCampos,
      ...(data.notas !== undefined ? { notas: data.notas || null } : {}),
      // La última prueba deja de ser representativa si cambió la conexión.
      ...(cambiaConexion ? { ultimaPruebaEn: null, ultimaPruebaOk: null, ultimaPruebaMsg: null } : {}),
      actualizadoPor: usuarioId,
    })
    return toDTO(fila, await gastoDe(id))
  },

  async eliminar(id: number, usuarioId: string): Promise<void> {
    const actual = await obtenerFila(id)
    if (actual.asignaciones.length) {
      throw new ConflictError('Esta configuración está asignada a un uso: asigne otra antes de eliminarla.')
    }
    await iaRepository.eliminar(id, usuarioId)
  },

  /** Prueba de conexión: se registra en el consumo pero no se bloquea por presupuesto (P-5). */
  async probar(id: number, usuarioId: string): Promise<ResultadoPruebaDTO> {
    const fila = await obtenerFila(id)
    const inicio = Date.now()
    let ok = false
    let mensaje: string
    let respuesta: string | null = null
    try {
      const r = await adaptadorMedido(fila, null, usuarioId, false).generar({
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

  /** Para la UI del asistente: sin datos del proveedor, solo si se puede usar y por qué no. */
  async disponible(uso: UsoIA): Promise<{ disponible: boolean; motivo: 'SIN_CONFIGURAR' | 'PRESUPUESTO_AGOTADO' | null }> {
    const a = await iaRepository.buscarAsignacion(uso)
    if (!a || !a.proveedorIA.activo || a.proveedorIA.eliminadoEn) return { disponible: false, motivo: 'SIN_CONFIGURAR' }
    if (presupuestoAgotado(a.proveedorIA, await gastoDe(a.proveedorIA.id))) {
      return { disponible: false, motivo: 'PRESUPUESTO_AGOTADO' }
    }
    return { disponible: true, motivo: null }
  },

  /**
   * Punto de entrada para los módulos consumidores (p. ej. el asistente de visitas):
   * adaptador del proveedor asignado al uso, con control de presupuesto y registro de
   * consumo por usuario (§11). R-5: sin asignación → no disponible.
   */
  async adaptadorParaUso(
    uso: UsoIA,
    usuarioId: string
  ): Promise<{ adaptador: AdaptadorIA; proveedor: string; modelo: string }> {
    const a = await iaRepository.buscarAsignacion(uso)
    if (!a || !a.proveedorIA.activo || a.proveedorIA.eliminadoEn) {
      throw new BusinessError('IA_NO_DISPONIBLE', 'El asistente de IA no está configurado. Contacte al administrador.', 409)
    }
    return {
      adaptador: adaptadorMedido(a.proveedorIA, uso, usuarioId, true),
      proveedor: a.proveedorIA.proveedor,
      modelo: a.proveedorIA.modelo,
    }
  },
}
