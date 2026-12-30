import ChevronRight from 'lucide-react-native/icons/chevron-right'
import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { largestValue, useColors } from '@/shared/ui/theme'
import { useAssistant } from '../assistant-provider'
import { cardPadding } from '../card'
import { said, told } from '../chat-text'

const row = { paddingVertical: 11, paddingHorizontal: cardPadding }

type TaskLinkProps = {
  /** The occurrence it opens, by its id. */
  occurrence: string
  /** What a screen reader says of the row. */
  label: string
  /** What it is of, at the start of the row. */
  mark: ReactNode
  /** What it says, in the text of the card. */
  children: ReactNode
  isBold?: boolean
  /** The smaller line under it. */
  meta: string
}

/** A row of a card that opens the details of its task over the chat. */
export const TaskLink = ({
  occurrence,
  label,
  mark,
  children,
  isBold = false,
  meta,
}: TaskLinkProps) => {
  const colors = useColors()
  const { openTask } = useAssistant()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID="shown-task"
      onPress={() => openTask(occurrence)}
      style={({ pressed }) => ({
        ...row,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: pressed ? colors.accent : 'transparent',
      })}
    >
      {mark}
      <View style={{ flex: 1, gap: 3 }}>
        <Text
          maxFontSizeMultiplier={largestValue}
          style={{ ...said, color: colors.foreground, fontWeight: isBold ? '500' : '400' }}
        >
          {children}
        </Text>
        <Text
          maxFontSizeMultiplier={largestValue}
          style={{ ...told, color: colors['muted-foreground'] }}
        >
          {meta}
        </Text>
      </View>
      <ChevronRight size={15} color={colors['muted-foreground']} />
    </Pressable>
  )
}

/** What stands in the place of a row, or of all of them, when there is no task to open. */
export const NoTask = ({ children }: { children: string }) => (
  <Text style={{ ...said, ...row, color: useColors()['muted-foreground'] }}>{children}</Text>
)
