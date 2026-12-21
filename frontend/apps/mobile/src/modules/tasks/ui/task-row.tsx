import CalendarDays from 'lucide-react-native/icons/calendar-days'
import CalendarCheck from 'lucide-react-native/icons/calendar-check'
import type { TaskDelivery } from '@steady/task-sync'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { phoneCompletionLabel, taskRowMeta } from '@steady/task-sync/task-row'
import { Children, Fragment, isValidElement, type PropsWithChildren } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { Checkbox } from '@/shared/ui/checkbox'
import { dimensions, spacing, typography, useColors } from '@/shared/ui/theme'
import { ToolMenu } from './tool-menu'

type TaskRowProps = {
  title: string
  completed: boolean
  /** The planned time in minutes since midnight, if the task has one. */
  minutes?: number | null
  /** How far an account task's change got; the guest's task has none. */
  delivery?: TaskDelivery
  onCompletedChange: (completed: boolean) => void
  /** Opens the task details from its title; without it the title is plain text. */
  onOpen?: () => void
}

/**
 * A task of Today as variant A draws it for the guest and for an account alike: the checkbox,
 * the title over its metadata line, and ▶. Only the checkbox changes the completion.
 */
export function TaskRow({
  title,
  completed,
  minutes = null,
  delivery,
  onCompletedChange,
  onOpen,
}: TaskRowProps) {
  const colors = useColors()
  // exactOptionalPropertyTypes: the guest's task passes no delivery at all.
  const delivered = delivery ? { delivery } : {}
  const meta = taskRowMeta({ minutes, ...delivered })
  const unaccepted = delivery ? awaitsChoice(delivery) : false
  const caption = {
    fontSize: typography.caption.size,
    lineHeight: typography.caption.lineHeight,
    fontWeight: '500',
  } as const
  const text = (
    <>
      <Text
        style={{
          color: completed ? colors['muted-foreground'] : colors.foreground,
          fontSize: typography.body.size,
          lineHeight: typography.body.lineHeight,
          fontWeight: '600',
          textDecorationLine: completed ? 'line-through' : 'none',
        }}
      >
        {title}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: spacing['space-2'],
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing['space-1'] }}>
          <CalendarDays size={12} color={colors['muted-foreground']} />
          <Text style={[caption, { color: colors['muted-foreground'] }]}>{meta.schedule}</Text>
        </View>
        {meta.note && (
          <Text
            style={[
              caption,
              { color: unaccepted ? colors.destructive : colors['muted-foreground'] },
            ]}
          >
            {meta.note}
          </Text>
        )}
      </View>
    </>
  )
  return (
    <View
      style={{
        minHeight: dimensions['row-touch'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-1'] + 2,
        paddingVertical: spacing['space-1'],
        paddingLeft: 3,
      }}
    >
      <Checkbox
        // The label carries the state too: Maestro on iOS matches labels, not checkbox states.
        label={phoneCompletionLabel({ title, completed, ...delivered })}
        checked={completed}
        disabled={unaccepted}
        testID="task-checkbox"
        onCheckedChange={onCompletedChange}
      />
      {onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title + ', ' + meta.schedule}
          accessibilityHint="Открывает детали задачи"
          testID="task-title"
          onPress={onOpen}
          style={{ flex: 1, justifyContent: 'center', paddingVertical: spacing['space-2'] }}
        >
          {text}
        </Pressable>
      ) : (
        <View style={{ flex: 1, paddingVertical: spacing['space-2'] }}>{text}</View>
      )}
      <ToolMenu title={title} variant="row" />
    </View>
  )
}

/** The corner of Today's card: the mockups round it more on iPhone than on Android. */
const listRadius = Platform.OS === 'ios' ? 19 : 16

/** The card that holds Today's rows, a separator between each two. */
export function TaskList({ label, children }: PropsWithChildren<{ label: string }>) {
  const colors = useColors()
  return (
    <View
      accessibilityLabel={label}
      style={{
        paddingTop: spacing['space-1'] - 1,
        paddingBottom: spacing['space-1'] + 2,
        paddingHorizontal: spacing['space-2'],
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: listRadius,
        backgroundColor: colors.card,
      }}
    >
      {Children.toArray(children).map((row, index) => (
        <Fragment key={isValidElement(row) && row.key !== null ? row.key : index}>
          {index > 0 && <View style={{ height: 1, backgroundColor: colors.border }} />}
          {row}
        </Fragment>
      ))}
    </View>
  )
}

/** Today without tasks. */
export function EmptyDay() {
  const colors = useColors()
  return (
    <View
      style={{
        alignItems: 'center',
        gap: spacing['space-3'],
        paddingVertical: spacing['space-8'],
        paddingHorizontal: spacing['space-4'],
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: listRadius,
        backgroundColor: colors.card,
      }}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.accent,
        }}
      >
        <CalendarCheck size={dimensions['icon-control']} color={colors.primary} />
      </View>
      <Text style={{ color: colors['muted-foreground'], fontSize: typography.body.size + 1 }}>
        На сегодня задач нет
      </Text>
    </View>
  )
}
