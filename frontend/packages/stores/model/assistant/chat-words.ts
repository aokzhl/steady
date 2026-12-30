import type { TaskListItem } from '@steady/task-sync'
import { pathLabel } from '@steady/task-sync/subtask'
import type { Seen } from './assistant-api.ts'
import type { AssistantChat, Blocked } from './assistant-chat.ts'
import { functionWords } from './function-words.ts'
import { limitReason } from './limit-reason.ts'

/** While it writes, the words tell so themselves. */
const activities = {
  thinking: 'Думаю…',
  writing: null,
  reconnecting: 'Восстанавливаю связь…',
  stopping: 'Останавливаю…',
} as const

/** What the Assistant does now; null while it does nothing or writes. */
export const doingWords = ({ activity, calling }: Pick<AssistantChat, 'activity' | 'calling'>) =>
  activity && (functionWords(calling) ?? activities[activity])

const reasons: Record<Exclude<Blocked, 'limit'>, string> = {
  offline: 'Нет сети. Ассистент ответит, когда она появится, задачи работают как обычно.',
  unreachable: 'Ассистент пока не отвечает. Задачи работают как обычно.',
  signIn: 'Сессия завершилась. Войдите снова, чтобы продолжить разговор.',
}

/** Why no message can be sent; null when one can. */
export function blockedReason({ blocked, limit }: Pick<AssistantChat, 'blocked' | 'limit'>) {
  if (blocked === null) return null
  return blocked === 'limit' ? limitReason(limit!, new Date()) : reasons[blocked]
}

/** What the Assistant sees of the screen. */
export const seenWords = ({ kind, name }: Seen) =>
  `Вижу: ${kind === 'task' ? `задача «${name}»` : name}`

/** Whose note a card quotes, or that the task has none. */
export function foundNoteWords(task: TaskListItem, isQuoted: boolean) {
  const [what, bare] = task.parent
    ? ['подзадачи', 'Подзадача без заметки']
    : ['задачи', 'Задача без заметки']
  const deleted = task.deletedAt === null ? '' : 'удалённой '
  return isQuoted ? `Заметка ${deleted}${what} «${pathLabel(task)}»` : bare
}

/** That a reply broke off, and what has become of the tasks. */
export const interruptedWords = (isApplied: boolean) =>
  isApplied
    ? 'Ответ оборвался. Применённые изменения сохранены.'
    : 'Ответ оборвался. Задачи не изменились.'
