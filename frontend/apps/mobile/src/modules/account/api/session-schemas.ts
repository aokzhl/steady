import { z } from 'zod'

export const tokenPair = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
})
export const account = z.object({ id: z.uuid(), email: z.string().min(1) })
/** A token of the device session for one other service: PowerSync or the Assistant. */
export const exchangedToken = z.object({
  token: z.string().min(1),
  expires_in: z.number().int().positive(),
})
const revisions = z.record(z.string(), z.number().int().positive())
export const taskChangeOutcomes = z.object({
  outcomes: z.array(
    z.discriminatedUnion('status', [
      z.object({ id: z.uuid(), status: z.literal('applied'), revisions }),
      z.object({
        id: z.uuid(),
        status: z.literal('rejected'),
        reason: z.enum(['refused', 'invalid']).optional(),
      }),
      z.object({
        id: z.uuid(),
        status: z.literal('conflict'),
        confirmed: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
        revisions,
      }),
    ]),
  ),
})
