import { useSyncExternalStore } from 'react'
import * as Network from 'expo-network'
import { onlineManager } from '@tanstack/react-query'

/**
 * Estado de la red (expo-network). Alimenta a TanStack Query (las consultas se pausan
 * sin red y conservan lo guardado) y al motor de sincronización.
 */
let conectado = true
const oyentes = new Set<() => void>()

function aplicar(s: { isConnected?: boolean | null; isInternetReachable?: boolean | null }) {
  const nuevo = !!s.isConnected && s.isInternetReachable !== false
  if (nuevo === conectado) return
  conectado = nuevo
  onlineManager.setOnline(nuevo)
  for (const o of oyentes) o()
}

let iniciado = false
export function iniciarRed() {
  if (iniciado) return
  iniciado = true
  Network.getNetworkStateAsync()
    .then(aplicar)
    .catch(() => undefined)
  Network.addNetworkStateListener(aplicar)
  onlineManager.setEventListener((setOnline) => {
    const o = () => setOnline(conectado)
    oyentes.add(o)
    return () => oyentes.delete(o)
  })
}

export function hayRed(): boolean {
  return conectado
}

/** Se ejecuta cuando cambia la red; devuelve la función para desuscribirse. */
export function alCambiarRed(fn: (conectado: boolean) => void): () => void {
  const o = () => fn(conectado)
  oyentes.add(o)
  return () => oyentes.delete(o)
}

export function useRed(): boolean {
  return useSyncExternalStore(
    (o) => {
      oyentes.add(o)
      return () => oyentes.delete(o)
    },
    () => conectado
  )
}
