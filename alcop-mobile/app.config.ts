/// <reference types="node" />
import { existsSync } from 'node:fs'
import type { ConfigContext, ExpoConfig } from 'expo/config'

// Variantes por ambiente (eas.json → env.APP_VARIANT). La de QA usa otro nombre e
// identificador para poder convivir en el mismo teléfono con la de producción.
// La URL de la API viene de EXPO_PUBLIC_API_URL (también por perfil de eas.json).
const esQA = process.env.APP_VARIANT === 'qa'

// Push en Android (FCM): google-services.json del proyecto Firebase de ALCOP, con
// las apps cl.alcop.terreno y cl.alcop.terreno.qa. En EAS va como variable de tipo
// archivo GOOGLE_SERVICES_JSON; en local, ./google-services.json (no se versiona).
const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON ?? (existsSync('./google-services.json') ? './google-services.json' : undefined)

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: esQA ? 'ALCOP Terreno QA' : 'ALCOP Terreno',
  slug: config.slug ?? 'alcop-terreno',
  ios: {
    ...config.ios,
    bundleIdentifier: esQA ? 'cl.alcop.terreno.qa' : 'cl.alcop.terreno',
  },
  android: {
    ...config.android,
    package: esQA ? 'cl.alcop.terreno.qa' : 'cl.alcop.terreno',
    ...(googleServicesFile ? { googleServicesFile } : {}),
  },
})
