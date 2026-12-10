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
