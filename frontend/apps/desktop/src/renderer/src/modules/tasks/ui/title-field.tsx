import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Button } from '@/shared/ui/button'
import type { TitleEdit } from '../model/title-edit'
import { createTitleSaver } from '../model/title-saver'
import { useUnsavedInput } from '../model/unsaved-input'

type TitleFieldProps = {
  /** The saved title. */
  title: string
  /** The revision of `title`; undefined until it is known. */
  revision: number | undefined
  /**
   * Whether the task is deleted: the title is only shown. An edit that a deletion on another device
   * met stays in the field, to be copied, given up or saved once the task is restored.
   */
  deleted: boolean
  /** Whether the title cannot be changed, as after Focus refused the creation of the task. */
  locked: boolean
  /** How far the title got on its way to Focus, if there is something to tell. */
  note: string | null
  /** Writes the title; `basedOn` is the revision of the one the edit began on. */
  save: (title: string, basedOn: number | undefined) => Promise<boolean>
  /** Tells about an edit that is not saved yet, null once there is none. */
  onEdit: (edit: TitleEdit | null) => void
}

/**
 * The title in the details, edited in place: Enter or leaving the field saves it, Escape gives the
 * edit up. A title that is not valid or could not be written stays in the field with the reason
 * until it is saved or given up.
 */
export function TitleField({
  title,
  revision,
  deleted,
  locked,
  note,
  save,
  onEdit,
}: TitleFieldProps) {
  const id = useId()
  const { register, reset, getValues, setError, clearErrors, setFocus, formState } = useForm({
    values: { title },
    // A title from another device does not take away what is being typed.
    resetOptions: { keepDirtyValues: true },
  })
  const { isDirty } = formState
  const error = formState.errors.title
  /** The revision of the shown title, which stays that of its start during an edit. */
  const basedOn = useRef<number | undefined>(undefined)
  useEffect(() => {
    // The text tells an edit: the form counts a new title under one as clean for a moment.
    if (revision !== undefined && getValues('title') === title) basedOn.current = revision
  }, [title, revision, isDirty, getValues])
  // One edit has one `commit`, whatever the renders of the details around it.
  const latest = useRef({ save, deleted })
  useEffect(() => {
    latest.current = { save, deleted }
  })
  const [saveField] = useState(createTitleSaver)
  const commit = useCallback(
    () =>
      saveField({
        typed: () => getValues('title'),
        deleted: () => latest.current.deleted,
        write: (typed) => latest.current.save(typed, basedOn.current),
        saved: (kept) => reset({ title: kept }, { keepDirtyValues: false }),
        refused: ({ type, message }) => setError('title', { type, message }),
      }),
    [saveField, getValues, reset, setError],
  )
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
  /** Whether a deletion met the edit, which the field tells at once and a restoration saves. */
  const met = useRef(false)
  useEffect(() => {
    if (isDirty && (deleted || met.current)) void commit()
    met.current = isDirty && deleted
  }, [isDirty, deleted, commit])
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
        readOnly={locked || deleted}
        disabled={deleted && !isDirty}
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
