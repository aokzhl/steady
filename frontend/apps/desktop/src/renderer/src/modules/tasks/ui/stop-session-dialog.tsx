import { useCallback, useRef, useState } from 'react'
import { isSessionOf, sessionTitle } from '@steady/task-sync/time-session'
import type { ActiveSession, TaskOccurrence } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  useFocusBack,
} from '@/shared/ui/dialog'

type Question = { isChild: boolean; session: string }

/**
 * Asks before a deletion that stops the session of the task or of a subtask of it (#178). `stopsSession`
 * is for `useTaskCommands`, `dialog` the question itself.
 */
export function useStopSession(session: ActiveSession | null) {
  const [question, setQuestion] = useState<Question | null>(null)
  const waiting = useRef<((stops: boolean) => void) | null>(null)
  const answer = useCallback((stops: boolean) => {
    setQuestion(null)
    waiting.current?.(stops)
    waiting.current = null
  }, [])
  async function stopsSession({ taskId, parent }: TaskOccurrence): Promise<boolean | null> {
    if (!session || !isSessionOf(session, taskId)) return false
    // One question at a time: an earlier one changes nothing.
    waiting.current?.(false)
    setQuestion({ isChild: !!parent, session: sessionTitle(session) })
    const stops = await new Promise<boolean>((resolve) => {
      waiting.current = resolve
    })
    return stops ? true : null
  }
  return {
    stopsSession,
    dialog: question && <StopSessionDialog {...question} onAnswer={answer} />,
  }
}

function StopSessionDialog({
  isChild,
  session,
  onAnswer,
}: Question & { onAnswer: (stops: boolean) => void }) {
  const focusBack = useFocusBack()
  return (
    <Dialog open onOpenChange={(open) => open || onAnswer(false)}>
      <DialogContent className="max-w-sm gap-3 p-5" onCloseAutoFocus={focusBack}>
        <DialogTitle className="text-base">
          Остановить сессию и удалить {isChild ? 'подзадачу' : 'задачу'}?
        </DialogTitle>
        <DialogDescription className="break-words">
          Идёт сессия: {session}. Учтённое время сохранится в истории фокуса.
        </DialogDescription>
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => onAnswer(false)}>
            Отмена
          </Button>
          <Button type="button" variant="destructive" size="sm" onClick={() => onAnswer(true)}>
            Остановить и удалить
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
