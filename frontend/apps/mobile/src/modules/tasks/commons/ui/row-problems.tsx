import { refusalOf } from '@steady/task-sync/task-refusal'
import { observer } from 'mobx-react-lite'
import { Alert } from '@/shared/ui/alert'
import type { RowCommands } from '../model/row-commands'

// What the list and the details tell alike.

export const markFailed = 'Не удалось изменить отметку. Повторите попытку.'
const skipFailed = 'Не удалось изменить пропуск. Повторите попытку.'
export const notRestored = 'Не удалось восстановить задачу. Повторите попытку.'

/** Why the week was not skipped, or not brought back. */
export const SkipProblem = observer(function SkipProblem({ skip }: Pick<RowCommands, 'skip'>) {
  return skip.failure && <Alert>{refusalOf(skip.failure.error) ?? skipFailed}</Alert>
})
