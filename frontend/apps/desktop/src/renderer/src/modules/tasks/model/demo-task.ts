import { useEffect, useRef, useState } from 'react'
import { readDemoTask, updateDemoTask, type DemoTask } from '@/shared/api'

export function useDemoTask(scope: string | null) {
  const [task, setTask] = useState<DemoTask | null>(null)
  const [failed, setFailed] = useState(false)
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
        if (mounted.active) setFailed(true)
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
      setTask(next)
      return true
    } catch {
      if (mounted.active && revision === mounted.revision) {
        setTask(null)
        setFailed(true)
      }
      return false
    }
  }
  return { task, failed, update }
}
