import { useEffect, useState } from 'react'
import { answerLeave, onLeaveRequested } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui/dialog'
import { saveUnsavedInput } from '../model/unsaved-input'

/**
 * Asks before the app quits or its window closes with input that could not be saved. Input that
 * can be saved now is saved, and nothing is asked.
 */
export function LeaveDialog() {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(
    () =>
      onLeaveRequested(() => {
        void saveUnsavedInput().then((saved) => (saved ? answerLeave(true) : setOpen(true)))
      }),
    [],
  )
  function answer(leave: boolean) {
    setOpen(false)
    void answerLeave(leave)
  }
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
          Не удалось сохранить последние изменения. Повторите запись или закройте Steady без них.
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
