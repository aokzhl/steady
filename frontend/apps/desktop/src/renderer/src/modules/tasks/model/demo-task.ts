import { useState } from 'react'
import { z } from 'zod'

const demoTask = z.object({ time: z.string(), completed: z.boolean() })
const initialTask = { time: '09:00', completed: false }

export function useDemoTask(owner: string | null) {
  const key = owner && 'steady.demo-task.' + owner
  const [task, setTask] = useState(() => {
    try {
      const saved = key && localStorage.getItem(key)
      return saved ? demoTask.parse(JSON.parse(saved)) : initialTask
    } catch {
      return initialTask
    }
  })

  function update(patch: Partial<typeof task>) {
    if (!key) return
    const next = { ...task, ...patch }
    localStorage.setItem(key, JSON.stringify(next))
    setTask(next)
  }
  return { ...task, update }
}
