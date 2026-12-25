import { makeAutoObservable, observableRef, runInAction } from 'mobx'

/** An edit of the title in the details that is not saved yet. */
export type TitleEdit = {
  /** Saves it; false if it is not valid or could not be written, which the field explains. */
  save: () => Promise<boolean>
  focus: () => void
}

/**
 * Keeps the user at a title they edited until it is saved or given up (spec #3, decision 3): what
 * would take its details away runs through `after`.
 */
export class TitleGuard {
  private edit: TitleEdit | null = null

  constructor() {
    makeAutoObservable<this, 'edit'>(this, { edit: observableRef }, { autoBind: true })
  }

  get isEditing() {
    return this.edit !== null
  }

  /** The field tells its edit, null once there is none. */
  setEdit(edit: TitleEdit | null) {
    this.edit = edit
  }

  /**
   * Runs `action` once the edit is saved. A title that is not keeps the user in its field, whether it was
   * refused only now or as the press took the focus from it.
   */
  after(action: () => void) {
    if (this.edit) void this.leave(this.edit, action)
    else action()
  }

  private async leave({ save, focus }: TitleEdit, action: () => void) {
    if (await save()) runInAction(action)
    else focus()
  }
}
