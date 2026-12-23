import { taskCountLabel } from './task-lists.ts'

// What the offer to move a guest into an account tells (spec #145), the same on every client. Pure: no
// database, no platform. `@steady/task-sync/guest-import` exports it; the move itself is `importGuest`.

/** What the user is told would move. */
export type GuestImportOffer = {
  /** The tasks but the ones in «Удалённые» and the subtasks. */
  tasks: number
  /** The ones in «Удалённые». */
  deleted: number
  projects: number
  labels: number
  results: number
  /** Whether the general pomodoro settings go too. */
  settings: boolean
}

export type GuestImportStatus = {
  /** A move the guest agreed to that has not ended, see `guestImportStatus`; null without one. */
  begun: 'agreed' | 'taken' | null
  /** Null when the guest has nothing of their own. */
  offer: GuestImportOffer | null
}

export const guestImportTitle = 'Перенести гостевые данные в аккаунт?'
/** Goes after «Вы вошли как anna@example.com.» */
export const guestImportNote = 'Гостевые данные перейдут в аккаунт и пропадут из гостевого режима.'
export const guestImportFailed = 'Не удалось перенести данные. Повторите попытку.'
/** The title once nothing is asked any more: the move goes on, or the data cannot be read. */
export const guestImportGoing = 'Перенос гостевых данных в аккаунт'
/** After a failure with everything in the account already: there is nothing to leave with the guest. */
export const guestImportAlmost =
  'Перенос почти закончен: данные уже в аккаунте, осталось убрать их из гостевого режима. Повторите попытку.'
/**
 * Nothing can be told of the data of the guest: they are where they were, and closing this refuses nothing. It is
 * shown only to a guest who has just signed in or after a move has begun.
 */
export const guestImportUnread =
  'Не удалось прочитать гостевые данные. Они на месте. Если перенос уже начат, он продолжится, когда их удастся прочитать.'
/** «Оставить в гостевом режиме» after a failure did not work either: the consent still stands. */
export const guestImportNotLeft =
  'Не удалось отменить перенос: он продолжится, когда вы снова откроете аккаунт. Повторите попытку.'
/** Why «Перенести» waits. */
export const guestImportWaits =
  'Аккаунт сейчас недоступен. Перенести данные можно будет, когда он откроется.'

const counted = (one: string, few: string, many: string) => (count: number) => {
  const form = new Intl.PluralRules('ru').select(count)
  return `${count} ${form === 'one' ? one : form === 'few' ? few : many}`
}
const resultCountLabel = counted('результат', 'результата', 'результатов')
const projectCountLabel = counted('проект', 'проекта', 'проектов')
const labelCountLabel = counted('метка', 'метки', 'меток')

/**
 * The lines of the offer: «Задачи · 16 задач»; none for what there is nothing of. The projects, the labels and
 * the deleted tasks go with the tasks and are named only without them.
 */
export function guestImportLines({
  tasks,
  deleted,
  projects,
  labels,
  results,
  settings,
}: GuestImportOffer): { name: string; value: string }[] {
  const line = (name: string, count: number, label: (count: number) => string) =>
    count > 0 ? [{ name, value: label(count) }] : []
  return [
    ...line('Задачи', tasks, taskCountLabel),
    ...(tasks > 0
      ? []
      : [
          ...line('Проекты', projects, projectCountLabel),
          ...line('Метки', labels, labelCountLabel),
          ...line('Удалённые', deleted, taskCountLabel),
        ]),
    ...line('Результаты', results, resultCountLabel),
    ...(settings ? [{ name: 'Настройки помодоро', value: 'Перенести' }] : []),
  ]
}
