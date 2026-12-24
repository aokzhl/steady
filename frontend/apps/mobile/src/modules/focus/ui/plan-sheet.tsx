import type { PlanNumber, PomodoroPlan } from '@steady/task-sync'
import {
  hasBreaks,
  planInput,
  planLimits,
  planNumberProblem,
  readPlanInput,
} from '@steady/task-sync/pomodoro'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { Fragment, useState, type ReactNode } from 'react'
import { Pressable, Switch, Text, useWindowDimensions, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { CheckboxSquare } from '@/shared/ui/checkbox'
import { Sheet } from '@/shared/ui/sheet'
import { Stepper } from '@/shared/ui/stepper'
import { spacing, surfaceRadius, touchTarget, typography, useColors } from '@/shared/ui/theme'
import { CycleReset } from './cycle-reset'
import { useFocus } from './focus-provider'

const fields: Record<PlanNumber, { label: string; unit?: string }> = {
  work: { label: 'Рабочий интервал', unit: 'мин' },
  intervals: { label: 'Число интервалов' },
  shortBreak: { label: 'Короткий отдых', unit: 'мин' },
  longBreak: { label: 'Длинный отдых', unit: 'мин' },
  longBreakAfter: { label: 'Длинный отдых после', unit: 'полных интервалов' },
}

/**
 * «Параметры помодоро»: the general ones, with the cycle and its reset, the ones of a task by its `title`, or
 * with `launch` the ones of the pomodoro it starts. What is typed stays if it cannot be saved.
 */
export function PlanSheet({
  plan: before,
  title,
  launch = false,
  onSave,
  onClose,
}: {
  plan: PomodoroPlan
  /** The task they are of, also without a title yet; undefined for the general ones. */
  title?: string
  launch?: boolean
  /** Saves the plan or starts with it, `remember` for the task too; the sheet closes once it is done. */
  onSave: (plan: PomodoroPlan, remember: boolean) => Promise<unknown>
  onClose: () => void
}) {
  const colors = useColors()
  const { settings } = useFocus()
  const [draft, setDraft] = useState(() => planInput(before))
  const [remember, setRemember] = useState(false)
  const [saving, setSaving] = useState(false)
  /** Why it was not done; null until it was tried. */
  const [problem, setProblem] = useState<string | null>(null)
  const plan = readPlanInput(draft, before)
  const single = !hasBreaks(draft)
  const cycle =
    planNumberProblem('longBreakAfter', draft.longBreakAfter) === null
      ? Number(draft.longBreakAfter)
      : null

  async function save() {
    if (plan === null || saving) return
    setSaving(true)
    setProblem(null)
    try {
      await onSave(plan, remember)
    } catch (error) {
      console.error('Steady pomodoro', error)
      setSaving(false)
      return setProblem(
        refusalOf(error) ??
          `Не удалось ${launch ? 'запустить помодоро' : 'сохранить параметры'}. Повторите попытку.`,
      )
    }
    onClose()
  }
  const row = (name: PlanNumber) => (
    <CountRow
      {...fields[name]}
      text={draft[name]}
      limits={planLimits[name]}
      problem={planNumberProblem(name, draft[name])}
      testID={'plan-' + name}
      onChange={(text) => setDraft({ ...draft, [name]: text })}
    />
  )
  const flag = (name: 'autoBreak' | 'autoNext', label: string) => (
    <View
      style={{
        minHeight: touchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingVertical: 6,
        paddingHorizontal: 10,
      }}
    >
      <Text style={{ flex: 1, color: colors.foreground, fontSize: typography.label.size }}>
        {label}
      </Text>
      <Switch
        accessibilityLabel={label}
        testID={'plan-' + name}
        value={draft[name]}
        onValueChange={(value) => setDraft({ ...draft, [name]: value })}
        trackColor={{ true: colors.primary }}
      />
    </View>
  )
  return (
    <Sheet
      title="Параметры помодоро"
      testID="plan"
      onClose={onClose}
      footer={
        <View style={{ flex: 1, gap: 10, paddingVertical: spacing['space-1'] }}>
          {problem !== null && <Alert>{problem}</Alert>}
          {launch && (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel="Запомнить параметры для этой задачи"
              accessibilityState={{ checked: remember }}
              testID="remember-plan"
              onPress={() => setRemember(!remember)}
              style={{
                minHeight: touchTarget,
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing['space-2'],
              }}
            >
              <CheckboxSquare checked={remember} asked={remember} />
              <Text
                style={{
                  flex: 1,
                  color: colors['secondary-foreground'],
                  fontSize: typography.label.size,
                }}
              >
                Запомнить параметры для этой задачи
              </Text>
            </Pressable>
          )}
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: single ? 'flex-end' : 'space-between',
              gap: 10,
            }}
          >
            {!single && (
              <View>
                <Text style={{ color: colors['muted-foreground'], fontSize: 12 }}>
                  Работа по плану
                </Text>
                <Text
                  testID="plan-total"
                  style={{ color: colors.foreground, fontSize: 15, fontWeight: '600' }}
                >
                  {plan ? `${plan.work * plan.intervals} мин` : '—'}
                </Text>
              </View>
            )}
            <Action
              label={launch ? 'Начать' : 'Сохранить'}
              testID="save-plan"
              disabled={plan === null || saving}
              onPress={() => void save()}
            />
          </View>
        </View>
      }
    >
      {title !== undefined && title.trim() !== '' && (
        <Text
          testID="plan-task"
          numberOfLines={2}
          style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}
        >
          {title}
        </Text>
      )}
      <Group title="Работа" rows={[row('work'), row('intervals')]} />
      {!single && (
        <>
          <Group
            title="Отдых"
            rows={[row('shortBreak'), row('longBreak'), row('longBreakAfter')]}
          />
          {title === undefined && cycle !== null && settings && (
            <View style={{ alignItems: 'flex-start' }}>
              <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}>
                Сейчас в цикле {Math.min(settings.cycle, cycle)} из {cycle} полных интервалов
              </Text>
              <CycleReset plan={{ ...before, longBreakAfter: cycle }} />
            </View>
          )}
          <Group
            title="Переходы"
            rows={[
              flag('autoBreak', 'Автоматически начинать отдых'),
              flag('autoNext', 'Автоматически начинать следующий интервал'),
            ]}
          />
        </>
      )}
    </Sheet>
  )
}

/** Rows on one surface under their name. */
function Group({ title, rows }: { title: string; rows: readonly ReactNode[] }) {
  const colors = useColors()
  return (
    <View style={{ gap: 6 }}>
      <Text
        accessibilityRole="header"
        style={{ color: colors['muted-foreground'], fontSize: 12, fontWeight: '600' }}
      >
        {title}
      </Text>
      <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: surfaceRadius }}>
        {rows.map((row, index) => (
          // The rows of a group stay in their order.
          <Fragment key={index}>
            {index > 0 && <View style={{ height: 1, backgroundColor: colors.border }} />}
            {row}
          </Fragment>
        ))}
      </View>
    </View>
  )
}

/** A number of the plan: its name with the unit, and the stepper beside it, or under it in large text. */
function CountRow({
  label,
  unit,
  text,
  limits,
  problem,
  testID,
  onChange,
}: {
  label: string
  unit?: string
  text: string
  limits: readonly [least: number, most: number]
  problem: string | null
  testID: string
  onChange: (text: string) => void
}) {
  const colors = useColors()
  const stacked = useWindowDimensions().fontScale > 1.3
  return (
    <View
      style={{
        minHeight: 52,
        flexDirection: stacked ? 'column' : 'row',
        alignItems: stacked ? 'flex-start' : 'center',
        gap: 6,
        paddingVertical: 3,
        paddingLeft: 10,
        paddingRight: 5,
      }}
    >
      <View style={stacked ? null : { flex: 1 }}>
        <Text
          style={{ color: colors.foreground, fontSize: typography.label.size, fontWeight: '600' }}
        >
          {label}
        </Text>
        {problem !== null ? (
          <Text accessibilityRole="alert" style={{ color: colors.destructive, fontSize: 12 }}>
            {problem}
          </Text>
        ) : (
          unit !== undefined && (
            <Text style={{ color: colors['muted-foreground'], fontSize: 12 }}>{unit}</Text>
          )
        )}
      </View>
      <Stepper label={label} text={text} limits={limits} testID={testID} onChange={onChange} />
    </View>
  )
}
