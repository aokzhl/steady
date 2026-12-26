import { useId, useRef } from 'react'
import { Plus } from 'lucide-react'
import { subtaskProgress, type SubtaskProgress } from '@steady/task-sync/subtask'
import type { TypedSubtask } from '@steady/task-sync/subtask-keeper'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'

/** «Подзадачи 1/3» over what `children` show of them. */
export const SubtasksHeading = ({
  id,
  progress,
}: {
  id: string
  progress: SubtaskProgress | null
}) => {
  const read = subtaskProgress(progress)
  return (
    <div className="note-heading">
      <h3 id={id}>Подзадачи</h3>
      {read && (
        <span className="subtask-count">
          <span aria-hidden>{read.short}</span>
          <span className="sr-only">{read.label}</span>
        </span>
      )}
    </div>
  )
}

type NewSubtaskProps = {
  typed: Pick<TypedSubtask, 'text' | 'problem'>
  onChange: (text: string) => void
  /** Adds what is typed, by Enter or ＋; the field keeps the focus for the next one. */
  onAdd: () => void
  /** The user went from the field to another place of the window. */
  onLeave?: () => void
  readOnly?: boolean
}

/** «Добавить подзадачу»: a field that Enter empties for the next one. */
export const NewSubtask = ({
  typed,
  onChange,
  onAdd,
  onLeave,
  readOnly = false,
}: NewSubtaskProps) => {
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  return (
    <div
      onBlur={(event) => {
        // Going to another app is not leaving the field, and ＋ adds by itself.
        if (!document.hasFocus() || event.currentTarget.contains(event.relatedTarget)) return
        onLeave?.()
      }}
    >
      <div className="new-subtask">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Добавить подзадачу"
          disabled={readOnly}
          onClick={() => {
            onAdd()
            field.current?.focus()
          }}
        >
          <Plus />
        </Button>
        <Input
          ref={field}
          aria-label="Новая подзадача"
          placeholder="Добавить подзадачу"
          autoComplete="off"
          className="h-8 border-transparent px-1 text-sm shadow-none dark:bg-transparent"
          readOnly={readOnly}
          aria-invalid={typed.problem ? true : undefined}
          aria-describedby={typed.problem ? id : undefined}
          value={typed.text}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') {
              // It must not send the form of a new task.
              event.preventDefault()
              onAdd()
            }
            if (event.key === 'Escape' && typed.text !== '' && !readOnly) {
              event.preventDefault()
              onChange('')
            }
          }}
        />
      </div>
      {typed.problem && (
        <p id={id} role="alert" className="text-sm text-destructive">
          {typed.problem}
        </p>
      )}
    </div>
  )
}
