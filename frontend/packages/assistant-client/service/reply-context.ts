import type { components } from '@steady/native-session/assistant'
import type { Seen } from '@steady/stores/assistant-api'
import { localDay } from '@steady/task-sync/task-list'
import { formatPlannedTime, minutesOfDay } from '@steady/task-sync/task-row'
import type { FunctionSpace } from './functions.ts'

export type ReplyContext = components['schemas']['ClientContext']

/** The most projects and labels the service takes. */
const mostNamed = 1000

const named = (items: readonly { id: string; name: string }[]) =>
  items.slice(0, mostNamed).map(({ id, name }) => ({ id, name }))

/** What the model has to know of this Mac to understand «завтра», the name of a project and «эту задачу». */
export async function replyContext(space: FunctionSpace, seen: Seen | null): Promise<ReplyContext> {
  const { projects, labels } = await space.readAssignable()
  const now = new Date()
  return {
    today: localDay(now),
    time: formatPlannedTime(minutesOfDay(now)),
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
    projects: named(projects),
    labels: named(labels),
    seen,
  }
}
