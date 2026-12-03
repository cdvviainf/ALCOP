import { useEffect, useState, useSyncExternalStore } from 'react'

/**
 * Aviso de cambios en la base local: las pantallas que leen del repositorio local se
 * vuelven a leer cuando algo cambia (guardado, cola, sincronización, paquete).
 */
let version = 0
const oyentes = new Set<() => void>()

export function emitirCambio() {
  version++
  for (const o of oyentes) o()
}

function suscribir(o: () => void) {
  oyentes.add(o)
  return () => oyentes.delete(o)
}

export function useVersionLocal(): number {
  return useSyncExternalStore(suscribir, () => version)
}

/** Lee algo de la base local y lo vuelve a leer en cada cambio. */
export function useLocal<T>(leer: () => Promise<T>, deps: unknown[]): { data: T | undefined; cargando: boolean } {
  const v = useVersionLocal()
  const [estado, setEstado] = useState<{ data: T | undefined; cargando: boolean }>({ data: undefined, cargando: true })
  useEffect(() => {
    let vivo = true
    leer()
      .then((data) => vivo && setEstado({ data, cargando: false }))
      .catch(() => vivo && setEstado((e) => ({ ...e, cargando: false })))
    return () => {
      vivo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, ...deps])
  return estado
}
