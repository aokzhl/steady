import { action, computedStruct, makeObservable, observable } from 'mobx'
import type { Seen } from './assistant-api.ts'

/** The longest name that goes with a message, in characters: a task and its subtask may have long ones. */
const longestName = 300

const keyOf = ({ kind, id }: Seen) => `${kind}/${id}`

/**
 * What the Assistant sees of the screen, «Вижу: …»: the open list or task, until the user hides it. What they open
 * next shows again; the one they have hidden last stays so when they come back to it. One for the open space, so another chat does not bring back what is hidden.
 */
export class SeenContext {
  private hidden: string | null = null
  private readonly read: () => Seen | null

  /** `read` gives what is open, observably; null for nothing. */
  constructor(read: () => Seen | null) {
    this.read = read
    makeObservable<this, 'hidden'>(this, {
      hidden: observable,
      shown: computedStruct,
      ...{ hide: action, showAgain: action },
    })
  }

  /** What goes with a message; null when there is nothing or it is hidden. */
  get shown(): Seen | null {
    const seen = this.read()
    if (!seen || this.hides(seen)) return null
    const name = [...seen.name]
    if (name.length <= longestName) return seen
    return { ...seen, name: name.slice(0, longestName).join('') + '…' }
  }
  /** Whether the user has hidden it, though something else may be open by now. */
  hides(seen: Seen) {
    return keyOf(seen) === this.hidden
  }

  /** The user asks about what is open, so it shows whatever they have hidden before. */
  readonly showAgain = () => {
    this.hidden = null
  }
  readonly hide = () => {
    const seen = this.read()
    this.hidden = seen && keyOf(seen)
  }
}
