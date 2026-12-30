import type { TaskLabel } from '@steady/task-sync'
import { rowLabels } from '@steady/task-sync/label'
import { Text, View } from 'react-native'
import { useColors } from '@/shared/ui/theme'

/** The longer the name, the more of the lack of room it takes; the shortest are never cut. */
const shrinkOf = (name: string) => Math.max(0, name.length - 8)

/** The name of a label on a surface of its own. */
export function LabelBadge({ children }: { children: string }) {
  const colors = useColors()
  return (
    <View
      style={{
        flexShrink: shrinkOf(children),
        paddingVertical: 1,
        paddingHorizontal: 6,
        borderRadius: 5,
        backgroundColor: colors.secondary,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          color: colors['muted-foreground'],
          fontSize: 10,
          lineHeight: 14,
          fontWeight: '500',
        }}
      >
        {children}
      </Text>
    </View>
  )
}

/**
 * The labels of a task in its row, two at most and «+N»; a long name is cut. The row tells a screen
 * reader every one of them.
 */
export function LabelBadges({ labels }: { labels: readonly TaskLabel[] }) {
  const { shown, more } = rowLabels(labels)
  if (shown.length === 0) return null
  return (
    <View style={{ maxWidth: '100%', flexShrink: 1, flexDirection: 'row', gap: 7 }}>
      {shown.map(({ id, name }) => (
        <LabelBadge key={id}>{name}</LabelBadge>
      ))}
      {more > 0 && <LabelBadge>{'+' + more}</LabelBadge>}
    </View>
  )
}
