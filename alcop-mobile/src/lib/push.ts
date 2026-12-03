import { useEffect } from 'react'
import { Platform } from 'react-native'
import { isRunningInExpoGo } from 'expo'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import * as SecureStore from 'expo-secure-store'
import { useRouter, type Href } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'

import { api } from './api'
import { colors } from './theme'

/**
 * Notificaciones push (Docs/app-movil.md §7): el dispositivo registra su
 * ExpoPushToken en la API al iniciar sesión y lo da de baja al salir. La API
 * envía por Expo Push Service (FCM / APNs). Tocar un aviso abre la pantalla de su
 * `data.url` (visita, registro o Inicio).
 */

const CLAVE_TOKEN = 'alcop.pushToken'

// Con la app abierta, el aviso igual se muestra como banner.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

/** Expo Go (Android, SDK ≥ 53) no recibe push remotas: hace falta un build propio (EAS). */
const esExpoGo = isRunningInExpoGo()

async function obtenerToken(): Promise<string | null> {
  if (!Device.isDevice || esExpoGo) return null

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Avisos de obra',
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: colors.primary,
    })
  }

  let { status } = await Notifications.getPermissionsAsync()
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status
  if (status !== 'granted') return null

  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId })
  return data
}

async function registrarToken(token: string) {
  await api.post('usuarios/me/dispositivos', {
    json: { token, plataforma: Platform.OS === 'ios' ? 'IOS' : 'ANDROID' },
  })
  await SecureStore.setItemAsync(CLAVE_TOKEN, token)
}

/** Registra el dispositivo. Sin permiso o sin soporte (Expo Go, emulador) no hace nada. */
export async function registrarPush(): Promise<void> {
  try {
    const token = await obtenerToken()
    if (token) await registrarToken(token)
  } catch {
    // Sin push no se bloquea el uso de la app; se reintenta en el próximo inicio.
  }
}

/** Da de baja el dispositivo. Debe llamarse ANTES de cerrar la sesión (usa la cookie). */
export async function quitarPush(): Promise<void> {
  try {
    const token = await SecureStore.getItemAsync(CLAVE_TOKEN)
    if (!token) return
    await api.delete('usuarios/me/dispositivos', { json: { token } })
    await SecureStore.deleteItemAsync(CLAVE_TOKEN)
  } catch {
    // Si falla, la API reasigna el token al próximo usuario que inicie sesión en el teléfono.
  }
}

/**
 * Hook de la zona autenticada: registra el dispositivo, refresca los datos al
 * llegar un aviso y navega al tocarlo (también si abrió la app estando cerrada).
 */
export function usePush() {
  const router = useRouter()
  const queryClient = useQueryClient()

  useEffect(() => {
    // En Expo Go (Android) el módulo de push remoto no existe y sus listeners fallan.
    if (esExpoGo) return
    void registrarPush()

    const abrir = (r: Notifications.NotificationResponse | null) => {
      const url = r?.notification.request.content.data?.url
      if (typeof url === 'string' && url.startsWith('/')) router.push(url as Href)
    }
    // App abierta desde un aviso estando cerrada.
    abrir(Notifications.getLastNotificationResponse())
    Notifications.clearLastNotificationResponse()

    const subs = [
      Notifications.addNotificationResponseReceivedListener((r) => {
        abrir(r)
        Notifications.clearLastNotificationResponse()
      }),
      Notifications.addNotificationReceivedListener(() => void queryClient.invalidateQueries()),
      // El sistema puede rotar el token: se vuelve a registrar.
      Notifications.addPushTokenListener(() => void registrarPush()),
    ]
    return () => subs.forEach((s) => s.remove())
  }, [router, queryClient])
}
