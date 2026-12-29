import { action, computed, makeObservable, observable } from 'mobx'
import type { Seen } from './assistant-api.ts'

const keyOf = ({ kind, id }: Seen) => `${kind}/${id}`

/**
 * What the Assistant sees of the screen, «Вижу: …»: the open list or task, until the user hides it. What they open
 * next shows again. One for the open space, so another chat does not bring back what is hidden.
 */
export class SeenContext {
  private hidden: string | null = null
  private readonly read: () => Seen | null

  /** `read` gives what is open, observably; null for nothing. */
  constructor(read: () => Seen | null) {
    this.read = read
    makeObservable<this, 'hidden'>(this, { hidden: observable, shown: computed, hide: action })
  }

  /** What goes with a message; null when there is nothing or it is hidden. */
  get shown(): Seen | null {
    const seen = this.read()
    return seen && keyOf(seen) !== this.hidden ? seen : null
  }

  readonly hide = () => {
    const seen = this.read()
    this.hidden = seen && keyOf(seen)
  }
}
