import { makeAutoObservable, observableRef, runInAction } from 'mobx'
import { readTask, writeTask, type TaskState } from '../api/task-storage'

class DemoTaskRecord {
  committed: TaskState | null = null
  loadFailed = false
  saveFailed = false
  private desired: TaskState | null = null
  private queue = Promise.resolve()

  constructor(private readonly owner: string) {
    makeAutoObservable<this, 'desired' | 'queue'>(this, {
      committed: observableRef,
      desired: observableRef,
      queue: false,
    })
  }

  async load() {
    if (this.committed) return
    try {
      const value = (await readTask(this.owner)) ?? { minutes: 540, completed: false }
      runInAction(() => {
        this.committed ??= value
        this.loadFailed = false
      })
    } catch {
      runInAction(() => {
        this.loadFailed = true
      })
    }
  }

  save(patch: Partial<TaskState>): Promise<boolean> {
    if (!this.committed) return Promise.resolve(false)
    const next = { ...(this.desired ?? this.committed), ...patch }
    this.desired = next
    const result = this.queue.then(async () => {
      try {
        await writeTask(this.owner, next)
        runInAction(() => {
          this.committed = next
          if (this.desired === next) {
            this.desired = null
            this.saveFailed = false
          }
        })
        return true
      } catch {
        if (this.desired === next)
          runInAction(() => {
            this.saveFailed = true
          })
        return false
      }
    })
    this.queue = result.then(() => {})
    return result
  }

  retry() {
    return this.save({})
  }
}

// Keep an unacknowledged edit with its owner if they leave Today before retrying.
const records = new Map<string, DemoTaskRecord>()
export function demoTaskFor(owner: string) {
  let record = records.get(owner)
  if (!record) {
    record = new DemoTaskRecord(owner)
    records.set(owner, record)
  }
  return record
}
