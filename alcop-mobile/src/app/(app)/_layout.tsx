import { useMemo } from 'react'
import { Stack } from 'expo-router'

import { IndicadorSync } from '@/components/sync'
import { authClient } from '@/lib/auth-client'
import { useMotorOffline } from '@/lib/offline/motor'
import { ultimoUsuario } from '@/lib/offline/sesion'
import { usePush } from '@/lib/push'
import { colors } from '@/lib/theme'

export default function AppLayout() {
  usePush()
  // Usuario de la sesión (o el último conocido si se abrió sin red): dueño de la cola.
  const { data } = authClient.useSession()
  const id = data?.user?.id
  const nombre = data?.user?.name
  const usuario = useMemo(() => (id ? { id, nombre: nombre ?? '' } : ultimoUsuario()), [id, nombre])
  useMotorOffline(usuario)

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.ink,
        headerTitleStyle: { fontWeight: '700' },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
        contentStyle: { backgroundColor: colors.content },
        headerRight: () => <IndicadorSync />,
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="visita/nueva" options={{ title: 'Nueva visita' }} />
      <Stack.Screen name="visita/[area]/[id]/index" options={{ title: 'Visita' }} />
      <Stack.Screen name="visita/[area]/[id]/hallazgo" options={{ title: 'Agregar registro' }} />
      <Stack.Screen name="registro/nuevo" options={{ title: 'Aplicar formulario' }} />
      <Stack.Screen name="registro/[area]/[id]" options={{ title: 'Registro' }} />
      <Stack.Screen name="sincronizacion" options={{ title: 'Sincronización', headerRight: () => null }} />
    </Stack>
  )
}
