import { useEffect, useRef, useState } from 'react'
import { answerLeave, leaveAsked, onLeaveRequested } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui/dialog'
import {
  mayLeave,
  onUnsavedQuestion,
  saveUnsavedInput,
  type Leaving,
} from '@/shared/lib/unsaved-input'

const choices: Record<Leaving, string> = {
  window: 'Повторите запись или закройте Steady без них.',
  space: 'Повторите запись или смените аккаунт без них.',
}

/**
 * Asks before the app quits, its window closes or the account changes with input that could not
 * be saved. Input that can be saved now is saved, and nothing is asked.
 */
export const LeaveDialog = () => {
  const [open, setOpen] = useState(false)
  const [leaving, setLeaving] = useState<Leaving>('window')
  const [saving, setSaving] = useState(false)
  const waiting = useRef<((leave: boolean) => void) | null>(null)
  function answer(leave: boolean) {
    setOpen(false)
    waiting.current?.(leave)
    waiting.current = null
  }
  useEffect(
    () =>
      onUnsavedQuestion((next) => {
        // One question at a time: the user stays where the earlier one was asked.
        waiting.current?.(false)
        setLeaving(next)
        setOpen(true)
        if (next === 'window') void leaveAsked()
        return new Promise((resolve) => {
          waiting.current = resolve
        })
      }),
    [],
  )
  useEffect(() => onLeaveRequested(() => void mayLeave('window').then(answerLeave)), [])
  async function retry() {
    if (saving) return
    setSaving(true)
    const saved = await saveUnsavedInput()
    setSaving(false)
    if (saved) answer(true)
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !next && answer(false)}>
      <DialogContent className="max-w-sm gap-3 p-5">
        <DialogTitle className="text-base">Ввод не сохранён</DialogTitle>
        <DialogDescription role="alert">
          Не удалось сохранить последние изменения. {choices[leaving]}
        </DialogDescription>
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => answer(false)}>
            Остаться
          </Button>
          <Button type="button" variant="destructive" size="sm" onClick={() => answer(true)}>
            Не сохранять
          </Button>
          <Button
            type="button"
            size="sm"
            aria-disabled={saving || undefined}
            onClick={() => void retry()}
          >
            Повторить
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
