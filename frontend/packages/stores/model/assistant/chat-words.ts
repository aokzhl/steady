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

/** That a reply broke off, and what has become of the tasks. */
export const interruptedWords = (isApplied: boolean) =>
  isApplied
    ? 'Ответ оборвался. Применённые изменения сохранены.'
    : 'Ответ оборвался. Задачи не изменились.'
