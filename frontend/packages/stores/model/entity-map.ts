import { observable } from 'mobx'

/** What an `EntityMap` keeps: a record that takes its data anew and stays the same object. */
type Entity<Data> = { update(data: Data): void }

/**
 * The records of one kind by their ids. A record stays the same object while the space has it, so only
 * what shows a changed one hears of it. The order is of whoever lists them.
 */
export class EntityMap<Data extends { id: string }, Item extends Entity<Data>> {
  private readonly byId = observable.map<string, Item>({}, { deep: false })
  private readonly create: (data: Data) => Item

  constructor(create: (data: Data) => Item) {
    this.create = create
  }

  get(id: string | null): Item | null {
    return (id !== null && this.byId.get(id)) || null
  }

  /** The ones there are of `ids`, in their order. */
  pick(ids: readonly string[]): Item[] {
    return ids.flatMap((id) => this.byId.get(id) ?? [])
  }

  /** Takes every record there is now; the other ones are gone. Call it in an action. */
  update(records: readonly Data[]) {
    const listed = new Set(records.map(({ id }) => id))
    for (const id of this.byId.keys()) if (!listed.has(id)) this.byId.delete(id)
    for (const record of records) {
      const known = this.byId.get(record.id)
      if (known) known.update(record)
      else this.byId.set(record.id, this.create(record))
    }
  }
}
