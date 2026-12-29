import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { longestMessage, type AskedReply, type ReplyUpdate } from '@steady/stores/assistant-api'
import { z } from 'zod'
import {
  followReplyChannel,
  hasAssistantChannel,
  leaveReplyChannel,
  readChatChannel,
  replyUpdateChannel,
  startReplyChannel,
  stopReplyChannel,
} from '../../../../ipc'
import type { Assistant } from './assistant'

type AssistantPorts = {
  assistant: Assistant
  /** Refuses whoever is not the window. */
  assertWindow: (event: IpcMainInvokeEvent) => void
}

const id = z.uuid()
const asked = z.strictObject({
  id,
  message: z.strictObject({ id, text: z.string().min(1).max(longestMessage) }),
} satisfies Record<keyof AskedReply, z.ZodType>)
const start = z.tuple([id, asked, id])
const follow = z.tuple([id, id, z.int().min(0), id])

/** Answers the chat of the window; the result ends every reply it listens to, once its page is gone. */
export function handleAssistantChannels(
  ipc: Pick<IpcMain, 'handle'>,
  { assistant, assertWindow }: AssistantPorts,
) {
  const heard = new Map<string, () => void>()
  function leave(watch: string) {
    heard.get(watch)?.()
    heard.delete(watch)
  }
  const handle = (
    channel: string,
    run: (sender: IpcMainInvokeEvent['sender'], ...args: unknown[]) => unknown,
  ) =>
    ipc.handle(channel, (event, ...args: unknown[]) => {
      assertWindow(event)
      return run(event.sender, ...args)
    })
  const sendTo = (sender: IpcMainInvokeEvent['sender'], watch: string) => (update: ReplyUpdate) => {
    if (!sender.isDestroyed()) sender.send(replyUpdateChannel, watch, update)
  }
  handle(hasAssistantChannel, () => assistant.isThere)
  handle(readChatChannel, (_sender, scope, chat) => assistant.readChat(scope, id.parse(chat)))
  handle(startReplyChannel, (sender, scope, ...rest) => {
    const [chat, request, watch] = start.parse(rest)
    heard.set(watch, assistant.startReply(scope, chat, request, sendTo(sender, watch)))
  })
  handle(followReplyChannel, (sender, scope, ...rest) => {
    const [chat, reply, after, watch] = follow.parse(rest)
    heard.set(watch, assistant.followReply(scope, chat, reply, after, sendTo(sender, watch)))
  })
  handle(stopReplyChannel, (_sender, scope, chat, reply) =>
    assistant.stopReply(scope, id.parse(chat), id.parse(reply)),
  )
  handle(leaveReplyChannel, (_sender, watch) => {
    if (typeof watch === 'string') leave(watch)
  })
  return () => [...heard.keys()].forEach(leave)
}
