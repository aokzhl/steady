import type { LabelListItem } from '@steady/task-sync'
import { computed, computedStruct, makeObservable } from 'mobx'
import type { Commands } from './command-runner.ts'
import type { LabelsApi } from './labels.ts'
import { OptimisticRecord } from './optimistic-record.ts'

/** A label of the space with its commands. */
export class Label implements LabelListItem {
  readonly id: string
  private readonly record: OptimisticRecord<LabelListItem>
  private readonly api: LabelsApi
  private readonly commands: Commands

  constructor(data: LabelListItem, api: LabelsApi, commands: Commands) {
    this.id = data.id
    this.record = new OptimisticRecord(data)
    this.api = api
    this.commands = commands
    makeObservable(this, {
      name: computed,
      delivery: computedStruct,
      revisions: computedStruct,
    })
  }

  /** The record as it shows now, as plain data. */
  get data() {
    return this.record.current
  }
  update(data: LabelListItem) {
    this.record.update(data)
  }
  toJSON() {
    return this.data
  }

  get name() {
    return this.data.name
  }
  get color() {
    return this.data.color
  }
  get createdAt() {
    return this.data.createdAt
  }
  get delivery() {
    return this.data.delivery
  }
  get revisions() {
    return this.data.revisions
  }

  /**
   * Deletes the label and takes it away from its tasks. How to undo it, or null if it is still there:
   * why is in `LabelsStore.problem`.
   */
  async remove() {
    const deleted = await this.commands.run(
      this.id,
      () => this.api.remove(this.id),
      () => 'Не удалось удалить метку. Повторите попытку.',
    )
    return deleted && (() => this.api.undoRemove(deleted.result))
  }
}
