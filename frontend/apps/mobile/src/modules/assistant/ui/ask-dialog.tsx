import { failureOf, failureReason } from '@steady/stores/assistant'
import { observer } from 'mobx-react-lite'
import type { ComponentProps } from 'react'
import { AskDialog as Dialog } from '@/shared/ui/ask-dialog'

type AskDialogProps = Omit<ComponentProps<typeof Dialog>, 'isRunning' | 'problem'> & {
  /** What the button carries out. Its owner closes the dialog once it is done. */
  command: { isRunning: boolean; failure: { error: unknown } | null }
  /** What to tell when it was not done, as «Не удалось удалить чат.» */
  notDone: string
}

/** The question before something of the Assistant that cannot be taken back, with why it was not done. */
export const AskDialog = observer(function AskDialog({
  command: { isRunning, failure },
  notDone,
  ...props
}: AskDialogProps) {
  const problem = failure && failureReason(notDone, failureOf(failure.error))
  return <Dialog {...props} isRunning={isRunning} problem={problem} />
})
