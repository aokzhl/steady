import { createSubtaskKeeper, type SubtaskKeeper } from '@steady/task-sync/subtask-keeper'
import { computed, makeObservable } from 'mobx'
import { AppState } from 'react-native'
import { tasksFor } from '@/modules/task-space'
import { followed } from '@/shared/lib/followed'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'

/**
 * The titles the user types for new subtasks of the saved tasks of `owner`. They live with the open
 * space, not with the details: one that could not be added waits there for the next ones.
 */
export const createSubtaskTitles = (owner: string) =>
  createSubtaskKeeper({
    async add(task, title) {
      try {
        return await tasksFor(owner).addChild(task, { title })
      } catch (error) {
        console.error('Steady subtask', error)
        throw error
      }
    },
    hold: (save) =>
      holdUnsavedInput({
        save,
        loss: 'Подзадача не добавлена. Если сменить аккаунт, её название пропадёт.',
      }),
  })

/** What is typed for the next subtask of the task `taskId`, as its open details show it. */
export class TypedSubtask {
  private readonly titles: SubtaskKeeper
  private readonly taskId: string
  private readonly follow: () => void

  constructor(titles: SubtaskKeeper, taskId: string) {
    this.titles = titles
    this.taskId = taskId
    this.follow = followed(titles.subscribe)
    makeObservable(this, { text: computed, problem: computed })
  }

  private get state() {
    this.follow()
    return this.titles.state(this.taskId)
  }
  get text() {
    return this.state.text
  }
  /** Why it is no subtask yet; null until it was tried. */
  get problem() {
    return this.state.problem
  }
  /** Whether anything is typed that is no subtask yet. */
  get isUnsaved() {
    return this.text.trim() !== ''
  }

  readonly change = (text: string) => this.titles.change(this.taskId, text)
  /** Adds what is typed; false if it could not be, and then `problem` tells why. */
  readonly add = () => this.titles.add(this.taskId)
  readonly discard = () => this.titles.drop([this.taskId])

  /** Adds it as the app goes to the background until the returned stop is called. */
  start() {
    const app = AppState.addEventListener('change', (state) => {
      // «inactive» is also a glance at the notifications: a half-typed title is not finished yet.
      if (state === 'background') void this.add()
    })
    return () => app.remove()
  }
}
