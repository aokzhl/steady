import type { TaskDetails } from '@steady/task-sync'
import { tasksFor } from '@/modules/task-space'

/** One occurrence as it is now; null once it is gone. */
export async function readTask(owner: string, id: string) {
  let stop = () => {}
  try {
    return await new Promise<TaskDetails | null>((resolve, reject) => {
      stop = tasksFor(owner).watchTask(id, resolve, reject)
    })
  } finally {
    stop()
  }
}
