import type { components } from '@steady/native-session/assistant'
import { deviceTimeZone, localDay } from '@steady/task-sync/proposal'
import { formatPlannedTime, minutesOfDay } from '@steady/task-sync/task-row'
import type { FunctionSpace } from './functions'

export type ReplyContext = components['schemas']['ClientContext']

/** The most projects and labels the service takes. */
const most = 1000

const named = (items: readonly { id: string; name: string }[]) =>
  items.slice(0, most).map(({ id, name }) => ({ id, name }))

/** What the model has to know of this Mac to understand «завтра» and the name of a project. */
export async function replyContext(space: FunctionSpace): Promise<ReplyContext> {
  const { projects, labels } = await space.readAssignable()
  const now = new Date()
  return {
    today: localDay(now),
    time: formatPlannedTime(minutesOfDay(now)),
    time_zone: deviceTimeZone(),
    projects: named(projects),
    labels: named(labels),
  }
}
