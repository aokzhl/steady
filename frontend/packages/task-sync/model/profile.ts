import type { RefusalReason } from './task-schema.ts'
import { normalLine } from './text-line.ts'

// The profile of a space (#238): what the user calls themselves, the same on every device of an account and
// the guest's own on this one. Pure: no database, no platform. `@steady/task-sync/profile` exports it for
// every client.

/** How far this device's name got on its way to Focus, as `ProjectDelivery`. */
export type ProfileDelivery =
  | { state: 'local' | 'confirmed' | 'pending' | 'signInRequired' }
  | { state: 'rejected'; reason: RefusalReason }
  /** Another device made another change first; the profile keeps the name of this one. */
  | { state: 'conflict' }

export type Profile = {
  /** Null without one. */
  name: string | null
  delivery: ProfileDelivery
  /** The revision a change begins on, see `TaskSpace.setProfileName`. */
  revision: number
}

/** The most characters of a name, as Focus counts them: an emoji is one. */
export const longestProfileName = 48

/**
 * A character that shows: not a space, a control or an invisible one. `focus/task_tables.py` has the same set, as
 * neither `trim` nor `\s` is the same in both.
 */
const visible =
  /[^\u0000-\u0020\u007f-\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e0fff}]/u

/** The name as it is kept: one line without spaces around it, null for one with nothing to see. */
export const normalProfileName = (text: string): string | null =>
  visible.test(text) ? normalLine(text) : null

/** What to correct in an entered name before it can be kept; null for a valid one, also an empty. */
export function profileNameProblem(text: string): string | null {
  const name = normalLine(text)
  if (name.includes('\0')) return 'Удалите из имени недопустимый символ (NUL).'
  const length = normalProfileName(name) ? [...name].length : 0
  if (length <= longestProfileName) return null
  return `Сократите имя до ${longestProfileName} символов. Сейчас ${length}.`
}

/** Who the profile is of: the name, else the email of the account, else «Гость». */
export const profileLabel = (name: string | null, email: string | null): string =>
  name ?? email ?? 'Гость'

/** The letter of the avatar: what the user sees as one, where the engine can tell it (Hermes cannot). */
export function profileInitial(label: string): string {
  const letters =
    'Segmenter' in Intl
      ? Array.from(new Intl.Segmenter('ru').segment(label), ({ segment }) => segment)
      : [...label]
  return (letters[0] ?? '').toLocaleUpperCase('ru-RU')
}

/** What to tell next to the name about its delivery; null once Focus has it, and for a guest. */
export function profileDeliveryNote({ state, ...delivery }: ProfileDelivery): string | null {
  if (state === 'pending') return 'Ожидает отправки'
  if (state === 'signInRequired') return 'Войдите для синхронизации'
  if (state === 'conflict') return 'Конфликт: на сервере другое имя'
  if (state !== 'rejected') return null
  return 'reason' in delivery && delivery.reason === 'invalid'
    ? 'Не отправлено: сервер не принял данные'
    : 'Не отправлено: сервер отклонил изменение'
}
