import type { LabelsStore } from '@steady/stores'
import type { TaskLabel } from '@steady/task-sync'
import { labelChoices } from '@steady/task-sync/label'
import { makeObservable, observable, runInAction } from 'mobx'
import { useEffect, useState } from 'react'
import { useLabels } from '@/modules/space'
import { Command } from '@/shared/lib/command'
import { createMovingRows } from '@/shared/lib/moving-rows'

/** Gives a task a label or takes it away; every choice is kept at once. */
export type SetLabel = (label: TaskLabel, assigned: boolean) => void

/**
 * The choice of labels for a task: whether its sheet is open and the name typed in it. It lives with
 * the form or the details, not with the sheet: a name whose label could not be created outlives it.
 */
export class LabelPicker {
  isOpen = false
  typed = ''
  private readonly rows = createMovingRows()
  private readonly creation: Command<[name: string], TaskLabel>
  private readonly labels: Pick<LabelsStore, 'create' | 'offered'>
  private onSet: SetLabel

  constructor(labels: Pick<LabelsStore, 'create' | 'offered'>, onSet: SetLabel) {
    this.labels = labels
    this.onSet = onSet
    this.creation = new Command((name) => labels.create(name))
    makeObservable(this, { isOpen: observable, typed: observable })
  }

  get isCreating() {
    return this.creation.isRunning
  }
  /** The last label could not be created; the name is still typed. */
  get isFailed() {
    return this.creation.failed !== null
  }
  /** The labels to choose from: not one the server refused, whose links it would refuse too. */
  get offered(): readonly TaskLabel[] {
    return this.labels.offered
  }
  /** The typed name of a label that is not there; null without one. */
  get unsaved() {
    return labelChoices(this.offered, this.typed).create
  }

  /** Gives the choices to `onSet` from now on. */
  tell(onSet: SetLabel) {
    this.onSet = onSet
  }

  readonly show = () => this.setOpen(true)
  /** The user is done with the sheet; a name that is not created yet stays until it is. */
  readonly close = () => {
    this.setOpen(false)
    if (!this.isCreating && !this.isFailed) this.setTyped('')
  }
  /** The task takes no labels any more; what was typed stays to be read. */
  readonly interrupt = () => this.setOpen(false)

  readonly type = (text: string) => {
    this.setTyped(text)
    if (this.isFailed) this.creation.forget()
  }
  /** Creates the label with the typed name, or takes the one that has it, and gives it to the task. */
  readonly create = () => {
    if (!this.isCreating) void this.createNamed(this.typed)
  }
  private async createNamed(name: string) {
    const created = await this.creation.run(name)
    if (!created) return
    // The sheet may be closed by then: the task still gets the label.
    this.onSet(created.result, true)
    if (this.typed === name) this.setTyped('')
    // The whole list comes back under the finger.
    this.rows.moved()
  }
  /** Gives a label or takes it away, unless the rows have just moved under the finger. */
  readonly set = (label: TaskLabel, assigned: boolean) => {
    if (!this.rows.still()) return
    if (this.isFailed) this.creation.forget()
    this.onSet(label, assigned)
  }

  private setOpen(isOpen: boolean) {
    runInAction(() => (this.isOpen = isOpen))
  }
  private setTyped(typed: string) {
    runInAction(() => (this.typed = typed))
  }
}

/** `LabelPicker` for as long as the component is there. */
export function useLabelPicker(onSet: SetLabel) {
  const labels = useLabels()
  const [picker] = useState(() => new LabelPicker(labels, onSet))
  useEffect(() => {
    picker.tell(onSet)
  })
  return picker
}
