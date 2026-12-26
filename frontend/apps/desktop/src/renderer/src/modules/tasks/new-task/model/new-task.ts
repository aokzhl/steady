import { createDraftKeeper, type DraftFile } from '@steady/task-sync/draft-keeper'
import { isEmptyDraft } from '@steady/task-sync/task-draft'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { computed, makeObservable, observable, runInAction } from 'mobx'
import { createFormControl } from 'react-hook-form'
import type { TaskDraft, TaskOccurrence } from '@/shared/api'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'

type NewTaskProps = {
  file: DraftFile
  /** What a new form begins with where the user is now, for `day` if one is given. */
  firstDraft: (day: string | null) => TaskDraft
  /** The visit of the user, see `PlaceStore`. */
  visit: () => number
  hold?: typeof holdUnsavedInput
}

/**
 * The form «Новая задача» of a space. Its input is the only draft of the space: every change is saved, and
 * closing the form keeps it. A new form has the day of the open list or of the calendar, and an empty
 * one keeps no draft (spec #3, decision 1). The fields are of React Hook Form, which draws only them.
 */
export class NewTaskStore {
  readonly form: ReturnType<typeof createFormControl<TaskDraft>>
  /** Whether the form takes the place of the details. */
  isShown = false
  /** Whether the stored draft could not be read, so there is no form to fill in. */
  isUnreadable = false
  /** Whether the form holds the input it was opened for. */
  isReady = false
  /** Whether the last input is not in the file yet. */
  isUnsaved = false
  /** Whether it could not be saved. */
  isFailed = false
  /** Counts the requests to type the title: each opening, and ⌘N in the open form. */
  focusRequest = 0
  isCreating = false
  /** Why the task was not created the last time; null otherwise. */
  problem: string | null = null
  /** The day the form was opened for, by «+» of it; null for the one of the place. */
  private chosen: string | null = null
  /** The visit the form was opened in. */
  private openedIn = 0
  private release: (() => void) | null = null
  private readonly keeper: ReturnType<typeof createDraftKeeper>
  private readonly firstDraft: NewTaskProps['firstDraft']
  private readonly visit: NewTaskProps['visit']
  private readonly hold: typeof holdUnsavedInput

  constructor({ file, firstDraft, visit, hold = holdUnsavedInput }: NewTaskProps) {
    this.firstDraft = firstDraft
    this.visit = visit
    this.hold = hold
    this.form = createFormControl<TaskDraft>({ defaultValues: firstDraft(null) })
    this.keeper = createDraftKeeper(file)
    makeObservable<this, 'openedIn'>(this, {
      ...{ openedIn: observable, isHere: computed },
      ...{ isShown: observable, isUnreadable: observable, isReady: observable },
      ...{ isUnsaved: observable, isFailed: observable, focusRequest: observable },
      ...{ isCreating: observable, problem: observable },
    })
  }

  /** Whether the form was opened where the user is now: a narrow window shows it only then. */
  get isHere() {
    return this.openedIn === this.visit()
  }

  /** Counts the input as not saved while it is, until the returned stop is called. */
  start() {
    const stop = this.keeper.subscribe(() => {
      const { unsaved, failed } = this.keeper.state()
      // Also while the form is closed: its last input may still be here only.
      if (unsaved) this.release ??= this.hold(this.keeper.save)
      else this.letGo()
      runInAction(() => {
        this.isUnsaved = unsaved
        this.isFailed = failed
      })
    })
    return () => {
      stop()
      this.letGo()
    }
  }

  /**
   * Opens the form with the draft, which goes to `day` if it is given. An open one moves the focus to its
   * title, keeps the day it was opened for, and without one takes the day of the current list and date if
   * it is empty.
   */
  readonly open = (day: string | null = null) => {
    runInAction(() => (this.openedIn = this.visit()))
    this.chosen = day ?? (this.isShown ? this.chosen : null)
    if (this.isShown && this.isReady) {
      const draft = this.form.getValues()
      if (isEmptyDraft(draft)) this.fill(null)
      else if (day !== null) this.fill(draft)
      else runInAction(() => (this.focusRequest += 1))
      return
    }
    runInAction(() => {
      this.isShown = true
      this.isReady = false
      this.isUnreadable = false
      this.problem = null
    })
    void this.keeper.read().then(
      (draft) => this.fill(draft),
      () => runInAction(() => (this.isUnreadable = true)),
    )
  }
  /** Closes the form; its input stays the draft. */
  readonly close = () => runInAction(() => (this.isShown = false))
  /** Saves the form after a change of one of its fields. */
  readonly changed = () => this.keeper.change(this.form.getValues())
  /** Writes the last input again after a failure. */
  readonly retry = () => void this.keeper.save()
  /** Clears the form and the draft. */
  readonly discard = () => {
    runInAction(() => (this.problem = null))
    this.fill(null)
    this.keeper.change(null)
  }

  /** Creates the task of the draft; null while it is being created already, or once `problem` tells why not. */
  async create(): Promise<TaskOccurrence | null> {
    // Enter again must not create it twice.
    if (this.isCreating) return null
    runInAction(() => {
      this.isCreating = true
      this.problem = null
    })
    try {
      const task = await this.keeper.create()
      runInAction(() => (this.isCreating = false))
      return task
    } catch (error) {
      runInAction(() => {
        this.isCreating = false
        this.problem = refusalOf(error) ?? 'Не удалось создать задачу. Повторите попытку.'
      })
      return null
    }
  }

  private letGo() {
    this.release?.()
    this.release = null
  }

  private fill(draft: TaskDraft | null) {
    const { chosen, form } = this
    form.reset(draft ? { ...draft, day: chosen ?? draft.day } : this.firstDraft(chosen))
    if (draft && chosen !== null && chosen !== draft.day) this.keeper.change(form.getValues())
    runInAction(() => {
      this.isReady = true
      this.focusRequest += 1
    })
  }
}
