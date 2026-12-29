import type { components } from '@steady/native-session/assistant'
import type { Repeat } from '@steady/task-sync'
import { z } from 'zod'

/** A repeat as the model writes it. */
export const repeat = z
  .strictObject({
    kind: z.enum(['daily', 'weekdays', 'days', 'weekly']),
    days: z.array(z.int().min(1).max(7)).max(7).default([]),
  } satisfies Record<keyof components['schemas']['Repeat'], z.ZodType>)
  .transform(({ kind, days }): Repeat => (kind === 'days' ? { kind, days } : { kind }))
