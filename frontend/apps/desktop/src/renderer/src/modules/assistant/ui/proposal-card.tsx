import { useEffect, useRef, useState } from 'react'
import { Check, CircleAlert, Trash2 } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { CardStatus, Proposal, ReadNote } from '@steady/stores/assistant'
import type { ProposedChange, TimerAction } from '@steady/task-sync'
import {
  canUndoTimer,
  isMove,
  isOfTools,
  reverseOf,
  timerProblem,
} from '@steady/task-sync/proposal'
import { timeToolName } from '@steady/task-sync/time-results'
import { sessionTitle } from '@steady/task-sync/time-session'
import { useSpace } from '@/modules/space'
import { Button } from '@/shared/ui/button'
import { useAssistant } from '../model/assistant-context'
import { catalogNames, ProposedCatalogRows, useTakenNames } from './proposed-catalog'
import { ProposedSubtasks, ProposedTaskRows } from './proposed-edits'
import { RepeatBody } from './proposed-repeat'
import { ProposedTasks } from './proposed-tasks'
import { SettingsBody, TimerBody, type BusySession } from './proposed-tools'

const timerNames: Record<TimerAction, [verb: string, done: string]> = {
  start: ['Начать', 'Запущено'],
  pause: ['Поставить на паузу', 'На паузе'],
  resume: ['Продолжить', 'Продолжено'],
  stop: ['Остановить', 'Остановлено'],
}

/** The title of the card, its button and the result, by what it changes. */
function namesOf(change: ProposedChange): [title: string, verb: string, done: string] {
  if (change.kind === 'timer') return [timeToolName(change.tool), ...timerNames[change.action]]
  if (change.kind === 'settings') return ['Настройки', 'Изменить', 'Изменено']
  if (change.kind === 'delete') return ['Удаление', 'Удалить', 'Удалено']
  if (change.kind === 'catalog') {
    const [entry, ...others] = change.entries
    return others.length === 0 && entry
      ? catalogNames[entry.action]
      : ['Проекты и метки', 'Применить', 'Применено']
  }
  if (change.kind === 'repeat')
    return change.turn === 'ends'
      ? ['Конец повтора', 'Закончить', 'Закончено']
      : ['Повтор', 'Изменить', 'Изменено']
  if (change.kind === 'subtasks') return ['Подзадачи', 'Добавить', 'Добавлено']
  if (change.kind === 'edit')
    return isMove(change)
      ? ['Перенос', 'Перенести', 'Перенесено']
      : ['Изменения', 'Изменить', 'Изменено']
  return ['Новые задачи', 'Добавить', 'Добавлено']
}

/** The action of a card of projects and labels with a single one, which the whole card is of then. */
const onlyAction = (change: ProposedChange) =>
  change.kind === 'catalog' && change.entries.length === 1 ? change.entries[0]!.action : null

/** What is beside the title: what the card is of, or how many tasks or changes it has. */
function sizeOf({ change, items, tasks, entries }: Proposal): string | number | null {
  if (change.kind === 'subtasks') return `«${change.parent.title}»`
  if (change.kind === 'catalog') return entries.length > 1 ? entries.length : null
  if (isOfTools(change) || change.kind === 'repeat') return null
  return items.length + tasks.length
}

/** The most names of notes the warning tells. */
const mostNotes = 3
/** «заметку «Курс»», «заметки «Курс» и «Дача»», «заметки «Курс», «Дача», «Врач» и ещё 2». */
function notesLabel(notes: readonly ReadNote[]) {
  const named = notes.slice(0, mostNotes).map(({ title }) => `«${title}»`)
  const more = notes.length - named.length
  if (notes.length === 1) return 'заметку ' + named[0]
  const last = more > 0 ? `ещё ${more}` : named.pop()
  return `заметки ${named.join(', ')} и ${last}`
}

/** Whether «Отменить» has what to put back: only the device that has applied the card knows what was there. */
function knowsBefore(change: ProposedChange) {
  if (change.kind === 'edit') return change.tasks.every(({ before }) => before !== null)
  if (change.kind === 'catalog') return !change.isElsewhere
  return (change.kind !== 'settings' && change.kind !== 'repeat') || change.before !== null
}

type Standing = {
  status: CardStatus
  /** Why the card is out of date; null for any other status. */
  staleness: string | null
  /** What a start waits for. */
  busy: (BusySession & { hasTask: boolean }) | null
  canUndo: boolean
}

/**
 * How the card stands now. One of a time tool goes by the session of this Mac, which may end or stop by itself. The
 * window hears of a decision and of the session it changes apart, in either order: until the next change of the
 * session the card goes by its decision alone.
 */
function useStanding({ change, status, staleness, isDeciding }: Proposal): Standing {
  const { focus } = useSpace()
  /** The session as it was when the last decision came; undefined before any. */
  const [decidedAt, setDecidedAt] = useState<typeof focus.session | undefined>(undefined)
  if (isDeciding && decidedAt !== focus.session) setDecidedAt(focus.session)
  const canUndo = knowsBefore(change)
  const standing = { status, staleness, busy: null, canUndo }
  if (change.kind !== 'timer') return standing
  if (isDeciding || !focus.isKnown || decidedAt === focus.session)
    return { ...standing, canUndo: reverseOf(change.action) !== null }
  const session = focus.session?.data ?? null
  if (status === 'applied') return { ...standing, canUndo: canUndoTimer(change, session) }
  if (status !== 'pending') return standing
  if (change.action === 'start') {
    const hasTask = session?.owner != null
    const title = session && (hasTask ? sessionTitle(session) : session.title)
    return { ...standing, busy: session && { tool: session.tool, title, hasTask } }
  }
  const problem = timerProblem(change, session)
  return problem === null ? standing : { ...standing, status: 'stale', staleness: problem }
}

type ProposalCardProps = {
  proposal: Proposal
  /** Without the consent it only shows what was proposed and decided. */
  isReadOnly: boolean
  /** Opens the task of the session. */
  onOpenSession: () => void
}

/** A change that the Assistant proposes: the person corrects it, applies or declines it, and takes that back. */
export const ProposalCard = observer(function ProposalCard({
  proposal,
  isReadOnly,
  onOpenSession,
}: ProposalCardProps) {
  const { change, chosen, notes, problem } = proposal
  const { desk } = useAssistant()
  const { staleness, busy, canUndo, ...now } = useStanding(proposal)
  // Nobody can decide about it now, so it changes nothing.
  const status = isReadOnly && proposal.isUndecided ? 'cancelled' : now.status
  const [title, verb, done] = namesOf(change)
  const size = sizeOf(proposal)
  const locked =
    change.kind === 'subtasks'
      ? change.parent.problem
      : change.kind === 'repeat'
        ? change.problem
        : null
  const taken = useTakenNames(proposal)
  const isDeletion = change.kind === 'delete'
  const action = onlyAction(change)
  const isDangerous = isDeletion || action === 'delete_label'
  const isTaken = proposal.entries.some(({ isChosen }, index) => isChosen && taken[index] !== null)
  const card = useRef<HTMLElement>(null)
  const isPressed = useRef(false)
  /** The pressed button goes away with the decision, and the focus would go with it. */
  const keepingFocus = (decide: () => void) => () => {
    isPressed.current = true
    decide()
  }
  /** As in the details, the deletion of the task of the session asks whether to stop it. */
  async function apply() {
    const deleted = change.kind === 'delete' ? proposal.tasks.filter((item) => item.isChosen) : []
    const stopSession = await desk?.stopsSession(
      deleted.map(({ task: { task, parent } }) => ({ taskId: task, isSubtask: parent !== null })),
    )
    if (stopSession === null) return
    keepingFocus(() => proposal.apply({ stopSession: stopSession ?? false }))()
  }
  useEffect(() => {
    if (isPressed.current) card.current?.focus({ preventScroll: true })
    isPressed.current = false
  }, [status])
  return (
    <section
      ref={card}
      tabIndex={-1}
      className="assistant-card"
      data-status={status}
      aria-label={title}
    >
      <header>
        {isDangerous && <Trash2 aria-hidden />}
        <b>{title}</b>
        {size !== null && <small>{size}</small>}
      </header>
      {status === 'pending' && notes.length > 0 && (
        <p className="assistant-warning">
          <CircleAlert aria-hidden />
          <span>
            Ассистент предложил это, прочитав {notesLabel(notes)}. Если вы об этом не просили,
            нажмите «Не надо».
          </span>
        </p>
      )}
      {change.kind === 'catalog' && (
        <ul>
          <ProposedCatalogRows proposal={proposal} status={status} taken={taken} />
        </ul>
      )}
      {change.kind === 'repeat' && <RepeatBody change={change} />}
      {size !== null && change.kind !== 'catalog' && (
        <ul>
          {change.kind === 'create' && <ProposedTasks proposal={proposal} status={status} />}
          {change.kind === 'subtasks' && <ProposedSubtasks proposal={proposal} status={status} />}
          {(change.kind === 'edit' || isDeletion) && (
            <ProposedTaskRows proposal={proposal} status={status} />
          )}
        </ul>
      )}
      {status === 'pending' && locked && (
        <p role="alert" className="assistant-card-problem">
          <CircleAlert aria-hidden />
          {locked}
        </p>
      )}
      {change.kind === 'timer' && (
        <TimerBody timer={change} busy={status === 'pending' ? busy : null} />
      )}
      {change.kind === 'settings' && <SettingsBody settings={change} />}
      {problem && (status !== 'stale' || proposal.staleness !== null) && (
        <p role="alert" className="assistant-card-problem">
          <CircleAlert aria-hidden />
          {problem}
        </p>
      )}
      {status === 'pending' && (
        <footer>
          {!busy && (
            <Button
              type="button"
              size="sm"
              variant={isDangerous ? 'destructive' : 'default'}
              disabled={!proposal.canApply || isTaken}
              onClick={isDeletion ? () => void apply() : keepingFocus(proposal.apply)}
            >
              {verb + (chosen.length > 1 ? ' ' + chosen.length : '')}
            </Button>
          )}
          {busy?.hasTask && (
            <Button type="button" size="sm" variant="secondary" onClick={onOpenSession}>
              К текущей задаче
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={keepingFocus(proposal.decline)}>
            Не надо
          </Button>
          {isDeletion && <small>Можно вернуть из «Удалённых»</small>}
          {action === 'archive_project' && <small>Можно вернуть из архива</small>}
          {change.kind === 'timer' && change.action === 'stop' && (
            <small>Время сохранится в отчёте</small>
          )}
        </footer>
      )}
      {status === 'applied' && (
        <footer className="assistant-card-done">
          <Check aria-hidden />
          {size === null ? done : `${done}: ${proposal.appliedCount}`}
          {!isReadOnly && canUndo && (
            <Button type="button" size="sm" variant="ghost" onClick={keepingFocus(proposal.undo)}>
              Отменить
            </Button>
          )}
        </footer>
      )}
      {status === 'stale' && (
        <footer className="assistant-card-stale">
          <CircleAlert aria-hidden />
          <span>{staleness}</span>
          {proposal.staleness !== null && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={keepingFocus(proposal.refresh)}
            >
              Обновить
            </Button>
          )}
        </footer>
      )}
      {status === 'cancelled' && (
        <footer className="assistant-card-cancelled">
          {proposal.isClosedByMessage && 'Закрыто новым сообщением. '}Ничего не изменилось
        </footer>
      )}
    </section>
  )
})
