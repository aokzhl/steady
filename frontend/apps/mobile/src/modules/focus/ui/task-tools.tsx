import type { PomodoroPlan } from '@steady/task-sync'
import { planLabel } from '@steady/task-sync/time-session'
import Timer from 'lucide-react-native/icons/timer'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Segments } from '@/shared/ui/segments'
import { spacing, typography, useColors } from '@/shared/ui/theme'
import { planOfNext } from '../model/task-plan'
import { useFocus } from './focus-provider'
import { PlanSheet } from './plan-sheet'

/**
 * «Инструменты» of a task or a subtask: whether its pomodoros go by settings of its own (`plan`), or by the
 * general ones, for a subtask the ones of its task (`parentPlan`). Own ones begin as those it had.
 */
export const TaskTools = observer(function TaskTools({
  titleNow,
  plan,
  parentPlan = null,
  subtask = false,
  disabled = false,
  onOpen,
  onChange,
}: {
  /** The title for the dialog as it opens: a change of it draws nothing here. */
  titleNow: () => string
  plan: PomodoroPlan | null
  parentPlan?: PomodoroPlan | null
  subtask?: boolean
  disabled?: boolean
  /** The user is done with the fields around. */
  onOpen: () => void
  /** Keeps the plan, or with null none of its own; rejects if it could not be. */
  onChange: (plan: PomodoroPlan | null) => Promise<unknown>
}) {
  const colors = useColors()
  const { settings } = useFocus()
  /** What was there as the dialog opened, and how to keep the next one over it, whatever comes meanwhile. */
  const [editing, setEditing] = useState<{
    plan: PomodoroPlan
    title: string
    save: (plan: PomodoroPlan) => Promise<unknown>
  } | null>(null)
  /** Null until the general ones are read, if they are the ones. */
  const inherited = planOfNext({ pomodoroPlan: null, parentPlan }, settings?.plan ?? null)
  const muted = {
    flexShrink: 1,
    color: colors['muted-foreground'],
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
  } as const
  const row = {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing['space-2'],
  } as const
  return (
    <View
      testID="task-tools"
      style={{ paddingTop: spacing['space-4'], borderTopWidth: 1, borderTopColor: colors.border }}
    >
      <Text
        accessibilityRole="header"
        style={{ color: colors.foreground, fontSize: typography.label.size, fontWeight: '600' }}
      >
        Инструменты
      </Text>
      <View style={row}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Timer size={15} color={colors['muted-foreground']} />
          <Text style={muted}>Помодоро</Text>
        </View>
        <Segments
          label="Параметры помодоро"
          options={[
            { value: 'inherited', name: subtask ? 'Как у родителя' : 'Общие' },
            { value: 'own', name: 'Свои' },
          ]}
          value={plan ? 'own' : 'inherited'}
          disabled={disabled || (plan === null && inherited === null)}
          testID="plan-of-task"
          maxTextScale={1.6}
          onChange={(value) => {
            onOpen()
            // What could not be kept is told by whoever keeps it.
            void onChange(value === 'own' ? inherited : null).catch(() => {})
          }}
        />
      </View>
      <View style={row}>
        <Text testID="task-plan" style={muted}>
          {plan
            ? planLabel(plan)
            : [subtask ? 'Как у родителя' : 'Как в общих', inherited && planLabel(inherited)]
                .filter(Boolean)
                .join(': ')}
        </Text>
        {plan && !disabled && (
          <Action
            label="Изменить…"
            accessibilityLabel="Изменить параметры помодоро"
            variant="link"
            centered
            testID="edit-plan"
            onPress={() => {
              onOpen()
              setEditing({ plan, title: titleNow(), save: onChange })
            }}
          />
        )}
      </View>
      {editing && (
        <PlanSheet
          plan={editing.plan}
          title={editing.title}
          onSave={editing.save}
          onClose={() => setEditing(null)}
        />
      )}
    </View>
  )
})
