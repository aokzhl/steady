import { isSessionOf, sessionTitle } from '@steady/task-sync/time-session'
import { makeAutoObservable, observableRef } from 'mobx'
import type { ActiveSession } from '@/shared/api'

type Question = {
  isChild: boolean
  /** The title of the session. */
  session: string
}

/** Asks before a deletion that stops the session of the task or of a subtask of it (#178). */
export class StopQuestion {
  /** What to ask now; null without a question. */
  question: Question | null = null
  private waiting: ((stops: boolean) => void) | null = null

  constructor() {
    makeAutoObservable<this, 'waiting'>(
      this,
      { question: observableRef, waiting: false },
      { autoBind: true },
    )
  }

  /**
   * Whether to stop the session with the deletion of a task: true once the user has confirmed it, false
   * without one of the task, null to leave everything as it is.
   */
  async ask(
    session: ActiveSession | null,
    { taskId, parent }: { taskId: string; parent?: object | null },
  ): Promise<boolean | null> {
    if (!session || !isSessionOf(session, taskId)) return false
    // One question at a time: an earlier one changes nothing.
    this.waiting?.(false)
    this.question = { isChild: !!parent, session: sessionTitle(session) }
    const stops = await new Promise<boolean>((resolve) => {
      this.waiting = resolve
    })
    return stops ? true : null
  }

  answer(stops: boolean) {
    this.question = null
    this.waiting?.(stops)
    this.waiting = null
  }
}
