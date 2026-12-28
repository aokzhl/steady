import type { ListFilter, TaskLabel } from '@steady/task-sync'
import { labelMatches, labelMatchName } from '@steady/task-sync/list-filter'
import { Text, useWindowDimensions, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Segments } from '@/shared/ui/segments'
import { Sheet } from '@/shared/ui/sheet'
import { spacing, typography, useColors } from '@/shared/ui/theme'
import { LabelRow } from './label-row'

/**
 * The sheet that chooses the labels a list is narrowed by, with «Любая / Все» for two and more. That
 * row is always there: coming with the second label it would move the others under the finger. Every
 * choice works at once.
 */
export function LabelFilterSheet({
  labels,
  chosen,
  own,
  match,
  onToggle,
  onMatch,
  onClose,
}: {
  /** Every label to choose from. */
  labels: readonly TaskLabel[]
  /** The ids of the chosen labels, also of the one whose list is open. */
  chosen: readonly string[]
  /** The label whose list is open: it is always chosen. */
  own: string | null
  match: ListFilter['match']
  onToggle: (label: string) => void
  onMatch: (match: ListFilter['match']) => void
  onClose: () => void
}) {
  const colors = useColors()
  // Beside the choice the largest text would have room for a few letters.
  const stacked = useWindowDimensions().fontScale > 1.6
  return (
    <Sheet
      title="Метки"
      onClose={onClose}
      action={null}
      testID="label-filter-sheet"
      footer={
        <View style={{ flex: 1, gap: spacing['space-2'] }}>
          <View
            style={{
              flexDirection: stacked ? 'column' : 'row',
              alignItems: stacked ? 'flex-start' : 'center',
              justifyContent: 'space-between',
              gap: spacing['space-2'],
              paddingLeft: 6,
            }}
          >
            <Text
              style={{
                flexShrink: 1,
                color: colors['muted-foreground'],
                fontSize: typography.label.size,
              }}
            >
              Показывать задачи, где есть
            </Text>
            <Segments
              label="Условие меток"
              options={labelMatches.map((value) => ({ value, name: labelMatchName(value) }))}
              value={match}
              minWidth={72}
              testID="match"
              disabled={chosen.length < 2}
              onChange={onMatch}
            />
          </View>
          <Action wide label="Готово" testID="labels-done" onPress={onClose} />
        </View>
      }
    >
      <View>
        {labels.map((label, index) => (
          <LabelRow
            key={label.id}
            label={label}
            first={index === 0}
            checked={chosen.includes(label.id)}
            disabled={label.id === own}
            onPress={() => onToggle(label.id)}
          />
        ))}
      </View>
    </Sheet>
  )
}
