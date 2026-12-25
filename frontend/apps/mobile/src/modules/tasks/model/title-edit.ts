import { normalTitle, titleProblem } from '@steady/task-sync/task-title'
import { makeObservable, observableRef, runInAction } from 'mobx'

type Edit = {
  text: string
  /** Why the text could not be kept; null until it was tried. */
  problem: string | null
  /** The revision of the title the user began to type over. */
  basedOn: number | undefined
}

export const titleWriteFailed = 'Не удалось сохранить название. Повторите попытку.'

/** The task whose title is edited, as it is at the moment of the call. */
export type TitledTask = {
  readonly title: string
  /** The revision of the title; undefined until it is known. */
  readonly titleRevision: number | undefined
  /**
   * Why the task takes no title now, as a deleted one: another try does not help until it is restored.
   */
  readonly blocked: string | null
  /** Tells whether the file holds the title, typed over the revision `basedOn`. */
  rename: (title: string, basedOn: number | undefined) => Promise<boolean>
}

/**
 * The title of a task being edited over its live one. The typed text stays until it is kept or discarded.
 */
export class TitleEdit {
  private edit: Edit | null = null
  /** «Готово» also leaves the field, so the same text is saved twice at once. */
  private writing: { title: string; done: Promise<boolean> } | null = null
  private readonly task: TitledTask

  constructor(task: TitledTask) {
    this.task = task
    makeObservable<this, 'edit'>(this, { edit: observableRef })
  }

  get text() {
    return this.edit?.text ?? this.task.title
  }
  get problem() {
    return this.edit?.problem ?? null
  }
  /** Whether the user typed what is not kept yet. */
  get isUnsaved() {
    return this.edit !== null
  }

  readonly type = (text: string) =>
    this.show({
      ...{ text, problem: null },
      basedOn: this.edit ? this.edit.basedOn : this.task.titleRevision,
    })
  readonly discard = () => this.show(null)

  /** Keeps the typed text and tells why it could not; null if nothing is left to keep. */
  readonly save = async (): Promise<string | null> => {
    if (this.edit === null) return null
    const { task } = this
    const { text, basedOn } = this.edit
    const next = normalTitle(text)
    /** What became of the text, unless the user typed on meanwhile. */
    const settle = (settled: Edit | null) => {
      if (this.edit?.text === text) this.show(settled)
    }
    // Over a title still being written the previous one has to be written again.
    if (next === task.title && this.writing === null) {
      settle(null)
      return null
    }
    const invalid = titleProblem(text)
    if (invalid !== null) {
      settle({ text, problem: invalid, basedOn })
      return invalid
    }
    if (this.writing?.title !== next)
      this.writing = { title: next, done: task.rename(next, basedOn) }
    const write = this.writing
    const isWritten = await write.done
    if (this.writing === write) this.writing = null
    if (isWritten) {
      settle(null)
      return null
    }
    // No problem of the text once another device took the task away: when it is restored it can be kept.
    settle({ text, problem: task.blocked === null ? titleWriteFailed : null, basedOn })
    return task.blocked ?? titleWriteFailed
  }

  private show(edit: Edit | null) {
    runInAction(() => (this.edit = edit))
  }
}
