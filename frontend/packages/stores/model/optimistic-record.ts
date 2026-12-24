import {
  compareStructural,
  computed,
  makeObservable,
  observable,
  observableRef,
  runInAction,
} from 'mobx'

/** What a change makes of the fields it is of, given the record as it shows then. */
type Change<Data> = Partial<Data> | ((data: Data) => Partial<Data>)

type Pending<Data> = { change: Change<Data>; saved: boolean }

/**
 * The data of one record: what the space listed the last time, `stored`, and over it what the user has
 * changed and the space has not listed yet. Each change has a key of its own, so two of them neither wait
 * for each other nor take each other back.
 */
export class OptimisticRecord<Data extends object> {
  private stored: Data
  private readonly pending = observable.map<string, Pending<Data>>({}, { deep: false })

  constructor(data: Data) {
    this.stored = data
    makeObservable<this, 'stored'>(this, { stored: observableRef, current: computed })
  }

  /** What to show now. */
  get current(): Data {
    let shown = this.stored
    for (const { change } of this.pending.values())
      shown = { ...shown, ...(typeof change === 'function' ? change(shown) : change) }
    return shown
  }

  /** The record without the changes the space has not listed yet. */
  get listed(): Data {
    return this.stored
  }

  isPending(key: string) {
    return this.pending.has(key)
  }

  /** Takes the record as the space lists it now. Call it in an action. */
  update(data: Data) {
    if (!compareStructural(this.stored, data)) this.stored = data
    // A list sent after the command was written has its change already.
    for (const [key, { saved }] of this.pending) if (saved) this.pending.delete(key)
  }

  /**
   * Shows `change` at once and writes it with `save`; a failure takes it back, unless the user has changed
   * the same meanwhile, and rejects.
   */
  async applyChange<Result>(key: string, change: Change<Data>, save: () => Promise<Result>) {
    const own: Pending<Data> = { change, saved: false }
    runInAction(() => this.pending.set(key, own))
    try {
      const result = await save()
      own.saved = true
      return result
    } catch (error) {
      runInAction(() => {
        if (this.pending.get(key) === own) this.pending.delete(key)
      })
      throw error
    }
  }

  /** Shows a change that is written already, until the space lists it. */
  showSaved(key: string, change: Change<Data>) {
    runInAction(() => this.pending.set(key, { change, saved: true }))
  }
}
