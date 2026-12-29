import type { AssistantChat } from '@steady/stores/assistant'

/** What the Assistant does while it carries a function out, by the names of the functions. */
const words: Record<string, string> = {
  find_tasks: 'Ищу задачи…',
  get_task: 'Читаю задачу…',
  search_notes: 'Ищу в заметках…',
  show_notes: 'Собираю цитаты…',
  get_report: 'Считаю по отчёту…',
  show_tasks: 'Собираю список…',
  ask_choice: 'Готовлю вопрос…',
  open_screen: 'Открываю…',
  propose_create: 'Готовлю задачи…',
  propose_changes: 'Готовлю изменения…',
  propose_subtasks: 'Готовлю подзадачи…',
  propose_delete: 'Готовлю список…',
  propose_catalog: 'Смотрю проекты и метки…',
  propose_repeat: 'Смотрю повтор…',
  propose_timer: 'Смотрю сессию…',
  propose_settings: 'Смотрю настройки…',
}
const lists: Record<string, string> = {
  overdue: 'Ищу просроченные…',
  completed: 'Ищу выполненные…',
  deleted: 'Смотрю в «Удалённых»…',
}

/** The words for a function that is called now; null without one, or for one this version cannot name. */
export function functionWords(calling: AssistantChat['calling']): string | null {
  if (!calling) return null
  const { where } = (calling.input ?? {}) as { where?: unknown }
  const ofList = calling.name === 'find_tasks' && typeof where === 'string' ? lists[where] : null
  return ofList ?? words[calling.name] ?? null
}
