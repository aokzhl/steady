// Ids of rows that come from others: the UUIDv5 of a pair, with the id of the first one as
// the namespace and the id of the second one as the name. Two devices that make the row offline make
// one row, and Focus refuses any other id. Pure: no platform has a hash that is both synchronous and
// the same everywhere.

const bytesOf = (uuid: string) =>
  (uuid.replaceAll('-', '').match(/../g) ?? []).map((byte) => parseInt(byte, 16))

const rotate = (word: number, by: number) => (word << by) | (word >>> (32 - by))

/** The first 16 bytes of the SHA-1 of a message that fits one block: up to 55 bytes. */
function shortSha1(message: readonly number[]): number[] {
  const block = new DataView(new ArrayBuffer(64))
  ;[...message, 0x80].forEach((byte, index) => block.setUint8(index, byte))
  block.setUint32(60, message.length * 8)
  const words = Array.from({ length: 16 }, (_, index) => block.getInt32(index * 4))
  for (let i = 16; i < 80; i++)
    words.push(rotate(words[i - 3]! ^ words[i - 8]! ^ words[i - 14]! ^ words[i - 16]!, 1))
  const start = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]
  let [a = 0, b = 0, c = 0, d = 0] = start
  let e = 0xc3d2e1f0
  words.forEach((word, i) => {
    let mixed = b ^ c ^ d
    if (i < 20) mixed = (b & c) | (~b & d)
    else if (i >= 40 && i < 60) mixed = (b & c) | (b & d) | (c & d)
    const constant = [0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xca62c1d6][Math.floor(i / 20)]!
    const next = (rotate(a, 5) + mixed + e + constant + word) | 0
    ;[a, b, c, d, e] = [next, a, rotate(b, 30), c, d]
  })
  const digest = new DataView(new ArrayBuffer(16))
  ;[a, b, c, d].forEach((word, index) => digest.setInt32(index * 4, word + start[index]!))
  return Array.from({ length: 16 }, (_, index) => digest.getUint8(index))
}

function pairId(namespace: string, second: string): string {
  const name = [...second.toLowerCase()].map((character) => character.charCodeAt(0))
  const digest = shortSha1([...bytesOf(namespace), ...name])
  digest[6] = (digest[6]! & 0x0f) | 0x50
  digest[8] = (digest[8]! & 0x3f) | 0x80
  const hex = digest.map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

/** The id of the row of `task_labels` that gives the task `task` the label `label` (spec #140). */
export const labelLinkId = (task: string, label: string) => pairId(task, label)

/** The id of the occurrence of the subtask `child` that belongs to the one of its parent. */
export const childOccurrenceId = (child: string, parentOccurrence: string) =>
  pairId(child, parentOccurrence)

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
