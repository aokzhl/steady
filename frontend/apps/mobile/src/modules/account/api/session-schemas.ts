import { z } from 'zod'

export const tokenPair = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
})
export const account = z.object({ id: z.uuid(), email: z.string().min(1) })
