import { useEffect, useRef, useState } from 'react'
import { readDemoTask, updateDemoTask, type DemoTask } from '@/shared/api'

export function useDemoTask(scope: string | null) {
  const [task, setTask] = useState<DemoTask | null>(null)
  const [error, setError] = useState<'read' | 'write' | null>(null)
  const view = useRef<{ active: boolean; revision: number } | null>(null)
  useEffect(() => {
    if (!scope) return
    const mounted = { active: true, revision: 0 }
    view.current = mounted
    void readDemoTask(scope).then(
      (task) => {
        if (mounted.active) setTask(task)
      },
      () => {
        if (mounted.active) setError('read')
      },
    )
    return () => {
      mounted.active = false
    }
  }, [scope])

  async function update(patch: Partial<DemoTask>) {
    const mounted = view.current
    if (!scope || !mounted?.active) return false
    const revision = ++mounted.revision
    try {
      const next = await updateDemoTask(scope, patch)
      if (!mounted.active || revision !== mounted.revision) return false
      setError(null)
      setTask(next)
      return true
    } catch {
      if (mounted.active && revision === mounted.revision) setError('write')
      return false
    }
  }
  return { task, error, update }
}
