import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DemoTask } from '../../../../ipc'

const changes = z.strictObject({
  time: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  completed: z.boolean().optional(),
})

export function createDemoTaskStore(path: string) {
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE IF NOT EXISTS demo_task (
    owner TEXT PRIMARY KEY, time TEXT NOT NULL, completed INTEGER NOT NULL CHECK (completed IN (0, 1))
  ) STRICT`)
  const select = db.prepare('SELECT time, completed FROM demo_task WHERE owner = ?')
  const upsert = db.prepare(`INSERT INTO demo_task (owner, time, completed) VALUES (?, ?, ?)
    ON CONFLICT(owner) DO UPDATE SET time = excluded.time, completed = excluded.completed`)

  function read(owner: string): DemoTask {
    const row = select.get(owner)
    return row
      ? { time: String(row.time), completed: row.completed === 1 }
      : { time: '09:00', completed: false }
  }
  return {
    read,
    update(owner: string, input: unknown): DemoTask {
      const patch = changes.parse(input)
      const previous = read(owner)
      const task = {
        time: patch.time ?? previous.time,
        completed: patch.completed ?? previous.completed,
      }
      upsert.run(owner, task.time, Number(task.completed))
      return task
    },
    close: () => db.close(),
  }
}
