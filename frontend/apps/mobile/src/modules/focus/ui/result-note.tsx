import type { TimeResult } from '@steady/task-sync'
import { deliveryNote } from '@steady/task-sync/delivery-note'
import { Text } from 'react-native'
import { useColors } from '@/shared/ui/theme'

/** « · Ожидает отправки» after what is told of a result, red once Focus refused it; else nothing. */
export function ResultNote({ delivery }: Pick<TimeResult, 'delivery'>) {
  const colors = useColors()
  const note = deliveryNote(delivery)
  if (note === null) return null
  return (
    <Text style={delivery.state === 'rejected' ? { color: colors.destructive } : null}>
      {' · ' + note}
    </Text>
  )
}
