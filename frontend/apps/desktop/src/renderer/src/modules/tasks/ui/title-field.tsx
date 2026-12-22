import { useCallback, useEffect, useId, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { normalTitle, titleProblem } from '@steady/task-sync/task-title'
import { Button } from '@/shared/ui/button'
import type { TitleEdit } from '../model/title-edit'
import { useUnsavedInput } from '../model/unsaved-input'

const notSaved = 'Не удалось сохранить название. Повторите попытку.'

type TitleFieldProps = {
  /** The saved title. */
  title: string
  /** Whether the title cannot be changed, as after Focus refused the creation of the task. */
  locked: boolean
  /** How far the title got on its way to Focus, if there is something to tell. */
  note: string | null
  save: (title: string) => Promise<boolean>
  /** Tells about an edit that is not saved yet, null once there is none. */
  onEdit: (edit: TitleEdit | null) => void
}

/**
 * The title in the details, edited in place: Enter or leaving the field saves it, Escape gives the
 * edit up. A title that is not valid or could not be written stays in the field with the reason
 * until it is saved or given up.
 */
export function TitleField({ title, locked, note, save, onEdit }: TitleFieldProps) {
  const id = useId()
  const { register, reset, getValues, setError, clearErrors, setFocus, formState } = useForm({
    values: { title },
    // A title from another device does not take away what is being typed.
    resetOptions: { keepDirtyValues: true },
  })
  const { isDirty } = formState
  const error = formState.errors.title
  // One edit has one `commit`, whatever the renders of the details around it.
  const latestSave = useRef(save)
  useEffect(() => {
    latestSave.current = save
  })
  // Leaving the field and what the user leaves it for both save the edit: once.
  const saving = useRef<Promise<boolean> | null>(null)
  const commit = useCallback(() => {
    if (saving.current) return saving.current
    const typed = getValues('title')
    const problem = titleProblem(typed)
    if (problem) {
      setError('title', { type: 'validate', message: problem })
      return Promise.resolve(false)
    }
    const kept = normalTitle(typed)
    saving.current = latestSave.current(typed).then((saved) => {
      saving.current = null
      if (saved) reset({ title: kept }, { keepDirtyValues: getValues('title') !== typed })
      else setError('title', { type: 'write', message: notSaved })
      return saved
    })
    return saving.current
  }, [getValues, reset, setError])
  const cancel = () => {
    // The field leaves the form while it resets, so it takes the focus first.
    setFocus('title')
    reset({ title }, { keepDirtyValues: false })
  }
  const focus = useCallback(() => setFocus('title'), [setFocus])
  useEffect(() => {
    if (!isDirty) return
    onEdit({ save: commit, focus })
    return () => onEdit(null)
  }, [isDirty, commit, focus, onEdit])
  useUnsavedInput(isDirty, commit)
  return (
    <div
      className="title-field"
      onBlur={(event) => {
        // «Повторить» and «Отменить правку» decide about the edit themselves.
        if (isDirty && !event.currentTarget.contains(event.relatedTarget)) void commit()
      }}
    >
      <textarea
        aria-label="Название задачи"
        aria-invalid={error ? true : undefined}
        aria-describedby={
          [error && id + 'error', note && id + 'note'].filter(Boolean).join(' ') || undefined
        }
        className="detail-title"
        rows={1}
        readOnly={locked}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') {
            // A title is one line.
            event.preventDefault()
            if (isDirty) void commit()
          }
          if (event.key === 'Escape' && isDirty) {
            event.preventDefault()
            cancel()
          }
        }}
        {...register('title', { onChange: () => clearErrors('title') })}
      />
      {error && (
        <div className="title-error">
          <p id={id + 'error'} role="alert" className="text-sm text-destructive">
            {error.message}
          </p>
          {error.type === 'write' && (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => {
                setFocus('title')
                void commit()
              }}
            >
              Повторить
            </Button>
          )}
          <Button type="button" variant="ghost" size="xs" onClick={cancel}>
            Отменить правку
          </Button>
        </div>
      )}
      {note && (
        <p id={id + 'note'} className="detail-note">
          {note}
        </p>
      )}
    </div>
  )
}
