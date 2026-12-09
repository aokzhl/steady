import type { PropsWithChildren } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ScrollView, StyleSheet, Text, View } from 'react-native'

import { serviceReadinessOptions, type Service } from './service-readiness'

const names = { sso: 'sso', focus: 'Focus' }
const labels = { checking: 'Проверяем…', ready: 'Доступен', unavailable: 'Недоступен' }

function ServiceRow({ service }: { service: Service }) {
  const { data, isError } = useQuery(serviceReadinessOptions(service))
  const status = isError ? 'unavailable' : (data ?? 'checking')

  return (
    <View style={styles.row}>
      <Text style={styles.name}>{names[service]}</Text>
      <Text
        accessibilityLiveRegion="polite"
        style={[styles.status, styles[status]]}
        testID={`${service}-status`}
      >
        {labels[status]}
      </Text>
    </View>
  )
}

export function ServiceHealth({ children }: PropsWithChildren) {
  return (
    <ScrollView contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic">
      <Text accessibilityRole="header" style={styles.heading}>
        Сервисы Steady
      </Text>
      <ServiceRow service="sso" />
      <ServiceRow service="focus" />
      {children}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 12 },
  heading: { color: '#18181b', fontSize: 24, fontWeight: '700', marginBottom: 8 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 16,
  },
  name: { color: '#18181b', fontSize: 16, fontWeight: '600' },
  status: { fontWeight: '600' },
  checking: { color: '#52525b' },
  ready: { color: '#166534' },
  unavailable: { color: '#b91c1c' },
})
