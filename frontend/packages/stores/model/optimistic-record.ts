import {
  compareStructural,
  computed,
  makeObservable,
  observable,
  observableRef,
  runInAction,
} from 'mobx'

/** A value the user chose, until the space lists it. */
type PendingValue = { value: unknown; saved: boolean }

/** The data of one record: what the space stored, and over it what the user has just changed. */
export class OptimisticRecord<Data extends { id: string }> {
  private stored: Data
  private readonly pending = observable.map<string, PendingValue>({}, { deep: false })

  constructor(data: Data) {
    this.stored = data
    makeObservable<this, 'stored'>(this, { stored: observableRef, current: computed })
  }

  /** What to show now. */
  get current(): Data {
    if (this.pending.size === 0) return this.stored
    const changed = [...this.pending].map(([field, { value }]) => [field, value])
    return { ...this.stored, ...Object.fromEntries(changed) }
  }

  /** Takes the record the space lists now. Call it in an action. */
  update(data: Data) {
    if (!compareStructural(this.stored, data)) this.stored = data
    // A list sent after the command was written has its change already.
    for (const [field, { saved }] of this.pending) if (saved) this.pending.delete(field)
  }

  /** Shows `change` at once and writes it with `save`; a failure takes it back and rejects. */
  async applyChange(change: Partial<Data>, save: () => Promise<void>) {
    const own = Object.entries(change).map(([field, value]): [string, PendingValue] => [
      field,
      { value, saved: false },
    ])
    runInAction(() => own.forEach(([field, value]) => this.pending.set(field, value)))
    try {
      await save()
    } catch (error) {
      runInAction(() => {
        // Only what nobody has changed again meanwhile.
        for (const [field, value] of own)
          if (this.pending.get(field) === value) this.pending.delete(field)
      })
      throw error
    }
    for (const [, value] of own) value.saved = true
  }
}
