import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const recordings = join(import.meta.dirname, '../../contracts/assistant-streams')

const dayAfter = (day, count) =>
  new Date(Date.parse(day + 'T00:00:00Z') + count * 86_400_000).toISOString().slice(0, 10)

/** What stands in the recordings for the days, the project and the label the client has told of, and for its tasks. */
function namesOf({ today, projects, labels, seen }, { task, found }) {
  // Unless the check has named one, it is the task the chat was opened from.
  const meant = task ?? (seen?.kind === 'task' ? seen.id : null)
  const weekDay = new Date(today + 'T00:00:00Z').getUTCDay()
  const next = (day) => dayAfter(today, ((day - weekDay + 6) % 7) + 1)
  return {
    ...(meant && { '{task}': meant }),
    '["{found}"]': JSON.stringify(found),
    ...{
      '{today}': today,
      '{tomorrow}': dayAfter(today, 1),
      '{wednesday}': next(3),
      '{monday}': next(1),
    },
    '"{project}"': JSON.stringify(projects[0]?.id ?? null),
    '["{label}"]': JSON.stringify(labels.slice(0, 1).map(({ id }) => id)),
  }
}

/**
 * The service of the Assistant for the checks. What it says is not written here: it replays the streams that the
 * tests of the service recorded (`mise run assistant:record`), so it cannot drift from the service. A new
 * scenario records its stream there and names it with `answersWith`. An account is in the beta and has consented
 * unless `isInBeta` or `isConsentGiven` tells otherwise.
 */
export function createAssistantFixture({ isInBeta = true, isConsentGiven = true } = {}) {
  /** The names of the recordings the next replies replay. */
  const next = []
  /** By the id of the chat, whose it is, when it was used and the replies in their order. */
  const chats = new Map()
  /** By the id of the account, whether it is in the beta and the version of the text it has consented to. */
  const accounts = new Map()
  /** What the service adds to the recorded text: any change of it asks again. */
  let revision = ''
  const listeners = new Set()
  /** The requests for a reply, to tell a repeated one from a new one. */
  const asked = []
  const stopped = []
  /** After which event each connection that goes on with a reply has asked for more. */
  const followed = []
  let isReachable = true
  /** The task the model has found, by its id. */
  let task = null
  /** The tasks a reply names when the client has not just found any. */
  let named = []
  function foundIn(results) {
    const found = results.flatMap(({ output }) => (output?.tasks ?? []).map(({ id }) => id))
    return found.length > 0 ? found : named
  }

  const read = async (name) => JSON.parse(await readFile(join(recordings, name + '.json'), 'utf8'))
  /** A recorded part with the ids of the reply, and the days, the project, the label and the tasks of the client. */
  const ofReply = (reply, part) =>
    JSON.parse(
      Object.entries(reply.names).reduce(
        (text, [name, value]) => text.replaceAll(name, value),
        JSON.stringify(part),
      ),
    )

  const shownAccess = async () => {
    const access = await read('access')
    access.consent.version += revision
    access.consent.purpose += revision
    return access
  }
  async function accountOf(id) {
    if (!accounts.has(id)) {
      const { version } = (await shownAccess()).consent
      accounts.set(id, { isInBeta, consent: isConsentGiven ? version : null })
    }
    return accounts.get(id)
  }
  async function accessOf(account) {
    const access = await shownAccess()
    return {
      ...{ ...access, in_beta: account.isInBeta },
      consent_given: account.consent === access.consent.version,
    }
  }
  /** Ends a reply that is written, as «Стоп», a withdrawal or a deletion do. */
  function endReplies(kept) {
    for (const reply of kept.replies) goOn(reply)
  }

  async function start(owner, chat, { id, message, tool_results: results = [], context }) {
    const kept = chats.get(chat) ?? { owner, replies: [] }
    const { replies } = kept
    const known = replies.find((reply) => reply.id === id)
    if (known) return known
    if (next.length === 0) throw new Error('The check has not named the next answer')
    const recording = await read(next.shift())
    if (recording.asked !== (message?.text ?? null))
      throw new Error('Recorded for: ' + recording.asked)
    if (recording.refused) return { refused: recording.refused }
    const last = replies.at(-1)
    // Another try takes the place of the one before.
    if (last && last.recording.chat.last_reply.status !== 'completed')
      if (last.message?.id === message?.id) replies.pop()
    // A reply that goes on after results writes the message that has the calls.
    const answer = message ? id : replies.at(-1).answer
    const names = {
      ...{
        '{reply}': id,
        '{answer}': answer,
        ...namesOf(context, { task, found: foundIn(results) }),
      },
      ...(message && { '"id":"message"': JSON.stringify({ id: message.id }).slice(1, -1) }),
    }
    const reply = {
      ...{ id, message, results, answer, names, recording },
      sent: recording.waits_after ?? recording.events.length,
    }
    replies.push(reply)
    chats.set(chat, kept)
    if (message) kept.usedAt = Date.now()
    return reply
  }
  /** The chat as the service keeps it: each result is at its call, whichever request has brought it. */
  function messagesOf(replies) {
    const messages = []
    for (const reply of replies) {
      for (const { tool_call_id: call, output, error } of reply.results) {
        // The recorded calls have the same id each time: the last one is meant.
        const part = messages.flatMap(({ parts }) => parts).findLast((p) => p.toolCallId === call)
        if (error === undefined) Object.assign(part, { state: 'output-available', output })
        else Object.assign(part, { state: 'output-error', errorText: error })
      }
      // A question with choices is answered by the message after it.
      for (const part of reply.message ? (messages.at(-1)?.parts ?? []) : [])
        if (part.type === 'tool-ask_choice' && part.state === 'input-available')
          Object.assign(part, {
            ...{ state: 'output-available', output: { status: 'answered_by_message' } },
          })
      const kept = ofReply(reply, reply.recording.chat.messages)
      if (reply.message) messages.push(...(isOver(reply) ? kept : kept.slice(0, 1)))
      else if (isOver(reply)) {
        const { parts } = kept.at(-1)
        // After the results it goes on from; it may end with calls of its own.
        const from = parts.findLastIndex(({ state }) => state?.startsWith('output-')) + 1
        messages.at(-1).parts.push(...parts.slice(from))
      }
    }
    return messages
  }
  /** Sends what is written after the number `after`, now and as it goes on. */
  function follow(reply, after, res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
    res.flushHeaders()
    const { events } = reply.recording
    const listener = { res, tell }
    let last = after
    function tell() {
      for (; last < reply.sent; last += 1) {
        const event = events[last]
        const data = typeof event === 'string' ? event : JSON.stringify(ofReply(reply, event))
        res.write(`id: ${last + 1}\ndata: ${data}\n\n`)
      }
      if (last < events.length) return
      listeners.delete(listener)
      res.end()
    }
    listeners.add(listener)
    res.on('close', () => listeners.delete(listener))
    tell()
  }
  const isOver = (reply) => reply.sent === reply.recording.events.length
  function goOn(reply) {
    reply.sent = reply.recording.events.length
    for (const { tell } of [...listeners]) tell()
  }
  const lastReply = () => [...chats.values()].at(-1).replies.at(-1)
  const chatThatBegins = (text) =>
    [...chats].find(([, { replies }]) => replies[0].message.text === text)
  /** Another device of `owner` asks in `chat`, and gets the whole recorded answer `name`. */
  async function askElsewhere(owner, chat, name) {
    const { asked: text } = await read(name)
    next.unshift(name)
    const today = new Date().toLocaleDateString('sv')
    const context = { today, projects: [], labels: [] }
    const message = { id: randomUUID(), text }
    goOn(await start(owner, chat, { id: randomUUID(), message, context }))
  }

  return {
    ...{ asked, stopped, followed },
    forgetFollowed: () => void (followed.length = 0),
    /** Whoever has not consented yet is asked from now on. */
    asksConsent: () => void (isConsentGiven = false),
    /** The model means this task from now on. */
    meansTask: (id) => void (task = id),
    meansTasks: (...ids) => void (named = ids),
    answersWith: (...names) => void next.push(...names),
    /** The team lets the account into the beta or out of it. */
    async setInBeta(account, isIn) {
      ;(await accountOf(account)).isInBeta = isIn
    },
    /** Another device of the account turns the Assistant off, and the ones that are open hear nothing of it. */
    async turnsOff(account) {
      ;(await accountOf(account)).consent = null
    },
    /** The text of the consent is another one from now on. */
    changesConsent: (added) => void (revision = added),
    /** The account has a chat from another device, with the whole recorded answer `name`; tells its id. */
    async hasChat(account, name) {
      const chat = randomUUID()
      await askElsewhere(account, chat, name)
      return chat
    },
    /** Another device goes on with the chat that begins with `text`, and the ones that show it hear nothing of it. */
    async goesOn(text, name) {
      const [chat, { owner }] = chatThatBegins(text)
      await askElsewhere(owner, chat, name)
    },
    /** The chat that begins with `text` was last used `days` ago. */
    ages(text, days) {
      const [, kept] = chatThatBegins(text)
      kept.usedAt -= days * 86_400_000
    },
    /** The model writes the rest of the last reply, whether or not anybody listens. */
    writeOn: () => goOn(lastReply()),
    /** Cuts every connection, and takes no new one until it is reachable again. */
    setReachable(reachable) {
      isReachable = reachable
      if (!reachable) for (const { res } of [...listeners]) res.destroy()
    },
    /** Answers a request under `/assistant` of the account with the id `account`; `url` is what follows it. */
    async handle(req, res, { account: owner, url, body }) {
      if (!isReachable) return res.destroy()
      const account = await accountOf(owner)
      const json = (status, data) =>
        res
          .writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify(data))
      const done = () => res.writeHead(204).end()
      if (url.pathname === '/access') return json(200, await accessOf(account))
      const own = [...chats].filter(([, kept]) => kept.owner === owner)
      if (url.pathname === '/consent') {
        if (req.method === 'DELETE') {
          account.consent = null
          for (const [key, kept] of own) {
            endReplies(kept)
            if (url.searchParams.get('delete_chats') === 'true') chats.delete(key)
          }
          return done()
        }
        if (!account.isInBeta) return json(403, { detail: 'not_in_beta' })
        const { consent } = await shownAccess()
        if (body.version !== consent.version) return json(409, { detail: 'consent_changed' })
        account.consent = body.version
        return json(200, await accessOf(account))
      }
      if (url.pathname === '/chats') {
        const past = own.toSorted(([, a], [, b]) => b.usedAt - a.usedAt)
        const listed = past.map(([key, { replies, usedAt }]) => ({
          ...{ id: key, title: replies[0].message.text },
          last_message_at: new Date(usedAt).toISOString(),
        }))
        return json(200, { chats: listed })
      }
      const [, chat, , id, action] = url.pathname.split('/').slice(1)
      if (req.method === 'POST' && !id) {
        const access = await accessOf(account)
        if (!access.in_beta) return json(403, { detail: 'not_in_beta' })
        if (!access.consent_given) return json(403, { detail: 'consent_required' })
        asked.push(body)
        const started = await start(owner, chat, body)
        if (!started.refused) return follow(started, 0, res)
        const { refused } = started
        // The recorded moment is long past.
        const midnight = new Date(new Date().setHours(24, 0, 0, 0)).toISOString()
        return json(refused.status, { ...refused.body, answers_again_at: midnight })
      }
      const kept = chats.get(chat)
      if (kept?.owner !== owner) return json(404, { detail: 'Not found' })
      const { replies } = kept
      if (req.method === 'DELETE') {
        endReplies(kept)
        chats.delete(chat)
        return done()
      }
      if (!id) {
        const last = replies.at(-1)
        const status = isOver(last) ? last.recording.chat.last_reply.status : 'running'
        const messages = messagesOf(replies)
        return json(200, { id: chat, messages, last_reply: { id: last.id, status } })
      }
      const reply = replies.find((known) => known.id === id)
      if (!reply) return json(404, { detail: 'Not found' })
      if (action === 'events') {
        const after = Number(url.searchParams.get('after') ?? 0)
        followed.push(after)
        return follow(reply, after, res)
      }
      stopped.push(id)
      goOn(reply)
      done()
    },
  }
}
