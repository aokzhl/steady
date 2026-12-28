import { Command } from '@steady/stores'
import type { PhoneStore } from '@/modules/space'
import { saveWaitingNotes } from '@/modules/task-note'
import { assertDone } from './assert-done'

/**
 * The commands of the rows of one screen, which the details over it share. What could not be done is told
 * there alone and goes with the screen, as another list begins anew.
 */
export class RowCommands {
  readonly complete: Command<{ id: string; completed: boolean }>
  /** Skips a week of a repeating task, or takes the skip back. */
  readonly skip: Command<{ id: string; skipped: boolean }>
  /** Brings a deleted task back by its `taskId`. */
  readonly restore: Command<string>

  constructor({ owner, stores: { tasks } }: { owner: string; stores: Pick<PhoneStore, 'tasks'> }) {
    // Another row may be marked while the first one is still being written.
    this.complete = new Command(
      async ({ id, completed }) =>
        assertDone(tasks, 'completed', await tasks.occurrenceFor({ id }).setCompleted(completed)),
      { overlaps: true },
    )
    this.skip = new Command(
      async ({ id, skipped }) =>
        assertDone(tasks, 'skipped', await tasks.occurrenceFor({ id }).setSkipped(skipped)),
      { overlaps: true },
    )
    this.restore = new Command(async (taskId) => {
      assertDone(tasks, 'restore', await tasks.taskFor(taskId).restore())
      saveWaitingNotes(owner)
    })
  }
}
