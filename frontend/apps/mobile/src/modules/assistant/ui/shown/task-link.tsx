import ChevronRight from 'lucide-react-native/icons/chevron-right'
import type { PropsWithChildren, ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useColors } from '@/shared/ui/theme'
import { useAssistant } from '../assistant-provider'
import { cardPadding } from '../card'
import { said, told } from '../chat-text'

const row = { paddingVertical: 11, paddingHorizontal: cardPadding }

type TaskLinkProps = PropsWithChildren<{
  /** The occurrence it opens, by its id. */
  occurrence: string
  /** What a screen reader says of the row. */
  label: string
  /** What it is of, at the start of the row. */
  mark: ReactNode
  /** The smaller line under the content. */
  meta: string
}>

/** A row of a card that opens the details of its task over the chat. */
export const TaskLink = ({ occurrence, label, mark, meta, children }: TaskLinkProps) => {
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
        {children}
        <Text style={{ ...told, color: colors['muted-foreground'] }}>{meta}</Text>
      </View>
      <ChevronRight size={15} color={colors['muted-foreground']} />
    </Pressable>
  )
}

/** What stands in the place of a row, or of all of them, when there is no task to open. */
export const NoTask = ({ children }: { children: string }) => (
  <Text style={{ ...said, ...row, color: useColors()['muted-foreground'] }}>{children}</Text>
)
