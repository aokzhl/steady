import {
  canAdjust,
  sessionActions,
  sessionStatus,
  type ActiveSession,
  type SessionAction,
} from '@steady/task-sync/time-session'

/** What the panel shows of a session; the time goes by itself. */
export type PanelView = {
  /** The task the subtask belongs to. */
  parent: string | null
  title: string
  /** What the session is at, with an icon of its own: it is never told by a colour alone. */
  stage: { icon: 'work' | 'break' | 'stopwatch' | 'pause'; text: string }
  /** What there is to do, the main action first; «Стоп» is the last one. */
  actions: readonly SessionAction[]
  /** Whether what is left can be changed: here only while the work goes on. */
  adjusts: boolean
  /** Whether the session waits to be written: then «Повторить сохранение» is in the place of the actions. */
  unsaved: boolean
}

/** What the ear on the left of the notch says; the time is on the right. */
export function earStatus(session: Pick<ActiveSession, 'running' | 'pomodoro'>): {
  icon: PanelView['stage']['icon']
  text: string
} {
  const { running, pomodoro } = session
  if (!running && !pomodoro?.waiting) return { icon: 'pause', text: 'Пауза' }
  if (!pomodoro) return { icon: 'stopwatch', text: 'Секундомер' }
  return pomodoro.stage === 'work'
    ? { icon: 'work', text: 'Работа' }
    : { icon: 'break', text: 'Отдых' }
}

type Shown = Pick<ActiveSession, 'title' | 'parent' | 'running' | 'pomodoro' | 'unsaved'>

export function panelView(session: Shown): PanelView {
  const { title, parent, running, pomodoro } = session
  const unsaved = session.unsaved === true
  const status = sessionStatus(session)
  // A stage that waits to begin is not a pause.
  const isPaused = !running && !pomodoro?.waiting
  const icon = !pomodoro ? 'stopwatch' : pomodoro.stage === 'work' ? 'work' : 'break'
  return {
    parent: parent?.title ?? null,
    title: title ?? 'Без задачи',
    stage: isPaused ? { icon: 'pause', text: 'Пауза · ' + status } : { icon, text: status },
    actions: unsaved ? ['stop'] : sessionActions(session),
    adjusts: running && canAdjust(session),
    unsaved,
  }
}
