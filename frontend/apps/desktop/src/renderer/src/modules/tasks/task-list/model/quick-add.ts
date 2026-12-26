import { makeObservable, observable, runInAction } from 'mobx'
import { createFormControl } from 'react-hook-form'
import type { TaskOccurrence } from '@/shared/api'
import type { QuickTask } from '../../commons/api/window-api'

type QuickAddProps = {
  create: (task: QuickTask) => Promise<TaskOccurrence>
  /** What of the open list the task gets besides its title. */
  given: () => Omit<QuickTask, 'title'>
  /** Prepares to tell that the task was added where the user is as they press Enter. */
  onAdd: () => (task: TaskOccurrence) => void
}

/** The quick add line: its title outlives the lists without the line and the other modules. */
export class QuickAddStore {
  readonly form = createFormControl<{ title: string }>({ defaultValues: { title: '' } })
  /** Whether the last task could not be created. */
  isFailed = false
  /** The line on screen; another list has another one. */
  private line: object | null = null
  /** The title being added, and whether Enter has come for the next one meanwhile. */
  private adding: string | null = null
  private addsNext = false
  private readonly parts: QuickAddProps

  constructor(parts: QuickAddProps) {
    this.parts = parts
    makeObservable(this, { isFailed: observable })
  }

  get title() {
    return this.form.getValues('title')
  }

  /** A line is on screen until the returned function is called. */
  readonly show = () => {
    const line = {}
    this.line = line
    this.adding = null
    this.addsNext = false
    return () => {
      if (this.line === line) this.line = null
    }
  }

  /** Adds the task of the line, or once the one being added is there. */
  readonly submit = this.form.handleSubmit(({ title }) => {
    // Enter again while the task is being added must not add it twice.
    if (this.adding === null) void this.add(title)
    else this.addsNext = title !== this.adding
  })

  /** Empties the line, with nothing left to repeat. */
  readonly clear = () => {
    this.form.reset()
    this.setFailed(false)
  }

  private async add(title: string) {
    const { line } = this
    this.adding = title
    this.addsNext = false
    this.setFailed(false)
    const { create, given, onAdd } = this.parts
    const tell = onAdd()
    // The failure shows below the line and keeps the title for a repeat.
    const task = await create({ title, ...given() }).catch(() => null)
    const isHere = line !== null && this.line === line
    if (isHere) this.adding = null
    if (!task) return this.setFailed(true)
    // The next title may be typed already: it stays, and so does its registered field.
    if (this.title === title) this.form.reset(undefined, { keepFieldsRef: true })
    if (!isHere) return
    tell(task)
    if (this.addsNext) void this.submit()
  }

  private setFailed(isFailed: boolean) {
    runInAction(() => (this.isFailed = isFailed))
  }
}
