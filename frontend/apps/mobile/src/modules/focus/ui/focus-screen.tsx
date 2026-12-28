import type { Session } from '@steady/stores'
import type { PomodoroPlan, SessionTool } from '@steady/task-sync'
import { sessionTitle } from '@steady/task-sync/time-session'
import { firstView } from '@steady/task-sync/view-state'
import Play from 'lucide-react-native/icons/play'
import Settings2 from 'lucide-react-native/icons/settings-2'
import { observer } from 'mobx-react-lite'
import { useState, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { useCommand } from '@/shared/lib/use-command'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { Appear } from '@/shared/ui/appear'
import { ScreenContent, ScreenHeading } from '@/shared/ui/screen'
import { Select } from '@/shared/ui/select'
import { useColors } from '@/shared/ui/theme'
import type { FocusSpace } from '../model/open-focus'
import { useOpenTasksToStart } from '../model/open-tasks'
import { assertDone, planOfNext, useTaskPlan, type TaskPlan } from '../model/task-plan'
import { CycleReset } from './cycle-reset'
import { IdleDial, SessionDial } from './dial'
import { FocusDay } from './focus-day'
import { useFocus } from './focus-provider'
import { PlanSheet } from './plan-sheet'
import { SessionActions } from './session-actions'
import { TimeAdjustment } from './time-adjustment'
import { ToolTabs } from './tool-tabs'

/**
 * «Фокус»: starts a tool for a task or without one, shows the session of the space and what the tools
 * counted. Without a space there are no tasks to show, which `children` tells about; `covered` is how high
 * the bar of the modules stands over it.
 */
export const FocusScreen = ({
  covered,
  onTimeline,
  children,
}: {
  covered: number
  /** Opens «Хронология» of today. */
  onTimeline: () => void
  children?: ReactNode
}) => {
  const { space } = useFocus()
  return (
    <ScreenContent covered={covered}>
      <ScreenHeading title="Фокус" centred />
      {children}
      {space && (
        <>
          <Tool space={space} />
          <Day space={space} onTimeline={onTimeline} />
        </>
      )}
    </ScreenContent>
  )
}

/** The session, or what to start. */
const Tool = observer(function Tool({ space }: { space: FocusSpace }) {
  const { focus, place } = space.stores
  const { session } = focus
  const { focusTool } = place.view ?? firstView
  return (
    <View style={{ alignItems: 'center', gap: 15, paddingBottom: 6 }}>
      <ToolTabs
        value={session?.data.tool ?? focusTool}
        locked={session !== null}
        onChange={place.chooseTool}
      />
      {session ? <Running session={session} /> : <Start space={space} tool={focusTool} />}
    </View>
  )
})

const Day = observer(function Day({
  space,
  onTimeline,
}: {
  space: FocusSpace
  onTimeline: () => void
}) {
  const { owner, opening, stores } = space
  return (
    <FocusDay
      owner={owner}
      today={stores.today}
      opening={opening}
      onTimeline={onTimeline}
      onRetry={() => void space.retry()}
    />
  )
})

/** What stands under the dial: it changes as the session starts and ends, and the dial stays. */
const under = { width: '100%', alignItems: 'center', gap: 15 } as const

const Running = ({ session }: { session: Session }) => {
  const colors = useColors()
  const { pomodoro } = session.data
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
          {sessionTitle(session.data)}
        </Text>
        <SessionActions session={session} />
      </Appear>
    </>
  )
}

const Start = observer(function Start({ space, tool }: { space: FocusSpace; tool: SessionTool }) {
  const { owner, opening, stores } = space
  const { focus, today } = stores
  const { isKnown, settings, areSettingsUnreadable } = focus
  const tasks = useOpenTasksToStart(owner, today, opening)
  const [chosen, setChosen] = useState<string | null>(null)
  /** Why the tool did not start; null once it runs. */
  const start = useCommand((occurrence: string | null) => focus.start(tool, occurrence))
  // A task that was done or deleted meanwhile is not there any more.
  const task = tasks.find(({ occurrence }) => occurrence === chosen) ?? null
  const ofTask = useTaskPlan(owner, task?.occurrence ?? null, opening).task ?? null
  /** Null until it is known: another one is never shown or offered in its place. */
  const plan = task !== null && ofTask === null ? null : planOfNext(ofTask, settings?.plan ?? null)
  /** The settings as they were opened, of the task or the general ones, whatever becomes of them meanwhile. */
  const [editing, setEditing] = useState<{ plan: PomodoroPlan; task: TaskPlan | null } | null>(null)
  return (
    <>
      <IdleDial tool={tool} plan={plan} />
      <Appear style={under}>
        {tool === 'pomodoro' && plan && plan.intervals > 1 && <CycleReset plan={plan} />}
        {tool === 'pomodoro' && areSettingsUnreadable && (
          <View style={{ alignItems: 'center', gap: 8 }}>
            <Alert>Не удалось прочитать параметры помодоро. Повторите попытку.</Alert>
            <Action
              label="Повторить"
              variant="secondary"
              centered
              testID="retry-settings"
              onPress={() => void space.retry()}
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
        {start.result && <Alert>{start.result}</Alert>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
          <Action
            label="Начать"
            icon={Play}
            centered
            testID="start-session"
            disabled={!isKnown || start.isRunning}
            onPress={() => void start.run(task?.occurrence ?? null)}
          />
          {tool === 'pomodoro' && (
            <Action
              label="Параметры"
              accessibilityLabel="Параметры помодоро"
              icon={Settings2}
              variant="secondary"
              centered
              testID="edit-settings"
              disabled={!isKnown || plan === null || areSettingsUnreadable}
              onPress={() => plan && setEditing({ plan, task: ofTask })}
            />
          )}
        </View>
      </Appear>
      {editing && (
        <PlanSheet
          plan={editing.plan}
          {...(editing.task ? { title: editing.task.title } : {})}
          onSave={async (next) => {
            const { task } = editing
            assertDone(
              await (task
                ? focus.saveTaskPlan(task.taskId, next, task.revision)
                : focus.savePlan(next)),
            )
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
})
