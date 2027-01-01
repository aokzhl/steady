import type { Account } from '@steady/native-session'
import { newPasswordProblem } from '@steady/native-session'
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'

import { googleChannels, type GoogleReturn } from '../../../../ipc'
import type { createGoogleSignIn } from './google-sign-in'

type GoogleChannelsPorts = {
  google: ReturnType<typeof createGoogleSignIn>
  assertWindow: (event: IpcMainInvokeEvent) => void
  /** The device has entered an account: the space of the one before closes. */
  onEntered: (account: Account) => Promise<void>
  /** What the browser has brought and no window has taken yet. */
  takeReturn: () => GoogleReturn | null
}

const code = z.string().regex(/^\d{6}$/)
const entry = z.strictObject({
  email: z.string().min(1).max(320),
  code,
  password: z.string().refine((password) => newPasswordProblem(password) === null),
})

/** What the window may ask of the sign-in through Google. None of it takes or gives a token or a secret. */
export function handleGoogleChannels(
  ipc: Pick<IpcMain, 'handle'>,
  { google, assertWindow, onEntered, takeReturn }: GoogleChannelsPorts,
) {
  function handle<T>(channel: string, schema: z.ZodType<T>, answer: (input: T) => unknown) {
    ipc.handle(channel, (event, input: unknown) => {
      assertWindow(event)
      const parsed = schema.safeParse(input)
      // The error goes to the log, so it does not name the input.
      if (!parsed.success) throw new Error('Проверьте введённые данные.')
      return answer(parsed.data)
    })
  }
  const nothing = z.undefined()
  handle(googleChannels.start, z.enum(['signIn', 'link']), google.start)
  handle(googleChannels.cancel, nothing, google.cancel)
  handle(googleChannels.takeReturn, nothing, takeReturn)
  handle(googleChannels.sendEmailCode, nothing, google.sendEmailCode)
  handle(googleChannels.confirmEmail, code, google.confirmEmail)
  handle(googleChannels.createAccount, nothing, google.createAccount)
  handle(googleChannels.enter, nothing, async () => {
    const entered = await google.enter()
    if (entered) await onEntered(entered)
    return entered
  })
  handle(googleChannels.linkPending, nothing, google.linkPending)
  handle(googleChannels.readMethods, nothing, google.readMethods)
  handle(googleChannels.unlink, nothing, google.unlink)
  handle(googleChannels.requestPasswordCode, entry.shape.email, google.requestPasswordCode)
  handle(googleChannels.setPassword, entry, google.setPassword)
}
