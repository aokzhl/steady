import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, Clock3, Play, Settings2, Timer } from 'lucide-react'
import { effectivePlan } from '@steady/task-sync/pomodoro'
import { clockText, planLabel, sessionStatus, sessionTitle } from '@steady/task-sync/time-session'
import { savePomodoroPlan, type PomodoroPlan, type SessionTool } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { Segments } from '@/shared/ui/segments'
import { useFocusDay, usePomodoroSettings } from '../model/focus-day'
import type { FocusSession } from '../model/session'
import { useTaskPlan } from '../model/task-plan'
import { CycleReset } from './cycle-reset'
import { FocusDayCards } from './focus-day-cards'
import { PlanDialog } from './plan-dialog'
import { savePlan } from './plan-section'
import { SaveError, SessionActions } from './session-actions'
import { SessionTime } from './session-time'
import { TimeAdjustment } from './time-adjustment'

/** A task to work on, by its occurrence. */
export type FocusTask = { id: string; title: string }

type FocusWorkspaceProps = {
  scope: string
  /** A new opening of the space reads everything anew. */
  opening: number
  today: string
  /** The session of the window, the one of the shelf and of the tasks. */
  focus: FocusSession
  /** The open tasks to choose from. */
  tasks: readonly FocusTask[]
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
  /** Opens the space anew after it could not be read. */
  /** Opens «Хронология» of today. */
  onTimeline: () => void
  onRetry: () => void
}

const tools: readonly { value: SessionTool; name: string; Icon: typeof Timer }[] = [
  { value: 'pomodoro', name: 'Помодоро', Icon: Timer },
  { value: 'stopwatch', name: 'Секундомер', Icon: Clock3 },
]

/** «Фокус»: a tool to start with a task or without one, or the session that goes on, and the day. */
export function FocusWorkspace(props: FocusWorkspaceProps) {
  const { scope, opening, today, onTimeline, onRetry } = props
  const day = useFocusDay({ scope, opening }, today)
  return (
    <>
      <FocusCard {...props} />
      <FocusDayCards {...day} today={today} onTimeline={onTimeline} onRetry={onRetry} />
    </>
  )
}

function FocusCard({
  scope,
  opening,
  focus,
  tasks,
  tool,
  onTool,
  onStart,
  focusRequest,
  onStopped,
  onProblem,
}: FocusWorkspaceProps) {
  const { shown } = focus
  const settings = usePomodoroSettings({ scope, opening })
  const [chosen, setChosen] = useState<string | null>(null)
  // One that is done or deleted meanwhile is not started.
  const task = tasks.find(({ id }) => id === chosen) ?? null
  const taskPlan = useTaskPlan({ scope, opening }, task?.id ?? null)
  /** What «Параметры» was opened for, as it was then: of a task, or the general settings with null. */
  const [configuring, setConfiguring] = useState<{
    plan: PomodoroPlan
    task: { id: string; title: string; revision: number } | null
  } | null>(null)
  const start = useRef<HTMLButtonElement>(null)
  const handledFocus = useRef(focusRequest)
  useLayoutEffect(() => {
    // The session that ended goes a moment after the command: then «Начать» is there.
    if (handledFocus.current === focusRequest || shown) return
    handledFocus.current = focusRequest
    start.current?.focus({ preventScroll: true })
  }, [focusRequest, shown])
  const [starting, setStarting] = useState(false)

  const session = shown?.session ?? null
  const current = session?.tool ?? tool
  /** What the session goes by, or the next pomodoro of the chosen task; null until it is read. */
  const next =
    settings && (task ? taskPlan && effectivePlan(taskPlan, settings.plan) : settings.plan)
  const plan = session?.pomodoro?.plan ?? next
  const atWork = !session || session.pomodoro?.stage === 'work'
  const status = session
    ? sessionStatus(session)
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
      {shown ? (
        <div className="focus-dial">
          <SessionTime shown={shown} className="focus-clock" />
          <TimeAdjustment focus={focus} shown={shown} />
        </div>
      ) : (
        <span className="focus-clock">
          {/* The place stays while the settings are read. */}
          {current === 'stopwatch' ? clockText(0) : plan ? clockText(plan.work * 60_000) : '\u00a0'}
        </span>
      )}
      <p className="focus-status">{status ?? '\u00a0'}</p>
      {current === 'pomodoro' && atWork && plan && plan.intervals > 1 && settings && (
        <CycleReset scope={scope} cycle={settings.cycle} plan={plan} onProblem={onProblem} />
      )}
      {shown && <SaveError focus={focus} shown={shown} />}
      {shown ? (
        <>
          <p className="focus-task-name" title={sessionTitle(shown.session)}>
            {sessionTitle(shown.session)}
          </p>
          <SessionActions focus={focus} shown={shown} onStopped={onStopped} />
        </>
      ) : (
        <>
          <TaskChoice tasks={tasks} task={task} onChange={setChosen} />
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
                  setConfiguring({
                    plan: next,
                    task:
                      task && taskPlan
                        ? { id: taskPlan.task, title: task.title, revision: taskPlan.revision }
                        : null,
                  })
                }
              >
                <Settings2 />
                Параметры
              </Button>
            )}
          </div>
          {configuring && settings && (
            <PlanDialog
              plan={configuring.plan}
              title={configuring.task && configuring.task.title}
              cycle={
                !configuring.task && (
                  <div className="cycle-line">
                    <span>
                      Сейчас в цикле {Math.min(settings.cycle, settings.plan.longBreakAfter)} из{' '}
                      {settings.plan.longBreakAfter} полных интервалов
                    </span>
                    <CycleReset
                      scope={scope}
                      cycle={settings.cycle}
                      plan={settings.plan}
                      onProblem={onProblem}
                    />
                  </div>
                )
              }
              onSave={(chosen) =>
                configuring.task
                  ? savePlan(scope, configuring.task.id, chosen, configuring.task.revision)
                  : savePomodoroPlan(scope, chosen).then(
                      () => null,
                      () => 'Не удалось сохранить параметры помодоро. Повторите попытку.',
                    )
              }
              onClose={() => setConfiguring(null)}
            />
          )}
        </>
      )}
    </div>
  )
}

/** Radix menus take only strings for the values of their items. */
const free = 'free'

function TaskChoice({
  tasks,
  task,
  onChange,
}: {
  tasks: readonly FocusTask[]
  task: FocusTask | null
  onChange: (occurrence: string | null) => void
}) {
  const name = task?.title ?? 'Без задачи'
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
          value={task?.id ?? free}
          onValueChange={(chosen) => onChange(chosen === free ? null : chosen)}
        >
          <DropdownMenuRadioItem mark="check" value={free}>
            Без задачи
          </DropdownMenuRadioItem>
          {tasks.map(({ id, title }) => (
            <DropdownMenuRadioItem key={id} mark="check" value={id}>
              <span className="truncate">{title}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
