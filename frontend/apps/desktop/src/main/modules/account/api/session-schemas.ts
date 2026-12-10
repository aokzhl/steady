import { z } from 'zod'

export const tokenPair = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
})
export const identity = z.object({ id: z.uuid(), email: z.string().min(1) })
export const syncToken = z.object({
  token: z.string().min(1),
  expires_in: z.number().int().positive(),
})
export const taskChangeOutcomes = z.object({
  outcomes: z.array(z.object({ id: z.uuid(), status: z.enum(['applied', 'rejected']) })),
})
