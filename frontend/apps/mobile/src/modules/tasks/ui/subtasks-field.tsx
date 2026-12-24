import type { SubtaskProgress, TaskDelivery } from '@steady/task-sync'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { subtaskProgress } from '@steady/task-sync/subtask'
import { phoneCompletionLabel } from '@steady/task-sync/task-row'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import Plus from 'lucide-react-native/icons/plus'
import { useEffect, useRef, type ReactNode } from 'react'
import {
  Keyboard,
  Pressable,
  Text,
  View,
  type HostInstance,
  type TextInputInstance,
} from 'react-native'
import { useLeftField } from '@/shared/lib/left-field'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { useReveal } from '@/shared/lib/reveal'
import { Alert } from '@/shared/ui/alert'
import { Checkbox, CheckboxSquare, useAsked } from '@/shared/ui/checkbox'
import { FoldingRows } from '@/shared/ui/fold'
import { StruckText } from '@/shared/ui/struck-text'
import { TextField } from '@/shared/ui/text-field'
import { dimensions, spacing, touchTarget, typography, useColors } from '@/shared/ui/theme'

/**
 * The column of the checkboxes and of «＋»: as wide as a touch target, which reaches over the margin
 * of the sheet, so the squares stand under the heading.
 */
const column = {
  width: touchTarget,
  marginLeft: (dimensions['checkbox-touch'] - touchTarget) / 2,
  marginRight: -3,
} as const

/** A subtask of a saved task or of a draft, which has no completion yet. */
export type ShownSubtask = {
  id: string
  title: string
  completed?: boolean
  delivery?: TaskDelivery
  /** What to correct in it before the task can be created. */
  problem?: string | null
}

function SubtaskItem({
  subtask,
  disabled,
  onOpen,
  onMark,
}: {
  subtask: ShownSubtask
  disabled: boolean
  onOpen: () => void
  /** Null for a draft, whose square is only drawn. */
  onMark: ((completed: boolean) => void) | null
}) {
  const colors = useColors()
  const [asked, ask] = useAsked()
  const { title, completed = false, delivery, problem = null } = subtask
  const note = delivery ? deliveryNote(delivery) : null
  const unaccepted = delivery ? awaitsChoice(delivery) : false
  const small = { fontSize: typography.caption.size, lineHeight: typography.caption.lineHeight }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <View style={column}>
        {onMark && (
          <Checkbox
            label={phoneCompletionLabel({ title, completed, ...(delivery ? { delivery } : {}) })}
            checked={completed}
            disabled={disabled || unaccepted}
            width={touchTarget}
            testID="subtask-checkbox"
            onCheckedChange={(next) => {
              ask(next)
              onMark(next)
            }}
          />
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint={problem ?? 'Открывает детали подзадачи'}
        testID="subtask-title"
        onPress={onOpen}
        style={({ pressed }) => ({
          flex: 1,
          minHeight: touchTarget + spacing['space-1'],
          // The square of a draft opens it too.
          marginLeft: onMark ? 0 : -touchTarget,
          paddingLeft: onMark ? 0 : touchTarget,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing['space-2'],
          paddingVertical: spacing['space-1'],
          opacity: pressed ? 0.6 : 1,
        })}
      >
        {!onMark && (
          <View style={{ position: 'absolute', left: -column.marginLeft - column.marginRight }}>
            <CheckboxSquare checked={false} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <StruckText
            struck={completed}
            asked={asked}
            style={{
              color: completed ? colors['muted-foreground'] : colors.foreground,
              fontSize: typography.body.size,
              lineHeight: typography.body.lineHeight,
            }}
          >
            {title}
          </StruckText>
          {(problem ?? note) && (
            <Text
              style={{
                ...small,
                color: problem || unaccepted ? colors.destructive : colors['muted-foreground'],
              }}
            >
              {problem ?? note}
            </Text>
          )}
        </View>
        <ChevronRight size={14} color={colors['muted-foreground']} />
      </Pressable>
    </View>
  )
}

/** «＋» and the field for the title of the next subtask, which stays open for one after another. */
function NewSubtask({
  ref: field,
  text,
  problem,
  disabled,
  onChange,
  onAdd,
}: {
  ref: React.RefObject<TextInputInstance | null>
  text: string
  problem: string | null
  disabled: boolean
  onChange: (text: string) => void
  onAdd: () => void
}) {
  const colors = useColors()
  const row = useRef<HostInstance>(null)
  // Leaving the field adds what is typed, as «Готово» does.
  const leaving = useLeftField(onAdd)
  const reveal = useReveal()
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      if (field.current?.isFocused()) reveal(row)
    })
    return () => shown.remove()
  }, [field, reveal])
  return (
    <View
      ref={row}
      // An added subtask moves the field down, under the keyboard.
      onLayout={() => {
        if (field.current?.isFocused()) reveal(row)
      }}
      style={{ flexDirection: 'row', alignItems: 'flex-start' }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Добавить подзадачу"
        accessibilityState={{ disabled }}
        disabled={disabled}
        testID="add-subtask"
        onPress={() => {
          if (text.trim() !== '') onAdd()
          field.current?.focus()
        }}
        style={({ pressed }) => ({
          ...column,
          height: touchTarget,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: disabled || pressed ? 0.5 : 1,
        })}
      >
        <Plus size={14} color={colors.foreground} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <TextField
          ref={field}
          label="Новая подзадача"
          labelHidden
          borderless
          placeholder="Добавить подзадачу"
          value={text}
          error={problem ?? undefined}
          editable={!disabled}
          returnKeyType="done"
          submitBehavior="submit"
          onFocus={leaving.entered}
          onChangeText={(typed) => {
            onChange(typed)
            leaving.typed()
          }}
          onSubmitEditing={onAdd}
          onBlur={leaving.left}
          testID="new-subtask"
          style={{ minHeight: touchTarget, paddingHorizontal: 6 }}
        />
      </View>
    </View>
  )
}

/**
 * The section «Подзадачи» of the details and of the full form: how many are done, the subtasks, whose
 * titles open them, and the field that adds the next one.
 */
export function SubtasksField({
  items,
  progress,
  field,
  text,
  problem,
  disabled = false,
  blocked = null,
  note = null,
  onOpen,
  onMark = null,
  failure = null,
  onChange,
  onAdd,
}: {
  items: readonly ShownSubtask[]
  progress: SubtaskProgress | null
  field: React.RefObject<TextInputInstance | null>
  /** What is typed for the next one, and why it is no subtask yet. */
  text: string
  problem: string | null
  disabled?: boolean
  /** Why the task takes no changes: its subtasks can only be read then. */
  blocked?: string | null
  /** Where the next subtask shows, if not here. */
  note?: string | null
  onOpen: (id: string) => void
  onMark?: ((id: string, completed: boolean) => void) | null
  /** Why the last mark of a subtask was not changed. */
  failure?: string | null
  onChange: (text: string) => void
  onAdd: () => void
}): ReactNode {
  const colors = useColors()
  const rows = useMovingRows()
  const count = items.length
  const counted = useRef(count)
  useEffect(() => {
    // The next subtask came to the place of «＋», where a second quick tap would mark it.
    if (counted.current !== count) rows.moved()
    counted.current = count
  }, [rows, count])
  const done = subtaskProgress(progress)
  const typed = text.trim()
  if (blocked !== null && count === 0 && typed === '') return null
  return (
    <View
      style={{
        gap: spacing['space-1'],
        paddingTop: spacing['space-4'],
        borderTopWidth: 1,
        borderTopColor: colors.border,
      }}
    >
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={done?.label ?? 'Подзадачи'}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
      >
        <Text
          style={{ color: colors.foreground, fontSize: typography.label.size, fontWeight: '600' }}
        >
          Подзадачи
        </Text>
        {done && (
          <Text
            testID="subtask-progress"
            style={{
              color: colors['muted-foreground'],
              fontSize: typography.caption.size,
              fontWeight: '600',
              fontVariant: ['tabular-nums'],
            }}
          >
            {done.short}
          </Text>
        )}
      </View>
      <View>
        <FoldingRows glows>
          {items.map((subtask) => (
            <SubtaskItem
              key={subtask.id}
              subtask={subtask}
              disabled={disabled || blocked !== null}
              onOpen={() => {
                if (rows.still()) onOpen(subtask.id)
              }}
              onMark={
                onMark &&
                ((completed) => {
                  if (rows.still()) onMark(subtask.id, completed)
                })
              }
            />
          ))}
        </FoldingRows>
        {failure !== null && <Alert>{failure}</Alert>}
        {blocked === null ? (
          <NewSubtask
            ref={field}
            text={text}
            problem={problem}
            disabled={disabled}
            onChange={onChange}
            onAdd={onAdd}
          />
        ) : (
          typed !== '' && (
            <View style={{ gap: spacing['space-1'] }}>
              <Alert>{blocked}</Alert>
              <Text style={{ color: colors.foreground }}>{'Не сохранено: ' + typed}</Text>
            </View>
          )
        )}
        {note !== null && blocked === null && (
          <Text
            style={{
              paddingVertical: spacing['space-1'],
              color: colors['muted-foreground'],
              fontSize: typography.label.size,
              lineHeight: typography.label.lineHeight,
            }}
          >
            {note}
          </Text>
        )}
      </View>
    </View>
  )
}
