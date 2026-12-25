import type { ProjectColor, ProjectListItem } from '@steady/task-sync'
import { computed, computedStruct, makeObservable } from 'mobx'
import type { CommandRunner } from './command-runner.ts'
import { OptimisticRecord } from './optimistic-record.ts'
import type { ProjectsApi } from './projects.ts'

/** A project of the space, archived or not, with its commands. */
export class Project implements ProjectListItem {
  readonly id: string
  private readonly record: OptimisticRecord<ProjectListItem>
  private readonly api: ProjectsApi
  private readonly runner: CommandRunner

  constructor(data: ProjectListItem, api: ProjectsApi, runner: CommandRunner) {
    this.id = data.id
    this.record = new OptimisticRecord(data)
    this.api = api
    this.runner = runner
    makeObservable(this, {
      name: computed,
      color: computed,
      archived: computed,
      createdAt: computed,
      open: computed,
      delivery: computedStruct,
      revisions: computedStruct,
    })
  }

  /** The record as it shows now, as plain data. */
  get data() {
    return this.record.current
  }
  update(data: ProjectListItem) {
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
  get archived() {
    return this.data.archived
  }
  get createdAt() {
    return this.data.createdAt
  }
  /** The number of its open tasks. */
  get open() {
    return this.data.open
  }
  get delivery() {
    return this.data.delivery
  }
  get revisions() {
    return this.data.revisions
  }

  // Each tells whether it is done; why not is in `ProjectsStore.problem`.

  setColor(color: ProjectColor | null) {
    return this.run('Не удалось изменить цвет проекта. Повторите попытку.', () =>
      this.record.applyChange('color', { color }, () => this.api.setColor(this.id, color)),
    )
  }
  /** Refused while a task of it has a session, so it shows only once it is done. */
  archive() {
    return this.run('Не удалось отправить проект в архив. Повторите попытку.', () =>
      this.api.archive(this.id),
    )
  }
  restore() {
    return this.run('Не удалось восстановить проект. Повторите попытку.', () =>
      this.api.restore(this.id),
    )
  }

  private async run(failure: string, send: () => Promise<void>) {
    return (await this.runner.run({ kind: 'project', id: this.id, failure, send })) !== null
  }
}
