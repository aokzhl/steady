import { useEffect, useId, useState } from 'react'
import { observer } from 'mobx-react-lite'
import type { SpaceStore } from '@steady/stores'
import { useForm, useWatch } from 'react-hook-form'
import { chosenProjectProblem } from '@steady/task-sync/project'
import {
  draftChildProblem,
  isEmptyDraft,
  newChildProblem,
  withTypedChild,
} from '@steady/task-sync/task-draft'
import { normalNote, noteProblem } from '@steady/task-sync/task-note'
import { titleProblem } from '@steady/task-sync/task-title'
import { PlanSection } from '@/modules/focus'
import { LabelPicker } from '@/modules/labels'
import { ProjectPicker } from '@/modules/projects'
import { Button } from '@/shared/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import type { NewTaskStore } from '../model/new-task'
import { DraftSubtasks } from './draft-subtasks'
import { Inspector } from '../../commons/ui/inspector'
import { NoteField } from '@/modules/task-note'
import { PriorityPicker } from '../../commons/ui/priority-picker'
import { SchedulePicker } from '@/modules/task-schedule'

type NewTaskFormProps = {
  space: { readonly stores: SpaceStore; readonly newTask: NewTaskStore }
  /** The current local day, which the planned day reads relative to. */
  today: string
  /** Whether it shows below 1080 px, in place of the list. */
  open: boolean
  onClose: () => void
  /** Creates the task of the form, which stays open with the reason if that does not work. */
  onCreate: () => void
}

/**
 * «Новая задача» in place of the details. What the user enters is saved as the draft of the space
 * by itself; the task appears only by «Создать задачу» or Enter in the title.
 */
export const NewTaskForm = observer(function NewTaskForm({
  space,
  today,
  open,
  onClose,
  onCreate,
}: NewTaskFormProps) {
  const { newTask } = space
  return (
    <Inspector label="Новая задача" caption="Новая задача" open={open} onLeave={onClose}>
      {newTask.isUnreadable && (
        <div className="empty-state read-error">
          <h2 role="alert">Не удалось открыть черновик</h2>
          <Button type="button" variant="secondary" size="sm" onClick={() => newTask.open()}>
            Повторить
          </Button>
        </div>
      )}
      {newTask.isReady && (
        <DraftFields space={space} today={today} onClose={onClose} onCreate={onCreate} />
      )}
    </Inspector>
  )
})

const DraftFields = observer(function DraftFields({
  space,
  today,
  onClose,
  onCreate,
}: Omit<NewTaskFormProps, 'open'>) {
  const { newTask, stores } = space
  const { projects, labels } = stores
  const { changed, isCreating, isUnsaved, isFailed, focusRequest } = newTask
  const form = useForm({ formControl: newTask.form.formControl })
  const { control, formState, getValues, handleSubmit, register, setFocus, setValue } = form
  const id = useId()
  const [scheduling, setScheduling] = useState(false)
  const draft = useWatch({ control, compute: (values) => values })
  const problem = formState.errors.title
  const badNote = noteProblem(draft.note)
  const badSubtask =
    draft.children.some((child) => draftChildProblem(child) !== null) ||
    newChildProblem(draft.newChild) !== null
  // The project may have gone to the archive since it was chosen, or Focus may have refused it.
  const badProject = projects.all && chosenProjectProblem(draft.project, projects.all)
  const typing = useTyping(draft.note)
  /** Null until they are read: nothing takes others for them. */
  const general = stores.focus.settings?.plan ?? null
  useEffect(() => setFocus('title'), [focusRequest, setFocus])
  return (
    <form
      noValidate
      className="task-form"
      onSubmit={handleSubmit(() => {
        // Enter again while the task is being created must not create it twice.
        if (isCreating || badNote || badSubtask || badProject) return
        onCreate()
      })}
    >
      <div className="task-details">
        <div className="setting-label">
          <label htmlFor={id}>Название</label>
          <Input
            id={id}
            placeholder="Что нужно сделать?"
            autoComplete="off"
            readOnly={isCreating}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? id + 'problem' : undefined}
            {...register('title', {
              validate: (value) => titleProblem(value) ?? true,
              onChange: changed,
            })}
          />
          {problem && (
            <p id={id + 'problem'} role="alert" className="text-sm text-destructive">
              {problem.message}
            </p>
          )}
        </div>
        <div className="detail-chips">
          <SchedulePicker
            schedule={{ day: draft.day, plannedTime: draft.plannedTime, repeat: draft.repeat }}
            today={today}
            open={scheduling}
            onOpenChange={setScheduling}
            onSave={async ({ day, plannedTime, repeat = null }) => {
              setValue('day', day)
              setValue('plannedTime', plannedTime)
              setValue('repeat', repeat)
              changed()
              return true
            }}
            error={null}
          />
          <PriorityPicker
            value={draft.priority}
            onChange={(priority) => {
              setValue('priority', priority)
              changed()
            }}
          />
        </div>
        <div className="grid gap-1.5">
          <ProjectPicker
            value={projects.find(draft.project)}
            offered={projects.offered}
            onChange={(project) => {
              setValue('project', project?.id ?? null)
              changed()
            }}
          />
          {badProject && (
            <p role="alert" className="text-sm text-destructive">
              {badProject}
            </p>
          )}
        </div>
        <DraftSubtasks
          subtasks={draft.children}
          onChange={(change) => {
            setValue('children', change(getValues('children')))
            changed()
          }}
          typed={draft.newChild}
          onType={(text) => {
            setValue('newChild', text)
            changed()
          }}
          onAdd={() => {
            const { children, newChild } = withTypedChild(getValues(), crypto.randomUUID())
            setValue('children', children)
            setValue('newChild', newChild)
            changed()
          }}
          labels={labels}
          plan={draft.pomodoroPlan ?? general}
          readOnly={isCreating}
        />
        <NoteField
          note={draft.note ?? ''}
          // «Не сохранено» of the whole form is below.
          status={isFailed ? null : typing || isUnsaved ? 'saving' : 'saved'}
          problem={badNote}
          readOnly={isCreating}
          onChange={(note) => {
            setValue('note', normalNote(note))
            changed()
          }}
        />
        <LabelPicker
          // A label deleted since it was chosen is no more given.
          value={(labels.all ?? []).filter(({ id }) => draft.labels.includes(id))}
          labels={labels}
          disabled={isCreating}
          onChange={(label, given) => {
            const others = getValues('labels').filter((id) => id !== label.id)
            setValue('labels', given ? [...others, label.id] : others)
            changed()
          }}
        />
        {general && (
          <PlanSection
            plan={draft.pomodoroPlan ?? null}
            inherited={general}
            title={draft.title.trim() || 'Новая задача'}
            disabled={isCreating}
            onChange={async (plan) => {
              setValue('pomodoroPlan', plan)
              changed()
              return null
            }}
          />
        )}
        {isFailed ? (
          <div className="draft-unsaved">
            <p role="alert" className="text-sm text-destructive">
              Не сохранено
            </p>
            <Button type="button" variant="secondary" size="xs" onClick={newTask.retry}>
              Повторить
            </Button>
          </div>
        ) : (
          newTask.problem !== null && (
            <p role="alert" className="text-sm text-destructive">
              {newTask.problem}
            </p>
          )
        )}
      </div>
      <div className="detail-actions">
        <DiscardDraft disabled={isEmptyDraft(draft)} discard={newTask.discard} />
        <div className="ml-auto flex items-center gap-0.5">
          <Button type="button" variant="ghost" size="sm" className="px-2" onClick={onClose}>
            Закрыть
          </Button>
          <Button
            type="submit"
            size="sm"
            className="px-2.5"
            disabled={draft.title.trim() === ''}
            aria-disabled={isCreating || undefined}
          >
            Создать задачу
          </Button>
        </div>
      </div>
    </form>
  )
})

/**
 * Whether `note` changed a moment ago. Every character is saved at once, and the note tells it after
 * a pause, as in the details.
 */
function useTyping(note: string | null) {
  const [settled, setSettled] = useState(note)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(note), 600)
    return () => clearTimeout(timer)
  }, [note])
  return note !== settled
}

/** «Удалить черновик», which asks before it clears the form with its draft. */
const DiscardDraft = ({ disabled, discard }: { disabled: boolean; discard: () => void }) => {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-1.5 px-1.5 text-[11px] text-muted-foreground hover:text-destructive"
          disabled={disabled}
        >
          Удалить черновик
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm gap-3 p-5">
        <DialogTitle className="text-base">Удалить черновик?</DialogTitle>
        <DialogDescription>
          Название, расписание, приоритет, проект, подзадачи, метки, заметка и параметры помодоро
          новой задачи будут удалены.
        </DialogDescription>
        <div className="mt-2 flex justify-end gap-2">
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="sm">
              Оставить
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => {
              setOpen(false)
              discard()
            }}
          >
            Удалить
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
