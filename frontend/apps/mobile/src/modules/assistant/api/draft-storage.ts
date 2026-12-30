import { Storage } from '@op-engineering/op-sqlite'
import { z } from 'zod'

let opened: Storage | null = null
const storage = () => (opened ??= new Storage({ name: 'assistant.sqlite' }))

const leftover = z.object({
  draft: z.string(),
  unsent: z.object({ id: z.string(), text: z.string() }).nullable(),
})
/** What the user would lose with the app: see `AssistantChat.leftover`. */
type Leftover = z.infer<typeof leftover>

/** What was left in the chat of an account, by its id; read at once. */
export function readLeftover(account: string): Leftover | null {
  const kept = storage().getItemSync(account)
  return kept ? leftover.parse(JSON.parse(kept)) : null
}

export const keepLeftover = (account: string, left: Leftover): void =>
  storage().setItemSync(account, JSON.stringify(left))
