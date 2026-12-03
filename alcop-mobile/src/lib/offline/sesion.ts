import Storage from 'expo-sqlite/kv-store'

/**
 * Usuario de la sesión actual. La cola y el trabajo local se filtran por él (R-7).
 * Se recuerda el último usuario para poder abrir la app sin red (§5.5: sin red no se
 * cierra la sesión; solo un 401 real la invalida).
 */
export interface UsuarioSesion {
  id: string
  nombre: string
}

const CLAVE = 'alcop.usuarioSesion'
let actual: UsuarioSesion | null = null

export function usuarioActual(): UsuarioSesion | null {
  return actual
}

export function fijarUsuario(u: UsuarioSesion | null) {
  actual = u
  try {
    if (u) Storage.setItemSync(CLAVE, JSON.stringify(u))
    else Storage.removeItemSync(CLAVE)
  } catch {
    // sin almacenamiento: solo memoria
  }
}

export function ultimoUsuario(): UsuarioSesion | null {
  try {
    const s = Storage.getItemSync(CLAVE)
    return s ? (JSON.parse(s) as UsuarioSesion) : null
  } catch {
    return null
  }
}

/** Sesión pausada por un 401 durante la sincronización (§5.4). */
let sesionVencida = false
const oyentes = new Set<() => void>()
export function marcarSesionVencida(v: boolean) {
  sesionVencida = v
  for (const o of oyentes) o()
}
export function haySesionVencida() {
  return sesionVencida
}
export function alCambiarSesionVencida(o: () => void) {
  oyentes.add(o)
  return () => oyentes.delete(o)
}
