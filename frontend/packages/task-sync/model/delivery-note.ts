import type { TaskDelivery } from './task-schema.ts'

/**
 * Whether Focus finally did not accept the task's completion or creation. Until the user can
 * choose between the local and Focus's value, which is a later stage, it cannot be changed. An
 * unaccepted title, priority, note, project, schedule, repeat, pomodoro plan or deletion leaves the other fields free: they
 * are sent on their own.
 * For a field of `TaskDetails.deliveries` it tells whether that field can be changed.
 */
export function awaitsChoice(delivery: TaskDelivery) {
  if (delivery.state === 'rejected') return delivery.group === undefined
  return delivery.state === 'conflict' && 'confirmed' in delivery
}

/**
 * The note Today shows next to a task about its delivery; none once Focus has confirmed it, and
 * none for a guest task, which is never sent.
 */
export function deliveryNote(delivery: TaskDelivery): string | null {
  switch (delivery.state) {
    case 'local':
    case 'confirmed':
      return null
    case 'pending':
      return 'Ожидает отправки'
    case 'signInRequired':
      return 'Войдите для синхронизации'
    case 'rejected':
      return delivery.reason === 'invalid'
        ? 'Не отправлено: сервер не принял данные'
        : 'Не отправлено: сервер отклонил изменение'
    case 'conflict':
      if ('deleted' in delivery)
        return delivery.deleted
          ? 'Конфликт: на сервере задача удалена'
          : 'Конфликт: на сервере задача не удалена'
      if (!('confirmed' in delivery))
        return {
          title: 'Конфликт: на сервере другое название',
          priority: 'Конфликт: на сервере другой приоритет',
          note: 'Конфликт: на сервере другая заметка',
          project: 'Конфликт: на сервере другой проект',
          schedule: 'Конфликт: на сервере другое расписание',
          recurrence: 'Конфликт: на сервере другой повтор',
          pomodoro_plan: 'Конфликт: на сервере другие параметры помодоро',
        }[delivery.group]
      if (delivery.skipped) return 'Конфликт: на сервере неделя пропущена'
      return delivery.confirmed
        ? 'Конфликт: на сервере задача выполнена'
        : 'Конфликт: на сервере задача не выполнена'
  }
}

/**
 * Whether signing in with `email` from the session sso closed for the account of `lapsedEmail`
 * leaves that account for another one. sso finds the account by its email trimmed and
 * case-folded, so the typed email tells before any token is issued; a doubtful fold only warns.
 */
export function switchesAccount(lapsedEmail: string, email: string): boolean {
  const fold = (value: string) => value.trim().toLowerCase()
  return fold(email) !== fold(lapsedEmail)
}

/**
 * What leaving an account tells before task changes that Focus has not accepted yet stay
 * behind: they stay on this device and leave after the next sign-in to the same account. Both
 * sign-out and, from a closed session, signing in to another account (`switchesAccount`) leave
 * it. Null when none wait; an unknown count (`null`) warns too, since changes may still wait.
 */
export function signOutWarning(unsent: number | null, email: string | null): string | null {
  if (unsent === 0) return null
  return (
    'Изменения задач ещё не отправлены. Они сохранены на этом устройстве и будут отправлены, ' +
    `когда вы снова войдёте в ${email ? 'аккаунт ' + email : 'этот аккаунт'}.`
  )
}
