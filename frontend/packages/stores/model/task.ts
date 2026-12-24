import type { TaskPriority, TaskRecord } from '@steady/task-sync'
import { computed, computedStruct, makeObservable } from 'mobx'
import type { CommandRunner } from './command-runner.ts'
import type { Label } from './label.ts'
import type { LabelsStore } from './labels.ts'
import { OptimisticRecord } from './optimistic-record.ts'
import type { Project } from './project.ts'
import type { ProjectsStore } from './projects.ts'
import type { TasksApi } from './tasks.ts'

/** What the task takes from the other stores: its relations are ids there. */
export type TaskRelations = {
  projects: Pick<ProjectsStore, 'find'>
  labels: Pick<LabelsStore, 'all'>
}

/** A task, one for all its occurrences: what does not depend on the day. */
export class Task {
  readonly id: string
  private readonly record: OptimisticRecord<TaskRecord>
  private readonly api: TasksApi
  private readonly runner: CommandRunner
  private readonly relations: TaskRelations

  constructor(data: TaskRecord, api: TasksApi, runner: CommandRunner, relations: TaskRelations) {
    this.id = data.id
    this.record = new OptimisticRecord(data)
    this.api = api
    this.runner = runner
    this.relations = relations
    makeObservable(this, {
      title: computed,
      priority: computed,
      projectId: computed,
      labelIds: computedStruct,
      labels: computedStruct,
    })
  }

  update(data: TaskRecord) {
    this.record.update(data)
  }
  /** Plain data, for whoever serialises it. */
  toJSON() {
    return this.record.current
  }

  /** The record as the space listed it, without what the user has changed since. */
  get listed() {
    return this.record.listed
  }

  get title() {
    return this.record.current.title
  }
  get priority() {
    return this.record.current.priority
  }
  get projectId() {
    return this.record.current.projectId
  }
  get labelIds() {
    return this.record.current.labelIds
  }
  /** Null is «Без проекта»; the project of a subtask is the one of its task. */
  get project(): Project | null {
    return this.relations.projects.find(this.projectId)
  }
  /** In the order of the sidebar. */
  get labels(): Label[] {
    const own = new Set(this.labelIds)
    return this.relations.labels.all?.filter(({ id }) => own.has(id)) ?? []
  }

  // Each tells whether it is done; why not is in `TasksStore.problem`.

  /**
   * `basedOn` is the revision the user began to type on, from the details. The title shows here only once
   * it is saved: until then it is in its field.
   */
  rename(title: string, basedOn?: number) {
    return this.run('title', 'Не удалось сохранить название. Повторите попытку.', async () => {
      await this.api.renameTask(this.id, title, basedOn)
      this.record.showSaved('title', { title })
    })
  }
  setPriority(priority: TaskPriority | null) {
    return this.run('priority', 'Не удалось сохранить приоритет. Повторите попытку.', () =>
      this.record.applyChange('priority', { priority }, () =>
        this.api.setPriority(this.id, priority),
      ),
    )
  }
  setProject(project: string | null) {
    return this.run('project', 'Не удалось сохранить проект. Повторите попытку.', () =>
      this.record.applyChange('project', { projectId: project }, () =>
        this.api.setTaskProject(this.id, project),
      ),
    )
  }
  /** Gives the task a label or takes it away; its other labels may be changing at the same time. */
  setLabel(label: string, given: boolean) {
    const change = ({ labelIds }: TaskRecord) => {
      const others = labelIds.filter((id) => id !== label)
      return { labelIds: given ? [...others, label] : others }
    }
    return this.run('labels', 'Не удалось сохранить метки. Повторите попытку.', () =>
      this.record.applyChange('label/' + label, change, () =>
        this.api.setTaskLabel(this.id, label, given),
      ),
    )
  }
  /** Moves it to «Удалённые». With `stopSession` its session ends too; without it one refuses. */
  delete(stopSession = false) {
    return this.run('delete', 'Не удалось удалить задачу. Повторите попытку.', () =>
      this.api.deleteTask(this.id, { stopSession }),
    )
  }
  restore() {
    return this.run('restore', 'Не удалось восстановить задачу. Повторите попытку.', () =>
      this.api.restoreTask(this.id),
    )
  }
  /** Removes a task whose creation the server refused from this device. */
  discard() {
    return this.run('delete', 'Не удалось удалить задачу. Повторите попытку.', () =>
      this.api.discardRefused(this.id),
    )
  }

  private async run(kind: string, failure: string, send: () => Promise<unknown>) {
    return (await this.runner.run({ kind, id: this.id, failure, send })) !== null
  }
}
