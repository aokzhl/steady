import { projectLabel } from '@steady/task-sync/project'
import { repeatWords } from '@steady/task-sync/proposal'
import type { Repeat } from '@steady/task-sync'
import ArrowRight from 'lucide-react-native/icons/arrow-right'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import { observer } from 'mobx-react-lite'
import { useState, type PropsWithChildren, type ReactNode } from 'react'
import { Platform, Text, useWindowDimensions, View } from 'react-native'
import { LabelBadge } from '@/modules/labels'
import { ProjectDot } from '@/modules/projects'
import { useLabels, useProjects } from '@/modules/space'
import { RepeatMark } from '@/modules/task-schedule'
import { Checkbox } from '@/shared/ui/checkbox'
import { Input } from '@/shared/ui/input'
import { GoneText } from '@/shared/ui/struck-text'
import { returnKey } from '@/shared/ui/text-field'
import { controlHeight, dimensions, largestValue, spacing, useColors } from '@/shared/ui/theme'
import { cardPadding } from '../card'
import { said, told } from '../chat-text'

// The rows of the cards, whatever they change: what is chosen, its title and the line under it.

/** The room between the checkbox and the title. */
const besideCheckbox = 10
/** The title is as high as the checkbox beside it, and what is under it stands closer than that. */
export const titleRoom = (controlHeight - said.lineHeight) / 2
export const titleStyle = { ...said, fontWeight: '500' as const }

type CardRowProps = PropsWithChildren<{
  /** What the user chooses it by; null for a row that is only read. */
  chosen?: {
    isChosen: boolean
    /** What it is called. */
    title: string
    /** Nothing can be done with it. */
    disabled?: boolean
    onChange: (isChosen: boolean) => void
  } | null
  /** Its title is all there is in it. */
  isLine?: boolean
}>

/** One part of a change, with a checkbox while the user decides about it. */
export const CardRow = ({ chosen = null, isLine = false, children }: CardRowProps) => {
  // Beside the first line of the title, however large.
  const besideTitle = Math.max(0, (said.lineHeight * (useWindowDimensions().fontScale - 1)) / 2)
  const isOff = chosen !== null && (!chosen.isChosen || chosen.disabled === true)
  return (
    <View
      testID="proposal-row"
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: besideCheckbox,
        paddingTop: chosen ? 2 : 0,
        // The checkbox has room of its own under the title.
        paddingBottom: isLine && chosen ? 2 : 11,
        paddingHorizontal: cardPadding,
      }}
    >
      {chosen && (
        <View style={{ marginTop: besideTitle }}>
          <Checkbox
            label={`Включить «${chosen.title}»`}
            checked={chosen.isChosen && chosen.disabled !== true}
            disabled={chosen.disabled === true}
            width={dimensions['checkbox-touch']}
            testID="choose-row"
            onCheckedChange={chosen.onChange}
          />
        </View>
      )}
      <View style={{ flex: 1, opacity: isOff ? 0.45 : 1 }}>{children}</View>
    </View>
  )
}

/** The title of a row that is only read. */
export const RowTitle = ({ children }: { children: string }) => (
  <Text style={{ ...titleStyle, paddingTop: titleRoom, color: useColors().foreground }}>
    {children}
  </Text>
)

/** The space around the letters of a title that is typed, up to the outline that shows its focus. */
const outline = 5

type TypedTitleProps = {
  /** What it is of, for a screen reader. */
  label?: string
  value: string
  maxLength: number
  onChange: (title: string) => void
}

/** The title of a row that the user corrects in its place, several lines high if it is long. */
export const TypedTitle = ({ label = 'Название', value, maxLength, onChange }: TypedTitleProps) => {
  const colors = useColors()
  const [focused, setFocused] = useState(false)
  return (
    <View
      style={{
        marginHorizontal: -outline - 1,
        marginVertical: titleRoom - outline,
        padding: outline - 1,
        paddingHorizontal: outline,
        borderWidth: 1,
        borderRadius: 6,
        borderColor: focused ? colors.ring : 'transparent',
      }}
    >
      <Input
        accessibilityLabel={label}
        testID="proposal-title"
        multiline
        scrollEnabled={false}
        maxLength={maxLength}
        value={value}
        onChangeText={onChange}
        // «Готово» instead of a new line: a title is one line, however long.
        returnKeyType={returnKey('done', focused)}
        submitBehavior="blurAndSubmit"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          ...titleStyle,
          padding: 0,
          // As high as the line it has no height of on iOS.
          paddingVertical: Platform.OS === 'ios' ? 2 : 0,
          color: colors.foreground,
          // On iOS a one-line field that reuses this view would keep the line height.
          lineHeight: Platform.OS === 'ios' ? undefined : titleStyle.lineHeight,
        }}
      />
    </View>
  )
}

/**
 * The line under a title: the values in it go to the next one when there is no room. Under a `TypedTitle` and with a
 * `ValuePick` in it, each higher than its text, it is `picked`.
 */
export const RowMeta = ({ picked = false, children }: PropsWithChildren<{ picked?: boolean }>) => (
  <View
    style={{
      marginTop: picked ? -6 : 0,
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: 11,
      rowGap: 3,
    }}
  >
    {children}
  </View>
)

/** A value in the line under a title that is only read; struck out, it `goes`. */
export const RowValue = ({ goes = false, children }: { goes?: boolean; children: string }) => {
  const Value = goes ? GoneText : Text
  return (
    <Value
      // Larger than this «понедельникам» would break inside the word.
      maxFontSizeMultiplier={largestValue}
      style={{ ...told, flexShrink: 1, color: useColors()['muted-foreground'] }}
    >
      {children}
    </Value>
  )
}

/** The arrow of «было → стало». */
export const Becomes = () => <ArrowRight size={13} color={useColors()['muted-foreground']} />

/** «Было → стало» of a value, in a `RowMeta`. */
export const Turned = ({ was, now }: { was: string; now: ReactNode }) => (
  <>
    <RowValue goes>{was}</RowValue>
    <Becomes />
    {now}
  </>
)

type TurnedTitleProps = {
  /** What stands before it: the task a subtask is of. */
  path: string
  was: string
  now: string
}

/** The title of a row that changes. */
export const TurnedTitle = ({ path, was, now }: TurnedTitleProps) => {
  const colors = useColors()
  const title = { ...titleStyle, flexShrink: 1, color: colors.foreground }
  return (
    <View style={{ paddingTop: titleRoom }}>
      <RowMeta>
        {path !== '' && <Text style={title}>{path.trimEnd()}</Text>}
        <GoneText style={{ ...title, color: colors['muted-foreground'], fontWeight: '400' }}>
          {was}
        </GoneText>
        <Becomes />
        <Text style={title}>{now}</Text>
      </RowMeta>
    </View>
  )
}

/** A value with the mark it is told by. */
export const Marked = ({ children }: PropsWithChildren) => (
  <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
    {children}
  </View>
)

/** The project of a task, by its id; null is «Входящие». */
export const RowProject = observer(function RowProject({
  project: id,
}: {
  project: string | null
}) {
  const project = useProjects().find(id)
  return (
    <Marked>
      <ProjectDot color={project?.color ?? null} inbox={!project} />
      <RowValue>{project ? projectLabel(project) : 'Входящие'}</RowValue>
    </Marked>
  )
})

export const RowRepeat = ({ repeat }: { repeat: Repeat | null }) =>
  repeat && (
    <Marked>
      <RepeatMark size={12} />
      <RowValue>{repeatWords(repeat)}</RowValue>
    </Marked>
  )

/** Every label of a task, by their ids: what the card shows is what it applies. */
export const RowLabels = observer(function RowLabels({ labels }: { labels: readonly string[] }) {
  const known = useLabels().data ?? []
  return known
    .filter(({ id }) => labels.includes(id))
    .map(({ id, name }) => <LabelBadge key={id}>{name}</LabelBadge>)
})

/** The subtasks a task comes with. */
export const RowSubtasks = ({ titles }: { titles: readonly string[] }) =>
  titles.length > 0 && (
    <View style={{ paddingTop: spacing['space-1'] }}>
      {titles.map((title, index) => (
        <View key={index} style={{ flexDirection: 'row', gap: spacing['space-2'] }}>
          <RowValue>•</RowValue>
          <RowValue>{title}</RowValue>
        </View>
      ))}
    </View>
  )

/** Why nothing can be done with a row, or not until it is corrected. */
export const RowProblem = ({ children }: { children: string }) => {
  const colors = useColors()
  return (
    <View style={{ flexDirection: 'row', gap: 5, marginTop: 3 }}>
      <CircleAlert size={12} color={colors['priority-medium']} style={{ marginTop: 3 }} />
      <Text style={{ flex: 1, color: colors.foreground, fontSize: 12, lineHeight: 17 }}>
        {children}
      </Text>
    </View>
  )
}
