import AsyncStorage from '@react-native-async-storage/async-storage'
import { makeAutoObservable, observableRef, runInAction } from 'mobx'
import { z } from 'zod'

const taskState = z.object({ minutes: z.int().min(0).max(1439), completed: z.boolean() })
type TaskState = z.infer<typeof taskState>

class DemoTaskRecord {
  committed: TaskState | null = null
  loadFailed = false
  saveFailed = false
  private desired: TaskState | null = null
  private queue = Promise.resolve()

  constructor(private readonly key: string) {
    makeAutoObservable<this, 'desired' | 'queue'>(this, {
      committed: observableRef,
      desired: observableRef,
      queue: false,
    })
  }

  async load() {
    if (this.committed) return
    try {
      const raw = await AsyncStorage.getItem(this.key)
      const value =
        raw === null ? { minutes: 540, completed: false } : taskState.parse(JSON.parse(raw))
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
        await AsyncStorage.setItem(this.key, JSON.stringify(next))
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
    record = new DemoTaskRecord('steady.today.demo.' + owner)
    records.set(owner, record)
  }
  return record
}
