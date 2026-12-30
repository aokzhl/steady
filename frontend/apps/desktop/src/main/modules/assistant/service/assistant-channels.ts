import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { Assistant } from '@steady/assistant-client'
import {
  longestMessage,
  mostResults,
  type AskedReply,
  type FunctionCall,
  type ProposalDecision,
  type ReplyUpdate,
  type Seen,
} from '@steady/stores/assistant-api'
import type { AcceptedTasks, Repeat } from '@steady/task-sync'
import { projectColors } from '@steady/task-sync/project'
import { mostProposed } from '@steady/task-sync/proposal'
import { z } from 'zod'
import {
  decideProposalChannel,
  deleteChatChannel,
  followReplyChannel,
  giveConsentChannel,
  hasAssistantChannel,
  keepProposalToldChannel,
  leaveReplyChannel,
  listChatsChannel,
  openCallsChannel,
  readAccessChannel,
  readChatChannel,
  replyUpdateChannel,
  startReplyChannel,
  stopReplyChannel,
  withdrawConsentChannel,
} from '../../../../ipc'

type AssistantPorts = {
  assistant: Assistant
  /** Refuses whoever is not the window. */
  assertWindow: (event: IpcMainInvokeEvent) => void
}

const id = z.uuid()
/** The service takes no longer names of what is open. */
const longestSeen = 1000
/** The model makes it up; the service takes no longer ones. */
const callId = z.string().min(1).max(128)
const asked = z.strictObject({
  id,
  message: z.strictObject({ id, text: z.string().min(1).max(longestMessage) }).exactOptional(),
  results: z
    .array(
      z.union([
        z.strictObject({ call: callId, output: z.unknown() }),
        z.strictObject({ call: callId, error: z.string().min(1) }),
      ]),
    )
    .max(mostResults)
    .exactOptional(),
  seen: z
    .strictObject({
      kind: z.enum(['list', 'project', 'label', 'task', 'module']),
      ...{ id: z.string().min(1).max(200), name: z.string().max(longestSeen) },
    } satisfies Record<keyof Seen, z.ZodType>)
    .exactOptional(),
} satisfies Record<keyof AskedReply, z.ZodType>)
const functionCall = z.strictObject({
  ...{ message: id, call: callId, name: z.string(), input: z.unknown() },
  output: z.unknown().optional(),
  isAskedHere: z.boolean().exactOptional(),
} satisfies Record<keyof FunctionCall, z.ZodType>)
// The space checks the values themselves: here is only that they are of their types.
const repeat: z.ZodType<Repeat> = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['daily', 'weekdays', 'weekly']) }),
  z.strictObject({ kind: z.literal('days'), days: z.array(z.int()).max(7) }),
])
/** The place of a task or a subtask among the proposed ones. */
const place = z
  .int()
  .min(0)
  .max(mostProposed - 1)
/** What the model calls a task. */
const name = z.string().max(100)
const acceptedTask = z.strictObject({
  ...{
    index: place,
    title: z.string(),
    project: id.nullable(),
  },
  ...{ day: z.iso.date().nullable(), time: z.string().nullable(), labels: z.array(id) },
  ...{ repeat: repeat.nullable(), subtasks: z.array(z.string()) },
} satisfies Record<keyof AcceptedTasks['tasks'][number], z.ZodType>)
const decision: z.ZodType<ProposalDecision> = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('apply'),
    change: z.discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('create'),
        tasks: z.array(acceptedTask).max(mostProposed),
      }),
      z.strictObject({
        kind: z.literal('edit'),
        tasks: z
          .array(z.strictObject({ task: name, day: z.iso.date().nullable().exactOptional() }))
          .max(mostProposed),
      }),
      z.strictObject({
        kind: z.literal('subtasks'),
        subtasks: z.array(z.strictObject({ index: place, title: z.string() })).max(mostProposed),
      }),
      z.strictObject({
        kind: z.literal('delete'),
        ...{ tasks: z.array(name).max(mostProposed), stopSession: z.boolean() },
      }),
      z.strictObject({
        kind: z.literal('catalog'),
        changes: z
          .array(
            z.strictObject({
              ...{ index: place, name: z.string().exactOptional() },
              color: z
                .enum(projectColors.filter((color) => color !== null))
                .nullable()
                .exactOptional(),
            }),
          )
          .max(mostProposed),
      }),
      z.strictObject({ kind: z.enum(['repeat', 'timer', 'settings']) }),
    ]),
  }),
  z.strictObject({ kind: z.literal('decline'), byMessage: z.boolean() }),
  z.strictObject({ kind: z.literal('undo') }),
])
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
  handle(readAccessChannel, (_sender, scope) => assistant.readAccess(scope))
  handle(giveConsentChannel, (_sender, scope, version) =>
    assistant.giveConsent(scope, z.string().max(64).parse(version)),
  )
  handle(withdrawConsentChannel, (_sender, scope, deleteChats) =>
    assistant.withdrawConsent(scope, z.boolean().parse(deleteChats)),
  )
  handle(listChatsChannel, (_sender, scope) => assistant.listChats(scope))
  handle(deleteChatChannel, (_sender, scope, chat) => assistant.deleteChat(scope, id.parse(chat)))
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
  handle(openCallsChannel, (_sender, scope, calls) =>
    assistant.openCalls(scope, z.array(functionCall).parse(calls)),
  )
  handle(decideProposalChannel, (_sender, scope, call, chosen) =>
    assistant.decide(scope, functionCall.parse(call), decision.parse(chosen)),
  )
  handle(keepProposalToldChannel, (_sender, scope, call, version) =>
    assistant.keepTold(scope, functionCall.parse(call), z.int().parse(version)),
  )
  handle(leaveReplyChannel, (_sender, watch) => {
    if (typeof watch === 'string') leave(watch)
  })
  return () => [...heard.keys()].forEach(leave)
}
