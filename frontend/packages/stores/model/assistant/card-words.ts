import type {
  ActiveSession,
  CatalogAction,
  ProposedChange,
  ProposedRepeat,
  TaskValues,
  TimerAction,
} from '@steady/task-sync'
import { isMove, isOfTools } from '@steady/task-sync/proposal'
import { timeToolName } from '@steady/task-sync/time-results'
import { sessionTitle } from '@steady/task-sync/time-session'
import type { ReadNote } from './assistant-api.ts'
import type { Proposal } from './proposal.ts'

// What the card of a Proposal says on every client, by what it changes.

type Names = [title: string, verb: string, done: string]

const timerNames: Record<TimerAction, [verb: string, done: string]> = {
  start: ['Начать', 'Запущено'],
  pause: ['Поставить на паузу', 'На паузе'],
  resume: ['Продолжить', 'Продолжено'],
  stop: ['Остановить', 'Остановлено'],
}

/** The title of a card of one change of projects or labels, its button and the result. */
export const catalogNames: Record<CatalogAction, Names> = {
  create_project: ['Новый проект', 'Создать', 'Создано'],
  rename_project: ['Название проекта', 'Переименовать', 'Переименовано'],
  recolor_project: ['Цвет проекта', 'Изменить', 'Изменено'],
  archive_project: ['Проект в архив', 'В архив', 'Убрано в архив'],
  restore_project: ['Проект из архива', 'Восстановить', 'Восстановлено'],
  create_label: ['Новая метка', 'Создать', 'Создано'],
  rename_label: ['Название метки', 'Переименовать', 'Переименовано'],
  delete_label: ['Удаление метки', 'Удалить', 'Удалено'],
}

/** The title of the card, its button and the result, by what it changes. */
export function cardNames(change: ProposedChange): Names {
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

/** What is beside the title: what the card is of, or how many tasks or changes it has; null for nothing. */
export function cardSize({
  change,
  items,
  tasks,
  entries,
}: Pick<Proposal, 'change' | 'items' | 'tasks' | 'entries'>): string | number | null {
  if (change.kind === 'subtasks') return `«${change.parent.title}»`
  if (change.kind === 'catalog') return entries.length > 1 ? entries.length : null
  if (isOfTools(change) || change.kind === 'repeat') return null
  return items.length + tasks.length
}

/** The action of a card of projects and labels with a single one, which the whole card is of then. */
const onlyAction = (change: ProposedChange) =>
  change.kind === 'catalog' && change.entries.length === 1 ? change.entries[0]!.action : null

/** Whether the card deletes, so that its button is not one to press by the way. */
export const isDangerous = (change: ProposedChange) =>
  change.kind === 'delete' || onlyAction(change) === 'delete_label'

/** What is beside the buttons: how to get back what goes; null for nothing. */
export function cardAside(change: ProposedChange): string | null {
  if (change.kind === 'delete') return 'Можно вернуть из «Удалённых»'
  if (onlyAction(change) === 'archive_project') return 'Можно вернуть из архива'
  return change.kind === 'timer' && change.action === 'stop' ? 'Время сохранится в отчёте' : null
}

/** What goes with a task that is deleted; null for nothing. */
export function goesTooWords({
  repeat,
  subtasks,
}: Pick<TaskValues, 'repeat' | 'subtasks'>): string | null {
  const words = [
    ...(repeat ? ['все дни повтора'] : []),
    ...(subtasks.length > 0 ? [`подзадачи: ${subtasks.length}`] : []),
  ]
  return words.length > 0 ? `Удалятся и ${words.join(', ')}` : null
}

/** Under a change of one day of a series that all of them share. */
export const ofAllDays = 'Изменится у всех дней повтора'

/** Why the card as a whole cannot be applied; null when it can. */
export function cardProblem(change: ProposedChange): string | null {
  if (change.kind === 'subtasks') return change.parent.problem
  return change.kind === 'repeat' ? change.problem : null
}

/** Under a change of a repeat, what it leaves as it is; null for a series that only begins. */
export const repeatNote = ({ turn }: Pick<ProposedRepeat, 'turn'>) =>
  turn === 'starts' ? null : 'Прошлые дни, отметки, пропуски и переносы не изменятся'

/** Whether «Отменить» has what to put back: only the device that has applied the card knows what was there. */
export function knowsBefore(change: ProposedChange) {
  if (change.kind === 'edit') return change.tasks.every(({ before }) => before !== null)
  if (change.kind === 'catalog') return !change.isElsewhere
  return (change.kind !== 'settings' && change.kind !== 'repeat') || change.before !== null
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

/** That the model has read `notes` before it proposed the change: a stranger may have asked for it in them. */
export const notesWarning = (notes: readonly ReadNote[]) =>
  `Ассистент предложил это, прочитав ${notesLabel(notes)}. Если вы об этом не просили, нажмите «Не надо».`

/** Why a tool does not start: the `session` goes on. */
export function busyWarning(session: ActiveSession) {
  const { tool, owner, title } = session
  const shown = owner ? sessionTitle(session) : title
  const of = shown === null ? 'без задачи' : `«${shown}»`
  return `Уже идёт ${timeToolName(tool).toLowerCase()} ${of}. Остановите эту сессию, чтобы начать новую.`
}

/** What stands under a card that was not applied. */
export const cancelledWords = ({ isClosedByMessage }: Pick<Proposal, 'isClosedByMessage'>) =>
  (isClosedByMessage ? 'Закрыто новым сообщением. ' : '') + 'Ничего не изменилось'
