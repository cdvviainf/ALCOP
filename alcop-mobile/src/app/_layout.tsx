import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { QueryClient, focusManager } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import Storage from 'expo-sqlite/kv-store'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { authClient } from '@/lib/auth-client'
import { iniciarRed } from '@/lib/offline/red'
import { ultimoUsuario } from '@/lib/offline/sesion'
import { registrarQueryClient } from '@/lib/offline/sync'
import { colors } from '@/lib/theme'

SplashScreen.preventAutoHideAsync()

// Al volver la app al frente se refrescan las consultas activas (permisos, obras,
// agenda) — Docs/app-movil.md §6.
AppState.addEventListener('change', (estado) => focusManager.setFocused(estado === 'active'))
iniciarRed()

// Las listas, el dashboard y los permisos se guardan en el teléfono para verse sin red
// con los últimos datos (Docs/app-movil-offline.md §4.1). Las fotos no (pesan mucho).
const DIA = 24 * 3600_000
const persister = createAsyncStoragePersister({ storage: Storage, key: 'alcop.cache', throttleTime: 2_000 })

export default function RootLayout() {
  const [queryClient] = useState(() => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30_000, gcTime: 7 * DIA } } })
    registrarQueryClient(qc)
    return qc
  })
  return (
    <SafeAreaProvider>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister,
          maxAge: 7 * DIA,
          dehydrateOptions: { shouldDehydrateQuery: (q) => q.state.status === 'success' && q.queryKey[0] !== 'foto' },
        }}
      >
        <StatusBar style="dark" />
        <RootNavigator />
      </PersistQueryClientProvider>
    </SafeAreaProvider>
  )
}

/**
 * Al abrir la app, Better Auth restaura la sesión guardada de forma asíncrona y
 * puede reportar "sin sesión" un instante antes. Si hay una cookie guardada se
 * espera la confirmación (máx. 5 s) para no mostrar Ingreso de pasada.
 */
function useSesionInicial() {
  const { data: sesionServidor, isPending, error } = authClient.useSession()
  const [cookieGuardada, setCookieGuardada] = useState<boolean | null>(null)
  const [esperaVencida, setEsperaVencida] = useState(false)

  useEffect(() => {
    authClient
      .getCookie()
      .then((c) => setCookieGuardada(!!c))
      .catch(() => setCookieGuardada(false))
    const t = setTimeout(() => setEsperaVencida(true), 5000)
    return () => clearTimeout(t)
  }, [])

  // Sin red no se cierra la sesión (§5.5): con cookie guardada y un error que no es 401,
  // se sigue con el último usuario conocido.
  const errorDeRed = !!error && error.status !== 401
  const ultimo = ultimoUsuario()
  const session = sesionServidor ?? (cookieGuardada && errorDeRed && ultimo ? { user: ultimo } : null)
  const listo = !isPending && cookieGuardada !== null && (!!session || !cookieGuardada || esperaVencida)
  return { session, listo }
}

function RootNavigator() {
  const { session, listo } = useSesionInicial()
  useEffect(() => {
    if (listo) SplashScreen.hide()
  }, [listo])
  if (!listo) return null

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.content } }}>
      <Stack.Protected guard={!!session}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={!session}>
        <Stack.Screen name="ingreso" />
      </Stack.Protected>
    </Stack>
  )
}
