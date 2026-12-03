import { useEffect, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'

import { emitirCambio } from './eventos'
import { descargarPaquete, olvidarPaquete, paqueteGuardado, PAQUETE_VIGENTE_MS } from './paquete'
import { alCambiarRed } from './red'
import { alCambiarSesionVencida, fijarUsuario, haySesionVencida, usuarioActual, type UsuarioSesion } from './sesion'
import { prepararCola, sincronizar } from './sync'

/** Pide el paquete si no hay o si tiene más de 15 min (§5.1). */
async function refrescarPaqueteSiCorresponde() {
  const g = await paqueteGuardado()
  if (g && Date.now() - new Date(g.descargadoEn).getTime() < PAQUETE_VIGENTE_MS) return
  await descargarPaquete().catch(() => undefined)
}

/**
 * Arranca el modo sin conexión para el usuario de la sesión: recupera la cola,
 * sincroniza y baja el paquete; vuelve a hacerlo al recuperar la red y al volver la
 * app al primer plano.
 */
export function useMotorOffline(usuario: UsuarioSesion | null) {
  useEffect(() => {
    if (!usuario) return
    if (usuarioActual()?.id !== usuario.id) olvidarPaquete()
    fijarUsuario(usuario)
    emitirCambio()
    void (async () => {
      await prepararCola()
      await sincronizar()
      await refrescarPaqueteSiCorresponde()
    })()
    const offRed = alCambiarRed((conectado) => {
      if (!conectado) return
      void sincronizar({ forzar: true }).then(refrescarPaqueteSiCorresponde)
    })
    const sub = AppState.addEventListener('change', (e) => {
      if (e !== 'active') return
      void sincronizar().then(refrescarPaqueteSiCorresponde)
    })
    return () => {
      offRed()
      sub.remove()
    }
  }, [usuario?.id]) // eslint-disable-line react-hooks/exhaustive-deps
}

export function useSesionVencida(): boolean {
  return useSyncExternalStore(alCambiarSesionVencida, haySesionVencida)
}
