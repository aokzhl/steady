import ArrowRight from 'lucide-react-native/icons/arrow-right'
import { Text, useWindowDimensions, View } from 'react-native'
import { useColors } from '@/shared/ui/theme'
import { cardPadding } from '../card'
import { largeLetters, told } from '../chat-text'

type ChangedRowsProps = {
  /** `before` is null where nothing is replaced, or it is not known. */
  rows: readonly { label: string; before: string | null; after: string }[]
}

/** «Было → стало» of each value, under one another. */
export const ChangedRows = ({ rows }: ChangedRowsProps) => {
  const colors = useColors()
  // Beside the name large letters would have room for a few in a line.
  const isLarge = useWindowDimensions().fontScale > largeLetters
  const muted = { ...told, color: colors['muted-foreground'] }
  return (
    <View style={{ gap: 7, paddingTop: 6, paddingBottom: 11, paddingHorizontal: cardPadding }}>
      {rows.map(({ label, before, after }) => (
        <View
          key={label}
          accessible
          accessibilityLabel={`${label}: ${before === null ? '' : before + ', станет '}${after}`}
          testID="changed-row"
          style={{ flexDirection: isLarge ? 'column' : 'row', columnGap: 14 }}
        >
          {/* As wide as «Рабочий интервал» on an iPhone, so the values stand in a column. */}
          <Text style={{ ...muted, ...(!isLarge && { width: '33%' }) }}>{label}</Text>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              columnGap: 7,
              rowGap: 2,
              ...(!isLarge && { flex: 1 }),
            }}
          >
            {before !== null && (
              <>
                <Text style={{ ...muted, flexShrink: 1, textDecorationLine: 'line-through' }}>
                  {before}
                </Text>
                <ArrowRight size={12} color={colors['muted-foreground']} />
              </>
            )}
            <Text style={{ ...told, flexShrink: 1, color: colors.foreground }}>{after}</Text>
          </View>
        </View>
      ))}
    </View>
  )
}
