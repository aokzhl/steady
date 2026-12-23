import { taskCountLabel } from './task-lists.ts'

// What the offer to move a guest into an account tells (spec #145), the same on every client. Pure: no
// database, no platform. `@steady/task-sync/guest-import` exports it; the move itself is `importGuest`.

/** What the user is told would move. */
export type GuestImportOffer = {
  /** The tasks but the ones in «Удалённые» and the subtasks. */
  tasks: number
  results: number
  /** Whether the general pomodoro settings go too. */
  settings: boolean
}

export const guestImportTitle = 'Перенести гостевые данные в аккаунт?'
/** Goes after «Вы вошли как anna@example.com.» */
export const guestImportNote = 'Гостевые данные перейдут в аккаунт и пропадут из гостевого режима.'
export const guestImportFailed = 'Не удалось перенести данные. Повторите попытку.'

/** «1 результат», «4 результата», «15 результатов». */
export function resultCountLabel(count: number): string {
  const form = new Intl.PluralRules('ru').select(count)
  return `${count} ${form === 'one' ? 'результат' : form === 'few' ? 'результата' : 'результатов'}`
}

/** The lines of the offer: «Задачи · 16 задач»; none for what there is nothing of. */
export function guestImportLines({
  tasks,
  results,
  settings,
}: GuestImportOffer): { name: string; value: string }[] {
  return [
    ...(tasks > 0 ? [{ name: 'Задачи', value: taskCountLabel(tasks) }] : []),
    ...(results > 0 ? [{ name: 'Результаты', value: resultCountLabel(results) }] : []),
    ...(settings ? [{ name: 'Настройки помодоро', value: 'Перенести' }] : []),
  ]
}
