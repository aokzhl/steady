import type { TaskDelivery } from './task-schema.ts'

/**
 * Whether Focus finally did not accept the task's change. Until the user can choose between
 * the local and Focus's value, which is a later stage, its completion cannot be changed.
 */
export function awaitsChoice(delivery: TaskDelivery) {
  return delivery.state === 'rejected' || delivery.state === 'conflict'
}

/** The note Today shows next to a task about its delivery; none once Focus has confirmed it. */
export function deliveryNote(delivery: TaskDelivery): string | null {
  switch (delivery.state) {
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
      return delivery.confirmed
        ? 'Конфликт: на сервере задача выполнена'
        : 'Конфликт: на сервере задача не выполнена'
  }
}

/**
 * What sign-out tells before it leaves task changes that Focus has not accepted yet: they stay
 * on this device and leave after the next sign-in to the same account. Null when none wait; an
 * unknown count (`null`) warns too, since changes may still be waiting.
 */
export function signOutWarning(unsent: number | null, email: string | null): string | null {
  if (unsent === 0) return null
  return (
    'Изменения задач ещё не отправлены. Они сохранены на этом устройстве и будут отправлены, ' +
    `когда вы снова войдёте в ${email ? 'аккаунт ' + email : 'этот аккаунт'}.`
  )
}
