import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, Clock3, Play, Settings2, Timer } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { Occurrence, SpaceStore } from '@steady/stores'
import { effectivePlan } from '@steady/task-sync/pomodoro'
import { clockText, planLabel, sessionStatus, sessionTitle } from '@steady/task-sync/time-session'
import type { PomodoroPlan, SessionTool } from '@/shared/api'
import { useComputed } from '@/shared/lib/computed'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { Swap } from '@/shared/ui/motion'
import { Segments } from '@/shared/ui/segments'
import { useFocusDay } from '../model/focus-day'
import { useTaskPlan } from '../model/task-plan'
import { CycleReset } from './cycle-reset'
import { FocusDayCards } from './focus-day-cards'
import { GeneralPlanDialog } from './general-plan'
import { PlanDialog } from './plan-dialog'
import { SaveError, SessionActions } from './session-actions'
import { SessionTime } from './session-time'
import { TimeAdjustment } from './time-adjustment'

type FocusWorkspaceProps = {
  /** The session of the window, the one of the shelf, and the open tasks to choose from. */
  stores: SpaceStore
  scope: string
  /** A new opening of the space reads the day anew. */
  opening: number
  today: string
  /** The tool the user left the module at. */
  tool: SessionTool
  onTool: (tool: SessionTool) => void
  /** Starts a tool for a task, or without one with null. */
  onStart: (tool: SessionTool, occurrence: string | null) => Promise<void>
  /** Counts the requests to take the focus, as after the session has ended. */
  focusRequest: number
  onStopped: () => void
  /** Tells what did not work. */
  onProblem: (problem: string) => void
  /** Opens «Хронология» of today. */
  onTimeline: () => void
  /** Opens the space anew after it could not be read. */
  onRetry: () => void
}

const tools: readonly { value: SessionTool; name: string; Icon: typeof Timer }[] = [
  { value: 'pomodoro', name: 'Помодоро', Icon: Timer },
  { value: 'stopwatch', name: 'Секундомер', Icon: Clock3 },
]

/** «Фокус»: a tool to start with a task or without one, or the session that goes on, and the day. */
export const FocusWorkspace = (props: FocusWorkspaceProps) => {
  const { scope, opening, today, onTimeline, onRetry } = props
  return (
    <>
      <FocusCard {...props} />
      <FocusDay {...{ scope, opening, today, onTimeline, onRetry }} />
    </>
  )
}

const FocusDay = ({
  scope,
  opening,
  ...cards
}: Pick<FocusWorkspaceProps, 'scope' | 'opening' | 'today' | 'onTimeline' | 'onRetry'>) => (
  <FocusDayCards {...useFocusDay({ scope, opening }, cards.today)} {...cards} />
)

/** The occurrences to start a tool for: a done task with an open subtask is in the list, but not here. */
function openTasks({ tasks, request }: SpaceStore): Occurrence[] {
  // The rows of the list that was left are not all of them.
  if (!tasks.rows || !tasks.hasRowsOf(request) || tasks.isNarrowing(request)) return []
  return tasks.rows.flatMap(({ id }) => {
    const own = tasks.occurrence(id)
    return own && !own.completed && !own.skipped ? [own] : []
  })
}

const FocusCard = observer(function FocusCard({
  stores,
  scope,
  opening,
  tool,
  onTool,
  onStart,
  focusRequest,
  onStopped,
  onProblem,
}: FocusWorkspaceProps) {
  const { focus } = stores
  const { session, settings } = focus
  const [chosen, setChosen] = useState<string | null>(null)
  // One that is done or deleted meanwhile is not started.
  const task = useComputed(
    () => openTasks(stores).find(({ id }) => id === chosen) ?? null,
    [stores, chosen],
  )
  const taskPlan = useTaskPlan({ scope, opening }, task?.id ?? null)
  /** What «Параметры» was opened for: the general settings, or the ones of a task as it was then. */
  const [configuring, setConfiguring] = useState<
    'general' | { plan: PomodoroPlan; task: string; title: string; revision: number } | null
  >(null)
  const start = useRef<HTMLButtonElement>(null)
  const handledFocus = useRef(focusRequest)
  useLayoutEffect(() => {
    // The session that ended goes a moment after the command: then «Начать» is there.
    if (handledFocus.current === focusRequest || session) return
    handledFocus.current = focusRequest
    start.current?.focus({ preventScroll: true })
  }, [focusRequest, session])
  const [starting, setStarting] = useState(false)

  const active = session?.data ?? null
  const current = active?.tool ?? tool
  /** What the session goes by, or the next pomodoro of the chosen task; null until it is read. */
  const next =
    settings && (task ? taskPlan && effectivePlan(taskPlan, settings.plan) : settings.plan)
  const plan = active?.pomodoro?.plan ?? next
  const atWork = !active || active.pomodoro?.stage === 'work'
  const status = active
    ? sessionStatus(active)
    : current === 'pomodoro'
      ? plan && planLabel(plan)
      : 'Учёт активного времени'
  return (
    <div className="focus-card">
      <Segments
        label="Инструмент времени"
        options={tools}
        value={current}
        onChange={onTool}
        disabled={session !== null}
      />
      <Swap of={current + (session ? ' on' : '')} className="focus-body">
        {session ? (
          <div className="focus-dial">
            <SessionTime session={session} className="focus-clock" />
            <TimeAdjustment session={session} />
          </div>
        ) : (
          <span className="focus-clock">
            {/* The place stays while the settings are read. */}
            {current === 'stopwatch'
              ? clockText(0)
              : plan
                ? clockText(plan.work * 60_000)
                : '\u00a0'}
          </span>
        )}
        <p className="focus-status">{status ?? '\u00a0'}</p>
        {current === 'pomodoro' && atWork && plan && plan.intervals > 1 && settings && (
          <CycleReset focus={focus} cycle={settings.cycle} plan={plan} onProblem={onProblem} />
        )}
        {session && <SaveError session={session} />}
        {session ? (
          <>
            <p className="focus-task-name" title={sessionTitle(session.data)}>
              {sessionTitle(session.data)}
            </p>
            <SessionActions session={session} onStopped={onStopped} />
          </>
        ) : (
          <>
            <TaskChoice stores={stores} chosen={task} onChange={setChosen} />
            <div className="focus-actions">
              <Button
                ref={start}
                type="button"
                aria-disabled={starting || undefined}
                onClick={async () => {
                  if (starting) return
                  setStarting(true)
                  await onStart(tool, task?.id ?? null)
                  setStarting(false)
                }}
              >
                <Play />
                Начать
              </Button>
              {current === 'pomodoro' && (
                <Button
                  type="button"
                  variant="secondary"
                  // They are being read.
                  aria-disabled={next ? undefined : true}
                  onClick={() =>
                    next &&
                    setConfiguring(
                      task && taskPlan
                        ? {
                            ...{ plan: next, title: task.task.title },
                            ...{ task: taskPlan.task, revision: taskPlan.revision },
                          }
                        : 'general',
                    )
                  }
                >
                  <Settings2 />
                  Параметры
                </Button>
              )}
            </div>
            {configuring === 'general' && settings && (
              <GeneralPlanDialog
                focus={focus}
                settings={settings}
                onProblem={onProblem}
                onClose={() => setConfiguring(null)}
              />
            )}
            {configuring && configuring !== 'general' && (
              <PlanDialog
                plan={configuring.plan}
                title={configuring.title}
                onSave={(chosen) =>
                  focus.saveTaskPlan(configuring.task, chosen, configuring.revision)
                }
                onClose={() => setConfiguring(null)}
              />
            )}
          </>
        )}
      </Swap>
    </div>
  )
})

/** Radix menus take only strings for the values of their items. */
const free = 'free'

type TaskChoiceProps = {
  stores: SpaceStore
  chosen: Occurrence | null
  onChange: (occurrence: string | null) => void
}

const TaskChoice = observer(function TaskChoice({ stores, chosen, onChange }: TaskChoiceProps) {
  const name = chosen?.task.title ?? 'Без задачи'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="focus-task"
          aria-label={'Задача для фокуса: ' + name}
        >
          <span>{name}</span>
          <ChevronDown aria-hidden className="ml-auto opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-(--radix-dropdown-menu-content-available-height) w-(--radix-dropdown-menu-trigger-width) overflow-y-auto"
      >
        <DropdownMenuRadioGroup
          value={chosen?.id ?? free}
          onValueChange={(next) => onChange(next === free ? null : next)}
        >
          <DropdownMenuRadioItem mark="check" value={free}>
            Без задачи
          </DropdownMenuRadioItem>
          <TaskOptions stores={stores} />
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
})

/** The open tasks in the order of «Все задачи»; a closed menu does not follow them. */
const TaskOptions = observer(function TaskOptions({ stores }: Pick<TaskChoiceProps, 'stores'>) {
  return openTasks(stores).map(({ id, task }) => (
    <DropdownMenuRadioItem key={id} mark="check" value={id}>
      <span className="truncate">{task.title}</span>
    </DropdownMenuRadioItem>
  ))
})
