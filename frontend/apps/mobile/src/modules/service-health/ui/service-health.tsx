import { useIsFocused } from 'expo-router'
import { useQuery } from '@tanstack/react-query'
import { StyleSheet, Text, View } from 'react-native'

import type { Service } from '../api/service-readiness'
import { serviceReadinessOptions } from '../model/service-readiness'

import { useColors } from '@/shared/ui/theme'

const names = { sso: 'sso', focus: 'Focus' }
const labels = { checking: 'Проверяем…', ready: 'Доступен', unavailable: 'Недоступен' }

function ServiceRow({ service }: { service: Service }) {
  const colors = useColors()
  const focused = useIsFocused()
  const { data, isError } = useQuery({ ...serviceReadinessOptions(service), subscribed: focused })
  const status = isError ? 'unavailable' : (data ?? 'checking')

  return (
    <View style={[styles.row, { backgroundColor: colors.card }]}>
      <Text style={[styles.name, { color: colors.foreground }]}>{names[service]}</Text>
      <Text
        accessibilityLiveRegion="polite"
        style={[
          styles.status,
          {
            color: {
              checking: colors['muted-foreground'],
              ready: colors['status-rest'],
              unavailable: colors.destructive,
            }[status],
          },
        ]}
        testID={`${service}-status`}
      >
        {labels[status]}
      </Text>
    </View>
  )
}

export function ServiceHealth() {
  return (
    <>
      <ServiceRow service="sso" />
      <ServiceRow service="focus" />
    </>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    borderRadius: 12,
    padding: 16,
  },
  name: { fontSize: 16, fontWeight: '600' },
  status: { fontWeight: '600' },
})
