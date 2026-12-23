import { useId, useRef, useState, type ReactNode } from 'react'
import {
  hasBreaks,
  planInput,
  planLimits,
  planNumberLabels,
  planNumberProblem,
  readPlanInput,
  type PlanNumber,
} from '@steady/task-sync/pomodoro'
import type { PomodoroPlan } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'

type PlanDialogProps = {
  /** The settings it opens with. */
  plan: PomodoroPlan
  /** The title of the task they are of; null for the general ones. */
  title: string | null
  /** Starts a pomodoro with them, for this run or for good, in place of saving them. */
  launch?: boolean
  /** What stands under the numbers of the breaks, as the count of the cycle. */
  cycle?: ReactNode
  /** Saves them; the result is why they were not, null once they are. */
  onSave: (plan: PomodoroPlan, remember: boolean) => Promise<string | null>
  onClose: () => void
  /** Where the focus goes after it; by default to what had it. */
  returnFocus?: (() => HTMLElement | null) | undefined
}

/**
 * «Параметры помодоро»: general, of a task, or for one run of it. What is wrong is told at its field and not
 * saved, and what was typed stays.
 */
export function PlanDialog({
  plan,
  title,
  launch = false,
  cycle,
  onSave,
  onClose,
  returnFocus,
}: PlanDialogProps) {
  // What another device changes meanwhile does not take the place of what is typed.
  const [opened] = useState(plan)
  const [input, setInput] = useState(() => planInput(plan))
  const [remember, setRemember] = useState(false)
  /** Whether the user asked to save it, so that what is wrong is told. */
  const [asked, setAsked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const id = useId()
  async function submit() {
    if (saving) return
    const chosen = readPlanInput(input, opened)
    if (!chosen) {
      setAsked(true)
      // The fields tell it once they are rendered again.
      setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid]')?.focus())
      return
    }
    setSaving(true)
    const problem = await onSave(chosen, remember)
    setSaving(false)
    setFailure(problem)
    if (problem === null) onClose()
  }
  const field = (name: PlanNumber) => {
    const problem = asked ? planNumberProblem(name, input[name]) : null
    const [least, most] = planLimits[name]
    return (
      <div className="setting-label">
        <label htmlFor={id + name}>{planNumberLabels[name]}</label>
        <Input
          id={id + name}
          type="number"
          min={least}
          max={most}
          step={1}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? id + name + 'problem' : undefined}
          value={input[name]}
          onChange={({ target }) => setInput({ ...input, [name]: target.value })}
        />
        {problem && (
          <p id={id + name + 'problem'} role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        )}
      </div>
    )
  }
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogContent
        className="max-h-[calc(100dvh-24px)] w-[min(512px,calc(100vw-24px))] gap-4 overflow-auto"
        onCloseAutoFocus={(event) => {
          const back = returnFocus?.()
          if (!back) return
          event.preventDefault()
          back.focus()
        }}
      >
        <div className="grid gap-1.5">
          <DialogTitle>Параметры помодоро</DialogTitle>
          <DialogDescription className={title === null ? 'sr-only' : 'break-words'}>
            {title ?? 'Количество интервалов, длительность работы и отдыха'}
          </DialogDescription>
        </div>
        <form
          ref={form}
          id={id}
          noValidate
          className="plan-form"
          onSubmit={(event) => {
            // The form of a new task is around it in React, not in the page.
            event.stopPropagation()
            event.preventDefault()
            void submit()
          }}
        >
          <div className="plan-numbers">
            {field('intervals')}
            {field('work')}
          </div>
          {hasBreaks(input) && (
            <>
              <div className="plan-numbers">
                {field('shortBreak')}
                {field('longBreak')}
              </div>
              {field('longBreakAfter')}
              {cycle}
              <Switch
                label="Автоматически начинать отдых"
                checked={input.autoBreak}
                onChange={(autoBreak) => setInput({ ...input, autoBreak })}
              />
              <Switch
                label="Автоматически начинать следующий фокус"
                checked={input.autoNext}
                onChange={(autoNext) => setInput({ ...input, autoNext })}
              />
            </>
          )}
          {launch && (
            <div className="plan-remember">
              <Checkbox
                id={id + 'remember'}
                checked={remember}
                onCheckedChange={(checked) => setRemember(checked === true)}
              />
              <label htmlFor={id + 'remember'}>Запомнить параметры для этой задачи</label>
            </div>
          )}
        </form>
        {failure && (
          <p role="alert" className="text-sm text-destructive">
            {failure}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              Отмена
            </Button>
          </DialogClose>
          <Button type="submit" form={id} aria-disabled={saving || undefined}>
            {launch ? 'Начать помодоро' : 'Сохранить'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
