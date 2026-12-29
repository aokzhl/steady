// Ids of rows that come from others: the UUIDv5 of a pair, with the id of the first one as
// the namespace and the id of the second one as the name. Two devices that make the row offline make
// one row, and Focus refuses any other id. Pure: no platform has a hash that is both synchronous and
// the same everywhere.

const bytesOf = (uuid: string) =>
  (uuid.replaceAll('-', '').match(/../g) ?? []).map((byte) => parseInt(byte, 16))

const rotate = (word: number, by: number) => (word << by) | (word >>> (32 - by))

/** The state of SHA-1 after the block of 64 bytes that begins at `from`. */
function hashBlock(state: readonly number[], message: DataView, from: number): number[] {
  const words = Array.from({ length: 16 }, (_, index) => message.getInt32(from + index * 4))
  for (let i = 16; i < 80; i++)
    words.push(rotate(words[i - 3]! ^ words[i - 8]! ^ words[i - 14]! ^ words[i - 16]!, 1))
  let [a = 0, b = 0, c = 0, d = 0, e = 0] = state
  words.forEach((word, i) => {
    let mixed = b ^ c ^ d
    if (i < 20) mixed = (b & c) | (~b & d)
    else if (i >= 40 && i < 60) mixed = (b & c) | (b & d) | (c & d)
    const constant = [0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xca62c1d6][Math.floor(i / 20)]!
    const next = (rotate(a, 5) + mixed + e + constant + word) | 0
    ;[a, b, c, d, e] = [next, a, rotate(b, 30), c, d]
  })
  return [a, b, c, d, e].map((word, index) => (word + state[index]!) | 0)
}

/** The first 16 bytes of the SHA-1 of a message. */
function sha1(message: readonly number[]): number[] {
  const blocks = Math.ceil((message.length + 9) / 64)
  const padded = new DataView(new ArrayBuffer(blocks * 64))
  ;[...message, 0x80].forEach((byte, index) => padded.setUint8(index, byte))
  padded.setUint32(blocks * 64 - 4, message.length * 8)
  let state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]
  for (let block = 0; block < blocks; block += 1) state = hashBlock(state, padded, block * 64)
  const digest = new DataView(new ArrayBuffer(16))
  state.slice(0, 4).forEach((word, index) => digest.setInt32(index * 4, word))
  return Array.from({ length: 16 }, (_, index) => digest.getUint8(index))
}

const pairId = (namespace: string, second: string) => namedId(namespace, second.toLowerCase())

/** The UUIDv5 of an ASCII name. */
function namedId(namespace: string, name: string): string {
  const codes = [...name].map((character) => character.charCodeAt(0))
  const digest = sha1([...bytesOf(namespace), ...codes])
  digest[6] = (digest[6]! & 0x0f) | 0x50
  digest[8] = (digest[8]! & 0x3f) | 0x80
  const hex = digest.map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

/** The id of the row of `task_labels` that gives the task `task` the label `label` (spec #140). */
export const labelLinkId = (task: string, label: string) => pairId(task, label)

/** The id of the only row of `profiles` of an account; the guest's never leaves its file. */
export const profileId = (owner: string | null) =>
  owner === null ? '00000000-0000-4000-8000-000000000238' : pairId(owner, 'profile')

/**
 * The id of a Proposal of the Assistant: of the call `call` of a function in the message `message` of a chat. The
 * model gives its calls ids of its own, which are ASCII and may be the same in another chat.
 */
export const proposalId = (message: string, call: string) => namedId(message, call)

/** The ids of the rows of a new task. */
export type NewTaskIds = { task: string; occurrence: string; child: (index: number) => string }

/** The ids of the task that a Proposal has in its place `index`: every device makes the same rows of it. */
export function proposedTaskIds(proposal: string, index: number): NewTaskIds {
  const task = pairId(proposal, `task/${index}`)
  return {
    task,
    occurrence: pairId(task, 'occurrence'),
    child: (child) => pairId(task, `child/${child}`),
  }
}

/** The id of a project or a label that a Proposal has in the place `name`, as `label/0`. */
export const proposedEntityId = (proposal: string, name: string) => pairId(proposal, name)

/** A subtask by its task, and the occurrence of its parent that an occurrence of it belongs to. */
export type ChildPlace = { task: string; parent: string }

const childIds = new Map<string, string>()
const childPlaces = new Map<string, ChildPlace>()

/**
 * The id of the occurrence of the subtask `child` that belongs to the one of its parent. Each one is
 * made once, as the ones of `occurrenceId`.
 */
export function childOccurrenceId(child: string, parentOccurrence: string): string {
  const pair = child + parentOccurrence
  const known = childIds.get(pair)
  if (known !== undefined) return known
  const id = pairId(child, parentOccurrence)
  childIds.set(pair, id)
  childPlaces.set(id, { task: child, parent: parentOccurrence })
  return id
}

/** What an id `childOccurrenceId` has made is of, as `occurrencePlace` tells it of a day. */
export const childPlace = (id: string): ChildPlace | null => childPlaces.get(id) ?? null

/** What an occurrence of a series is of: a day of its rule, or a week, named by its Monday. */
export type SeriesPeriod = 'day' | 'week'

/** An occurrence of a series by what it is of, wherever it was moved to: the day or the Monday `on`. */
export type SeriesSource = { period: SeriesPeriod; on: string }

export type OccurrencePlace = SeriesSource & { task: string }

const occurrenceIds = new Map<string, string>()
const occurrencePlaces = new Map<string, OccurrencePlace>()

/**
 * The id of the occurrence of the series `task` that its rule gives for `source`. The kind of the
 * period is in it: the week of a Monday is not the day of it. Each one is made once: a list asks for
 * the same ones after every change.
 */
export function occurrenceId(task: string, { period, on }: SeriesSource): string {
  const name = `${period}/${on}`
  const known = occurrenceIds.get(task + name)
  if (known !== undefined) return known
  const id = pairId(task, name)
  occurrenceIds.set(task + name, id)
  occurrencePlaces.set(id, { task, period, on })
  return id
}

/**
 * The task and the source of an id `occurrenceId` has made, which nothing else tells until the
 * occurrence has a row; null for any other id. A client has only ids a space gave it, and those were
 * made here.
 */
export const occurrencePlace = (id: string): OccurrencePlace | null =>
  occurrencePlaces.get(id) ?? null
