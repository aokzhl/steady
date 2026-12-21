import type { TaskDelivery } from './task-schema.ts'

/**
 * Whether Focus finally did not accept the task's completion or creation. Until the user can
 * choose between the local and Focus's value, which is a later stage, its completion cannot be
 * changed. A conflict of the schedule leaves the completion free: it is sent on its own.
 */
export function awaitsChoice(delivery: TaskDelivery) {
  if (delivery.state === 'rejected') return delivery.group !== 'schedule'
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
      if (!('confirmed' in delivery)) return 'Конфликт: на сервере другое время'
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
