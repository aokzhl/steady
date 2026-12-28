import CalendarDays from 'lucide-react-native/icons/calendar-days'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import Inbox from 'lucide-react-native/icons/inbox'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import ListChecks from 'lucide-react-native/icons/list-checks'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import SkipForward from 'lucide-react-native/icons/skip-forward'
import Undo2 from 'lucide-react-native/icons/undo-2'
import type {
  SeriesPlace,
  SubtaskProgress,
  TaskDelivery,
  TaskLabel,
  TaskListItem,
  TaskParent,
  TaskPriority,
  TaskProject,
} from '@steady/task-sync'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { repeatName } from '@steady/task-sync/series'
import { rowLabels } from '@steady/task-sync/label'
import { projectLabel } from '@steady/task-sync/project'
import { pathLabel, restoreProblem, subtaskProgress } from '@steady/task-sync/subtask'
import { phoneCompletionLabel, taskRowMeta } from '@steady/task-sync/task-row'
import type { PropsWithChildren } from 'react'
import { Pressable, Text, useWindowDimensions, View } from 'react-native'
import { ToolMenu } from '@/modules/focus'
import { LabelBadges } from '@/modules/labels'
import { ProjectDot } from '@/modules/projects'
import { RepeatMark } from '@/modules/task-schedule'
import { Action } from '@/shared/ui/action'
import { Checkbox } from '@/shared/ui/checkbox'
import { Fold, FoldingRows } from '@/shared/ui/fold'
import { StruckText } from '@/shared/ui/struck-text'
import { Turned } from '@/shared/ui/turned'
import {
  controlHeight,
  dimensions,
  spacing,
  surfaceRadius,
  touchTarget,
  typography,
  useColors,
} from '@/shared/ui/theme'
import { PriorityMark } from '../../commons/ui/priority'

/** How much of a task shows that is in the list only to tell where its subtask belongs. */
const contextOpacity = 0.55
/** The width of the arrow and of the checkbox after it, which together start the title a little later. */
const arrowWidth = 18
const nestedCheckboxWidth = 28
/** The arrow is drawn beside the edge of the row, and its touch target reaches past it to the edge of the screen. */
const arrowReach = 16

const caption = {
  fontSize: typography.caption.size,
  lineHeight: typography.caption.lineHeight,
  fontWeight: '500',
} as const

type TaskRowProps = {
  /** The occurrence of the row, which ▶ starts a time tool for. */
  occurrence: string
  title: string
  /** What a subtask that was deleted by itself belongs to; it stands before the title. */
  parent?: TaskParent | null
  /** How many of its subtasks are done; null without subtasks. */
  progress?: SubtaskProgress | null
  /** Whether the subtasks show under the row and how the arrow changes it; null without an arrow. */
  subtasks?: { open: boolean; fixed: boolean; onToggle: () => void } | null
  /** The task only tells where its subtask belongs: it is dimmed and cannot be marked here. */
  contextOnly?: boolean
  /** The flag shows only a chosen priority. */
  priority?: TaskPriority | null
  completed: boolean
  /** The mark the user has just asked for in the row, see `useAsked`. */
  asked: boolean | null
  /** The user skipped the week: the row tells it in place of the checkbox and takes it back. */
  skipped?: boolean
  /** The planned day, `YYYY-MM-DD`, or null without a date. */
  day: string | null
  /** The current local day, which the planned day reads relative to. */
  today: string
  /** The planned time in minutes since midnight, if the task has one. */
  minutes?: number | null
  /** What the row is a day or a week of; null for a one-off task. */
  series?: SeriesPlace | null
  /** The moment of the mark, which a row of «Выполненные» shows instead of its planned day. */
  completedAt?: string | null
  /**
   * A deleted task: when it was deleted and how to bring it back. Its row has «Восстановить» in
   * place of the checkbox and no ▶.
   */
  deleted?: { at: string; restore: () => void } | null
  /** How far the task's change got; a guest task is local and has no note. */
  delivery?: TaskDelivery
  /** The project the row names; null where the list or its group tells it. */
  project?: TaskProject | null
  labels: readonly TaskLabel[]
  /** The task can only be read, as one of an archived project: it has no mark to change and no ▶. */
  readOnly?: boolean
  onCompletedChange: (completed: boolean) => void
  onUnskip: () => void
  /** Opens the task details from its title. */
  onOpen: () => void
}

/**
 * A task of a list as variant A draws it for the guest and for an account alike: the checkbox,
 * the title over its metadata line, the flag of its priority and ▶. Only the checkbox changes the completion.
 */
export function TaskRow({
  occurrence,
  title,
  parent = null,
  progress = null,
  subtasks = null,
  contextOnly = false,
  priority = null,
  completed,
  asked,
  skipped = false,
  day,
  today,
  minutes = null,
  series = null,
  completedAt = null,
  deleted = null,
  delivery,
  project = null,
  labels,
  readOnly = false,
  onCompletedChange,
  onUnskip,
  onOpen,
}: TaskRowProps) {
  const colors = useColors()
  // Beside «Вернуть» the largest text would have room for a letter in a line.
  const stacked = useWindowDimensions().fontScale > 1.6
  // exactOptionalPropertyTypes: the guest's task passes no delivery at all.
  const delivered = delivery ? { delivery } : {}
  const meta = taskRowMeta({
    day,
    today,
    completed,
    minutes,
    completedAt,
    deletedAt: deleted?.at ?? null,
    series,
    ...delivered,
  })
  const repeat = repeatName({ series })
  const unaccepted = delivery ? awaitsChoice(delivery) : false
  // An overdue day stands out; its group «Просроченные» tells it to a screen reader.
  const scheduleColor = meta.overdue ? colors.destructive : colors['muted-foreground']
  const done = subtaskProgress(progress)
  const dimmed = contextOnly ? contextOpacity : 1
  /** A subtask comes back to its parent, so that one goes first. */
  const kept = deleted && restoreProblem({ parent })
  const text = (
    <>
      <StruckText
        struck={completed}
        asked={asked}
        style={{
          color: completed || skipped ? colors['muted-foreground'] : colors.foreground,
          fontSize: typography.body.size,
          lineHeight: typography.body.lineHeight,
          fontWeight: '600',
          opacity: dimmed,
        }}
      >
        {parent && (
          <Text style={{ color: colors['muted-foreground'], fontWeight: '500' }}>
            {pathLabel({ parent, title: '' })}
          </Text>
        )}
        {title}
      </StruckText>
      <View
        style={{
          opacity: dimmed,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: spacing['space-2'],
        }}
      >
        {meta.schedule !== null && (
          <View
            style={{
              flexShrink: 1,
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing['space-1'],
            }}
          >
            <CalendarDays size={12} color={scheduleColor} />
            <Text style={[caption, { flexShrink: 1, color: scheduleColor }]}>{meta.schedule}</Text>
          </View>
        )}
        {skipped && (
          <Text
            style={[
              caption,
              {
                paddingHorizontal: 6,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 5,
                overflow: 'hidden',
                color: colors['muted-foreground'],
              },
            ]}
          >
            Пропущено
          </Text>
        )}
        {repeat && <RepeatMark size={12} />}
        {done && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing['space-1'] }}>
            <ListChecks size={12} color={colors['muted-foreground']} />
            <Text style={[caption, { color: colors['muted-foreground'] }]}>{done.short}</Text>
          </View>
        )}
        {project !== null && (
          <View
            style={{
              flexShrink: 1,
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing['space-1'],
            }}
          >
            <ProjectDot color={project.color} size={6} />
            <Text
              numberOfLines={1}
              style={[caption, { flexShrink: 1, color: colors['muted-foreground'] }]}
            >
              {projectLabel(project)}
            </Text>
          </View>
        )}
        <LabelBadges labels={labels} />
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
        {kept && <Text style={[caption, { color: colors['muted-foreground'] }]}>{kept}</Text>}
      </View>
    </>
  )
  const isSkipped = skipped && !deleted
  const unskip = isSkipped && !readOnly && !contextOnly && (
    <Action
      label="Вернуть"
      accessibilityLabel={'Вернуть: ' + title}
      icon={Undo2}
      variant="quiet"
      centered={!stacked}
      disabled={unaccepted}
      testID="unskip-task"
      onPress={onUnskip}
    />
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
      {subtasks && <SubtasksArrow title={title} {...subtasks} />}
      {deleted ? (
        <RestoreButton
          title={title}
          hint={kept ?? undefined}
          disabled={kept !== null}
          onPress={deleted.restore}
        />
      ) : isSkipped ? (
        <View
          accessible
          accessibilityLabel={phoneCompletionLabel({ title, completed, skipped, ...delivered })}
          testID="skipped-task"
          style={{ width: controlHeight, alignItems: 'center' }}
        >
          <SkipForward size={dimensions['icon-small'] - 2} color={colors['muted-foreground']} />
        </View>
      ) : (
        <Checkbox
          // The label carries the state too: Maestro on iOS matches labels, not checkbox states.
          label={phoneCompletionLabel({ title, completed, ...delivered })}
          checked={completed}
          disabled={unaccepted || readOnly || contextOnly}
          width={subtasks ? nestedCheckboxWidth : undefined}
          testID="task-checkbox"
          onCheckedChange={onCompletedChange}
        />
      )}
      <View style={{ flex: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[
            pathLabel({ parent, title }),
            meta.schedule,
            skipped ? 'пропущено' : null,
            repeat,
            done && done.label,
            project && projectLabel(project),
            rowLabels(labels).label,
          ]
            .filter((part) => part !== null)
            .join(', ')}
          accessibilityHint="Открывает детали задачи"
          testID="task-title"
          onPress={onOpen}
          style={{
            flexGrow: 1,
            minHeight: touchTarget,
            justifyContent: 'center',
            paddingVertical: spacing['space-1'],
          }}
        >
          {text}
        </Pressable>
        {stacked && unskip}
      </View>
      {priority !== null && <PriorityMark priority={priority} />}
      {/* A completed task has no time to spend on it, as in the design; its flag stays in the
          column of the others. */}
      {!stacked && unskip}
      {!completed && !skipped && !deleted && !readOnly && !contextOnly && (
        <ToolMenu title={title} occurrence={occurrence} variant="row" />
      )}
      {(completed || contextOnly) && !deleted && !readOnly && priority !== null && (
        <View style={{ width: touchTarget }} />
      )}
    </View>
  )
}

/** «Восстановить» of a deleted task, as narrow as the mockups draw it; its touch target is larger. */
function RestoreButton({
  title,
  hint,
  disabled,
  onPress,
}: {
  title: string
  /** Why the task cannot be restored. */
  hint: string | undefined
  disabled: boolean
  onPress: () => void
}) {
  const colors = useColors()
  const width = 24
  const slop = (touchTarget - width) / 2
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={'Восстановить: ' + title}
      accessibilityHint={hint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      testID="restore-task"
      onPress={onPress}
      hitSlop={{ left: slop, right: slop }}
      style={({ pressed }) => ({
        width,
        height: touchTarget,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled || pressed ? 0.5 : 1,
      })}
    >
      <RotateCcw size={dimensions['icon-small'] - 2} color={colors.foreground} />
    </Pressable>
  )
}

/**
 * The arrow that shows the subtasks of a task under it. Its touch target reaches from the edge of the
 * screen to the checkbox, which the mockups draw close to it.
 */
function SubtasksArrow({
  title,
  open,
  fixed,
  onToggle,
}: { title: string } & NonNullable<TaskRowProps['subtasks']>) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={'Подзадачи: ' + title}
      accessibilityState={{ expanded: open, disabled: fixed }}
      disabled={fixed}
      testID="subtasks-arrow"
      onPress={onToggle}
      style={({ pressed }) => ({
        width: arrowWidth + arrowReach,
        minHeight: touchTarget,
        marginLeft: -arrowReach,
        marginRight: -6,
        paddingLeft: arrowReach,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: fixed || pressed ? 0.5 : 1,
      })}
    >
      <Turned by={open ? 90 : 0}>
        <ChevronRight size={15} color={colors['muted-foreground']} />
      </Turned>
    </Pressable>
  )
}

/**
 * A subtask under its task: its own mark and labels, without a priority (Q5 (#136) (в)). The line
 * over it begins where the row does.
 */
export function ChildRow({
  child,
  asked,
  readOnly,
  onCompletedChange,
  onOpen,
}: {
  child: TaskListItem
  asked: boolean | null
  readOnly: boolean
  onCompletedChange: (completed: boolean) => void
  onOpen: () => void
}) {
  const colors = useColors()
  const { title, completed, delivery, labels } = child
  const { note } = taskRowMeta({ delivery })
  const unaccepted = awaitsChoice(delivery)
  return (
    <View style={{ marginLeft: 26 }}>
      <View style={{ height: 1, backgroundColor: colors.border }} />
      <View
        style={{
          minHeight: touchTarget + 2,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing['space-1'] + 2,
          paddingLeft: 3,
        }}
      >
        <Checkbox
          label={phoneCompletionLabel({ title, completed, delivery })}
          checked={completed}
          disabled={unaccepted || readOnly}
          testID="child-checkbox"
          onCheckedChange={onCompletedChange}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[pathLabel(child), rowLabels(labels).label]
            .filter((part) => part !== null)
            .join(', ')}
          accessibilityHint="Открывает детали подзадачи"
          testID="child-title"
          onPress={onOpen}
          style={{
            flex: 1,
            minHeight: touchTarget,
            justifyContent: 'center',
            gap: 2,
            paddingVertical: spacing['space-1'],
          }}
        >
          <StruckText
            struck={completed}
            asked={asked}
            style={{
              color: completed ? colors['muted-foreground'] : colors.foreground,
              fontSize: 13.5,
              lineHeight: 19,
              fontWeight: '500',
            }}
          >
            {title}
          </StruckText>
          <LabelBadges labels={labels} />
          {note && (
            <Text
              style={[
                caption,
                { color: unaccepted ? colors.destructive : colors['muted-foreground'] },
              ]}
            >
              {note}
            </Text>
          )}
        </Pressable>
      </View>
    </View>
  )
}

function Separator() {
  const colors = useColors()
  return <View style={{ height: 1, backgroundColor: colors.border }} />
}

/** The rows of a list, a separator between each two. */
export function TaskRows({ children }: PropsWithChildren) {
  return (
    <View>
      <FoldingRows glows between={Separator}>
        {children}
      </FoldingRows>
    </View>
  )
}

/** A card with a titled group of rows, «Просроченные» or a project; its heading folds it. */
export function TaskGroup({
  title,
  project = null,
  plain = false,
  open,
  expanded,
  onToggle,
  children,
}: PropsWithChildren<{
  title: string
  /** The project of the group, whose dot stands before its name. */
  project?: TaskProject | null
  /** Nothing stands before the title. */
  plain?: boolean
  /** The number of open tasks in the group. */
  open: number
  expanded: boolean
  onToggle: () => void
}>) {
  const colors = useColors()
  return (
    <View
      style={{
        paddingTop: spacing['space-1'] - 1,
        paddingBottom: spacing['space-1'] + 2,
        paddingHorizontal: spacing['space-2'],
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: surfaceRadius,
        backgroundColor: colors.card,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, открытых: ${open}`}
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={({ pressed }) => ({
          minHeight: touchTarget,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 9,
          paddingVertical: spacing['space-1'],
          paddingHorizontal: spacing['space-2'],
          borderRadius: 10,
          backgroundColor: pressed ? colors.accent : 'transparent',
        })}
      >
        {plain ? null : project ? (
          <ProjectDot color={project.color} />
        ) : (
          <Inbox size={15} color={colors.primary} />
        )}
        <Text
          numberOfLines={2}
          style={{
            flex: 1,
            color: colors.foreground,
            fontSize: typography.body.size,
            fontWeight: '600',
          }}
        >
          {title}
        </Text>
        <View
          style={{
            minWidth: 22,
            paddingVertical: 2,
            paddingHorizontal: 5,
            borderRadius: 6,
            backgroundColor: colors.secondary,
          }}
        >
          <Text
            style={{
              color: colors['muted-foreground'],
              fontSize: 10,
              textAlign: 'center',
              fontVariant: ['tabular-nums'],
            }}
          >
            {open}
          </Text>
        </View>
        <Turned by={expanded ? 0 : -90}>
          <ChevronDown size={15} color={colors['muted-foreground']} />
        </Turned>
      </Pressable>
      <Fold open={expanded}>
        <TaskRows>{children}</TaskRows>
      </Fold>
    </View>
  )
}

/** What stands in for a list, as the mockups space it. */
const placeholder = {
  alignItems: 'center',
  gap: spacing['space-1'],
  paddingVertical: spacing['space-8'] - 2,
  paddingHorizontal: spacing['space-3'],
} as const
const placeholderText = {
  fontSize: typography.label.size,
  lineHeight: typography.label.lineHeight + 1,
  textAlign: 'center',
} as const

/**
 * A list without tasks: what it lacks and, if ＋ adds to it, how to add one. `onReset` gives up the
 * filters that leave nothing.
 */
export function EmptyList({
  title,
  hint,
  onReset = null,
}: {
  title: string
  hint: string | null
  onReset?: (() => void) | null
}) {
  const colors = useColors()
  const line = [placeholderText, { color: colors['muted-foreground'] }]
  return (
    <View style={placeholder}>
      <Inbox size={dimensions['icon-navigation']} color={colors['muted-foreground']} />
      <Text style={[line, { marginTop: spacing['space-2'] }]}>{title}</Text>
      {hint !== null && <Text style={line}>{hint}</Text>}
      {onReset !== null && (
        <View style={{ marginTop: spacing['space-2'] }}>
          <Action
            label="Сбросить фильтры"
            variant="secondary"
            centered
            testID="reset-filters"
            onPress={onReset}
          />
        </View>
      )}
    </View>
  )
}

/** Instead of a list whose file could not be opened or read; «Повторить» opens it anew. */
export function ReadError({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  const colors = useColors()
  return (
    <View style={placeholder}>
      <CircleAlert size={dimensions['icon-navigation']} color={colors.destructive} />
      <Text
        accessibilityRole="alert"
        style={[placeholderText, { marginVertical: spacing['space-3'], color: colors.destructive }]}
      >
        Не удалось открыть задачи
      </Text>
      <View>
        <Action
          label="Повторить"
          variant="secondary"
          testID="retry-tasks"
          disabled={retrying}
          onPress={onRetry}
        />
      </View>
    </View>
  )
}
