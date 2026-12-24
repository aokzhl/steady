import type { BasedOn, OccurrenceRecord, TaskSchedule } from '@steady/task-sync'
import { moveOf } from '@steady/task-sync/task-schedule'
import { computed, computedStruct, makeObservable } from 'mobx'
import type { CommandRunner } from './command-runner.ts'
import { OptimisticRecord } from './optimistic-record.ts'
import type { Task } from './task.ts'
import type { TasksApi } from './tasks.ts'

const markNotSaved = 'Не удалось изменить отметку. Повторите попытку.'
const skipNotSaved = 'Не удалось изменить пропуск. Повторите попытку.'
const scheduleNotSaved = 'Не удалось сохранить расписание. Повторите попытку.'
const notMoved = 'Не удалось перенести задачу. Повторите попытку.'

/** One doing of a task: a one-off task has one, a series one for each of its days or weeks. */
export class Occurrence {
  readonly id: string
  /** The task it is of; a snapshot never has one without the other. */
  readonly task: Task
  private readonly record: OptimisticRecord<OccurrenceRecord>
  private readonly api: TasksApi
  private readonly runner: CommandRunner

  constructor(data: OccurrenceRecord, task: Task, api: TasksApi, runner: CommandRunner) {
    this.id = data.id
    this.task = task
    this.record = new OptimisticRecord(data)
    this.api = api
    this.runner = runner
    makeObservable(this, {
      completed: computed,
      skipped: computed,
      scheduledOn: computed,
      plannedTime: computed,
      completedAt: computed,
      deletedAt: computed,
      isMarking: computed,
      delivery: computedStruct,
      series: computedStruct,
      ended: computedStruct,
      parent: computedStruct,
    })
  }

  update(data: OccurrenceRecord) {
    this.record.update(data)
  }
  /** Plain data, for whoever serialises it. */
  toJSON() {
    return this.record.current
  }

  get completed() {
    return this.record.current.completed
  }
  /** Only a week is skipped. */
  get skipped() {
    return this.record.current.skipped
  }
  /** The planned day, `YYYY-MM-DD`; null without a date, or for a week whose day is not chosen. */
  get scheduledOn() {
    return this.record.current.scheduledOn
  }
  /** Minutes since midnight; null without a time. */
  get plannedTime() {
    return this.record.current.plannedTime
  }
  get completedAt() {
    return this.record.current.completedAt
  }
  get deletedAt() {
    return this.record.current.deletedAt
  }
  get delivery() {
    return this.record.current.delivery
  }
  /** What it is of in a repeating task; null for a one-off one. */
  get series() {
    return this.record.current.series
  }
  get ended() {
    return this.record.current.ended
  }
  /** The occurrence a subtask belongs to, as it was listed. */
  get parent() {
    return this.record.current.parent
  }
  get worked() {
    return this.record.current.worked ?? false
  }
  /** Whether its mark is being changed here, and not on another device. */
  get isMarking() {
    return this.record.isPending('mark')
  }
  /**
   * The record as the space listed it, without what the user has changed since: what a list counted, it
   * counted by that, and a revision is of these values.
   */
  get listed() {
    return this.record.listed
  }

  // A mark and a skip are one choice: the later of them is what shows, so both are the change `mark`.
  // Each tells whether it is done; why not is in `TasksStore.problem`.

  async setCompleted(completed: boolean) {
    const done = await this.runner.run({
      ...{ kind: 'completed', id: this.id, failure: markNotSaved },
      send: () =>
        this.record.applyChange('mark', { completed, skipped: false }, () =>
          this.api.setCompleted(this.id, completed),
        ),
    })
    return done !== null
  }
  async setSkipped(skipped: boolean) {
    const done = await this.runner.run({
      ...{ kind: 'skipped', id: this.id, failure: skipNotSaved },
      send: () =>
        this.record.applyChange('mark', { completed: false, skipped }, () =>
          this.api.setSkipped(this.id, skipped),
        ),
    })
    return done !== null
  }

  /**
   * Null if it is not saved; else `next`, the occurrence to go on with if the lists show this one no more
   * now that the task repeats.
   */
  async setSchedule(schedule: TaskSchedule, basedOn: BasedOn) {
    const shown = { scheduledOn: schedule.day, plannedTime: schedule.plannedTime }
    const done = await this.runner.run({
      ...{ kind: 'schedule', id: this.id, failure: scheduleNotSaved },
      send: () =>
        this.record.applyChange('schedule', shown, () =>
          this.api.setSchedule(this.id, schedule, basedOn),
        ),
    })
    return done && { next: done.result }
  }

  /** Moves it alone to `day`, null for none. The move for `TasksApi.undoMove`; null if it is not saved. */
  async move(day: string | null) {
    const { from, to, plannedTime } = moveOf(this, day)
    const shown = { scheduledOn: to, ...(plannedTime === undefined ? {} : { plannedTime: null }) }
    const done = await this.runner.run({
      ...{ kind: 'schedule', id: this.id, failure: notMoved },
      send: () =>
        this.record.applyChange('schedule', shown, () =>
          this.api.moveTask({ occurrence: this.id, from, to }),
        ),
    })
    return done?.result ?? null
  }
}
