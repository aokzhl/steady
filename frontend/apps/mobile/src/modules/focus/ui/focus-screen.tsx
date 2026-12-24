import type { PomodoroPlan, SessionTool, ViewState } from '@steady/task-sync'
import { sessionTitle } from '@steady/task-sync/time-session'
import { firstView } from '@steady/task-sync/view-state'
import Play from 'lucide-react-native/icons/play'
import Settings2 from 'lucide-react-native/icons/settings-2'
import { useEffect, useState, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { useLastPlace } from '@/modules/task-space'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { Appear } from '@/shared/ui/appear'
import { ScreenContent, ScreenHeading } from '@/shared/ui/screen'
import { Select } from '@/shared/ui/select'
import { useColors } from '@/shared/ui/theme'
import { useOpenTasksToStart } from '../model/open-tasks'
import { startProblem, useStartSession, type ShownSession } from '../model/session'
import { planOfNext, useSavePlan, useTaskPlan, type TaskPlan } from '../model/task-plan'
import { CycleReset } from './cycle-reset'
import { IdleDial, SessionDial } from './dial'
import { FocusDay } from './focus-day'
import { useFocus } from './focus-provider'
import { PlanSheet } from './plan-sheet'
import { SessionActions } from './session-actions'
import { TimeAdjustment } from './time-adjustment'
import { ToolTabs } from './tool-tabs'

type Place = Pick<ViewState, 'focusTool'>
const placeOf = ({ focusTool }: ViewState): Place => ({ focusTool })
const first = placeOf(firstView)

/**
 * «Фокус»: starts a tool for a task or without one, shows the session of the space and what the tools
 * counted. `space` is null while there are no tasks to show, which `children` tells about; `covered` is how
 * high the bar of the modules stands over it.
 */
export function FocusScreen({
  space,
  today,
  covered,
  onTimeline,
  children,
}: {
  space: { owner: string; opening: number; retry: () => void } | null
  today: string
  covered: number
  /** Opens «Хронология» of today. */
  onTimeline: () => void
  children?: ReactNode
}) {
  return (
    <ScreenContent covered={covered}>
      <ScreenHeading title="Фокус" centred />
      {children}
      {space && <Focus key={space.owner} {...space} today={today} onTimeline={onTimeline} />}
    </ScreenContent>
  )
}

function Focus({
  owner,
  opening,
  retry,
  today,
  onTimeline,
}: {
  owner: string
  opening: number
  retry: () => void
  today: string
  onTimeline: () => void
}) {
  const { session } = useFocus()
  const { place, keep, restore } = useLastPlace(owner, placeOf, first)
  // The file could not be read before it was opened anew.
  useEffect(() => void restore(), [restore, opening])
  if (place === null) return null
  return (
    <>
      <View style={{ alignItems: 'center', gap: 15, paddingBottom: 6 }}>
        <ToolTabs
          value={session?.tool ?? place.focusTool}
          locked={session !== null}
          onChange={(focusTool) => keep({ focusTool })}
        />
        {session ? (
          <Running session={session} />
        ) : (
          <Start tool={place.focusTool} today={today} opening={opening} onRetry={retry} />
        )}
      </View>
      <FocusDay
        owner={owner}
        today={today}
        opening={opening}
        onTimeline={onTimeline}
        onRetry={retry}
      />
    </>
  )
}

/** What stands under the dial: it changes as the session starts and ends, and the dial stays. */
const under = { width: '100%', alignItems: 'center', gap: 15 } as const

function Running({ session }: { session: ShownSession }) {
  const colors = useColors()
  const { pomodoro } = session
  return (
    <>
      <SessionDial session={session} width={244} />
      <Appear style={under}>
        <TimeAdjustment session={session} />
        {pomodoro?.stage === 'work' && pomodoro.plan.intervals > 1 && (
          <CycleReset plan={pomodoro.plan} />
        )}
        <Text
          testID="focus-owner"
          numberOfLines={2}
          style={{ maxWidth: 330, textAlign: 'center', color: colors.foreground, fontSize: 15 }}
        >
          {sessionTitle(session)}
        </Text>
        <SessionActions session={session} />
      </Appear>
    </>
  )
}

function Start({
  tool,
  today,
  opening,
  onRetry,
}: {
  tool: SessionTool
  today: string
  opening: number
  /** Opens the file anew. */
  onRetry: () => void
}) {
  const { owner, known, settings, settingsFailed } = useFocus()
  const tasks = useOpenTasksToStart(owner, today, opening)
  const [chosen, setChosen] = useState<string | null>(null)
  const start = useStartSession(owner)
  // A task that was done or deleted meanwhile is not there any more.
  const task = tasks.find(({ occurrence }) => occurrence === chosen) ?? null
  const ofTask = useTaskPlan(owner, task?.occurrence ?? null, opening).task ?? null
  /** Null until it is known: another one is never shown or offered in its place. */
  const plan = task !== null && ofTask === null ? null : planOfNext(ofTask, settings?.plan ?? null)
  const save = useSavePlan(owner)
  /** The settings as they were opened, of the task or the general ones, whatever becomes of them meanwhile. */
  const [editing, setEditing] = useState<{ plan: PomodoroPlan; task: TaskPlan | null } | null>(null)
  return (
    <>
      <IdleDial tool={tool} plan={plan} />
      <Appear style={under}>
        {tool === 'pomodoro' && plan && plan.intervals > 1 && <CycleReset plan={plan} />}
        {tool === 'pomodoro' && settingsFailed && (
          <View style={{ alignItems: 'center', gap: 8 }}>
            <Alert>Не удалось прочитать параметры помодоро. Повторите попытку.</Alert>
            <Action
              label="Повторить"
              variant="secondary"
              centered
              testID="retry-settings"
              onPress={onRetry}
            />
          </View>
        )}
        <View style={{ width: '100%', maxWidth: 260 }}>
          <Select
            label="Задача для фокуса"
            hint="Открывает список задач"
            value={task?.occurrence ?? null}
            valueText={task?.title ?? 'Без задачи'}
            choices={[
              { value: null, label: 'Без задачи' },
              ...tasks.map(({ occurrence, title }) => ({ value: occurrence, label: title })),
            ]}
            testID="focus-task"
            onChange={setChosen}
          />
        </View>
        {start.isError && <Alert>{startProblem(start)}</Alert>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
          <Action
            label="Начать"
            icon={Play}
            centered
            testID="start-session"
            disabled={!known || start.isPending}
            onPress={() => start.mutate({ tool, occurrence: task?.occurrence ?? null })}
          />
          {tool === 'pomodoro' && (
            <Action
              label="Параметры"
              accessibilityLabel="Параметры помодоро"
              icon={Settings2}
              variant="secondary"
              centered
              testID="edit-settings"
              disabled={!known || plan === null || settingsFailed}
              onPress={() => plan && setEditing({ plan, task: ofTask })}
            />
          )}
        </View>
      </Appear>
      {editing && (
        <PlanSheet
          plan={editing.plan}
          {...(editing.task ? { title: editing.task.title } : {})}
          onSave={(next) => save.mutateAsync({ task: editing.task, plan: next })}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}
