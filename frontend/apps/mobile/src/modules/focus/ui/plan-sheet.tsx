import type { PomodoroPlan } from '@steady/task-sync'
import { Fragment, useState, type ReactNode } from 'react'
import { Pressable, Switch, Text, useWindowDimensions, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { CheckboxSquare } from '@/shared/ui/checkbox'
import { Sheet } from '@/shared/ui/sheet'
import { countOf, Stepper } from '@/shared/ui/stepper'
import { spacing, surfaceRadius, touchTarget, typography, useColors } from '@/shared/ui/theme'
import { CycleReset } from './cycle-reset'
import { useFocus } from './focus-provider'

type Count = 'work' | 'intervals' | 'shortBreak' | 'longBreak' | 'longBreakAfter'

/** The most of each number; the least is 1 (`docs/design/steady-design-system.md`, «Фокус»). */
const most: Record<Count, number> = {
  work: 180,
  intervals: 99,
  shortBreak: 60,
  longBreak: 120,
  longBreakAfter: 12,
}
const counts = Object.keys(most) as Count[]
const ofWork: readonly Count[] = ['work', 'intervals']

const fields: Record<Count, { label: string; unit?: string }> = {
  work: { label: 'Рабочий интервал', unit: 'мин' },
  intervals: { label: 'Число интервалов' },
  shortBreak: { label: 'Короткий отдых', unit: 'мин' },
  longBreak: { label: 'Длинный отдых', unit: 'мин' },
  longBreakAfter: { label: 'Длинный отдых после', unit: 'полных интервалов' },
}

/** What is typed for a plan, valid or not. */
type Draft = Record<Count, string> & Pick<PomodoroPlan, 'autoBreak' | 'autoNext'>

const draftOf = (plan: PomodoroPlan): Draft => ({
  ...plan,
  ...(Object.fromEntries(counts.map((name) => [name, String(plan[name])])) as Record<
    Count,
    string
  >),
})

/**
 * The plan of a draft; null while a number on screen is not valid. The breaks of a single interval are not on
 * screen: they keep what is typed, or what they were.
 */
function planOf(draft: Draft, before: PomodoroPlan): PomodoroPlan | null {
  const single = countOf(draft.intervals, most.intervals) === 1
  const plan = { ...before, autoBreak: draft.autoBreak, autoNext: draft.autoNext }
  for (const name of counts) {
    const count = countOf(draft[name], most[name])
    if (count !== null) plan[name] = count
    else if (!single || ofWork.includes(name)) return null
  }
  return plan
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
  /** The task they are of; without it they are the general ones. */
  title?: string
  launch?: boolean
  /** Saves the plan or starts with it, `remember` for the task too; the sheet closes once it is done. */
  onSave: (plan: PomodoroPlan, remember: boolean) => Promise<unknown>
  onClose: () => void
}) {
  const colors = useColors()
  const { settings } = useFocus()
  const [draft, setDraft] = useState(() => draftOf(before))
  const [remember, setRemember] = useState(false)
  const [state, setState] = useState<'typing' | 'saving' | 'failed'>('typing')
  const plan = planOf(draft, before)
  const intervals = countOf(draft.intervals, most.intervals)
  const single = intervals === 1
  const cycle = countOf(draft.longBreakAfter, most.longBreakAfter)

  async function save() {
    if (plan === null || state === 'saving') return
    setState('saving')
    try {
      await onSave(plan, remember)
      onClose()
    } catch (error) {
      console.error('Steady pomodoro', error)
      setState('failed')
    }
  }
  const row = (name: Count) => (
    <CountRow
      {...fields[name]}
      text={draft[name]}
      most={most[name]}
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
          {state === 'failed' && (
            <Alert>
              {launch
                ? 'Не удалось запустить помодоро. Повторите попытку.'
                : 'Не удалось сохранить параметры. Повторите попытку.'}
            </Alert>
          )}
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
              <CheckboxSquare checked={remember} />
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
              disabled={plan === null || state === 'saving'}
              onPress={() => void save()}
            />
          </View>
        </View>
      }
    >
      {title !== undefined && (
        <Text
          testID="plan-task"
          numberOfLines={2}
          style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}
        >
          {title}
        </Text>
      )}
      <Group title="Работа" rows={ofWork.map(row)} />
      {!single && (
        <>
          <Group
            title="Отдых"
            rows={[row('shortBreak'), row('longBreak'), row('longBreakAfter')]}
          />
          {title === undefined && cycle !== null && (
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
  most,
  testID,
  onChange,
}: {
  label: string
  unit?: string
  text: string
  most: number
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
        {countOf(text, most) === null ? (
          <Text accessibilityRole="alert" style={{ color: colors.destructive, fontSize: 12 }}>
            От 1 до {most}
          </Text>
        ) : (
          unit !== undefined && (
            <Text style={{ color: colors['muted-foreground'], fontSize: 12 }}>{unit}</Text>
          )
        )}
      </View>
      <Stepper label={label} text={text} most={most} testID={testID} onChange={onChange} />
    </View>
  )
}
