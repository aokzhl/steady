import { NotDone, type Failure } from '@steady/stores/assistant'

/** Why something was not done, after what it was, as «Не удалось удалить чат.» */
export function failureReason(what: string, failure: Failure) {
  if (failure === 'lost') return `${what} Нет связи с Ассистентом, попробуйте позже.`
  if (failure === 'signIn') return `${what} Сессия завершилась, войдите снова.`
  return `${what} Попробуйте ещё раз.`
}

/** Why a command of the Assistant has failed. */
export const failureOf = (error: unknown): Failure =>
  error instanceof NotDone ? error.reason : 'failed'
