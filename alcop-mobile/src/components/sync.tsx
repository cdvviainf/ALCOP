import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'

import { authClient } from '@/lib/auth-client'
import { resumenCola } from '@/lib/offline/cola'
import { useLocal } from '@/lib/offline/eventos'
import { useSesionVencida } from '@/lib/offline/motor'
import { PAQUETE_VIEJO_MS, usePaquete } from '@/lib/offline/paquete'
import { useRed } from '@/lib/offline/red'
import { usuarioActual } from '@/lib/offline/sesion'
import { useEstadoSync } from '@/lib/offline/sync'
import { colors, radius } from '@/lib/theme'

import { Aviso } from './ui'

/** Cambios por enviar del usuario de la sesión. */
export function useResumenCola() {
  const u = usuarioActual()?.id
  const { data } = useLocal(() => (u ? resumenCola(u) : Promise.resolve({ total: 0, atencion: 0 })), [u])
  return data ?? { total: 0, atencion: 0 }
}

/**
 * Indicador del encabezado (Docs/app-movil-offline.md §5.6): nube con el número de
 * cambios por enviar. Rojo si algo requiere atención; abre "Sincronización".
 */
export function IndicadorSync() {
  const router = useRouter()
  const red = useRed()
  const { total, atencion } = useResumenCola()
  const { sincronizando } = useEstadoSync()
  const color = atencion ? colors.danger : !red ? colors.muted : total ? colors.warnFg : colors.okFg
  const texto = sincronizando ? '↻' : total ? String(total) : red ? '✓' : ''
  return (
    <Pressable
      onPress={() => router.push('/sincronizacion')}
      hitSlop={8}
      style={({ pressed }) => [styles.indicador, { borderColor: color }, pressed && { opacity: 0.6 }]}
      accessibilityLabel={`Sincronización: ${total} cambios por enviar`}
    >
      <Text style={[styles.nube, { color }]}>{red ? '☁' : '⊘'}</Text>
      {texto ? <Text style={[styles.contador, { color }]}>{texto}</Text> : null}
    </Pressable>
  )
}

/** Avisos globales: sin conexión, sesión vencida con cambios y datos desactualizados. */
export function AvisosOffline() {
  const red = useRed()
  const vencida = useSesionVencida()
  const { total } = useResumenCola()
  const { descargadoEn } = usePaquete()
  const viejo = !!descargadoEn && Date.now() - new Date(descargadoEn).getTime() > PAQUETE_VIEJO_MS
  return (
    <View style={{ gap: 8 }}>
      {vencida && total ? (
        <Pressable onPress={() => void authClient.signOut()} style={[styles.banner, styles.bannerError]}>
          <Text style={[styles.bannerTexto, { color: colors.danger }]}>
            Ingresa de nuevo para enviar {total} {total === 1 ? 'cambio' : 'cambios'}. Toca aquí.
          </Text>
        </Pressable>
      ) : null}
      {!red ? (
        <View style={[styles.banner, styles.bannerNeutro]}>
          <Text style={styles.bannerTexto}>
            Sin conexión. Puedes seguir trabajando{total ? `; ${total} ${total === 1 ? 'cambio queda' : 'cambios quedan'} por enviar` : ''}.
          </Text>
        </View>
      ) : null}
      {viejo ? (
        <View style={[styles.banner, styles.bannerAlerta]}>
          <Text style={[styles.bannerTexto, { color: colors.warnFg }]}>Datos desactualizados; conéctate para actualizar.</Text>
        </View>
      ) : null}
    </View>
  )
}

/** "hace 5 min", "hace 2 h", "hace 3 días". */
export function hace(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  if (min < 1) return 'recién'
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `hace ${h} h`
  const d = Math.round(h / 24)
  return `hace ${d} ${d === 1 ? 'día' : 'días'}`
}

const styles = StyleSheet.create({
  indicador: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    height: 32,
    borderRadius: 999,
    borderWidth: 1,
    backgroundColor: colors.card,
  },
  nube: { fontSize: 16, fontWeight: '700' },
  contador: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  banner: { borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10 },
  bannerNeutro: { backgroundColor: '#ecebe8' },
  bannerError: { backgroundColor: colors.dangerBg },
  bannerAlerta: { backgroundColor: colors.warnBg },
  bannerTexto: { fontSize: 13, fontWeight: '600', color: colors.ink },
})

/** Marca de envío de una visita o registro, con acceso a "Sincronización". */
export function EstadoEnvio({ pendientes, atencion }: { pendientes: number; atencion: string | null }) {
  const router = useRouter()
  if (!pendientes) return null
  return (
    <Pressable onPress={() => router.push('/sincronizacion')}>
      <Aviso
        tono={atencion ? 'error' : 'alerta'}
        texto={atencion ? `No se pudo enviar: ${atencion} Toca para revisar.` : 'Pendiente de enviar. Se enviará solo cuando haya señal.'}
      />
    </Pressable>
  )
}
