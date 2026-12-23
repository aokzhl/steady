import { expect, test } from 'vitest'

import { childOccurrenceId, labelLinkId } from './model/derived-id.ts'

// The values of `uuid.uuid5` in Python, which Focus compares the ids with.
test('the id of a link is the UUIDv5 of the pair, the same as in Focus', () => {
  const task = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
  const label = '0b5e7a52-6d0f-4f3c-8f0e-1b7f6f7f3c11'
  expect(labelLinkId(task, label)).toBe('75454c80-7510-5aed-9413-0f99b1c6ebbd')
  // The occurrence of a subtask is of the pair of the subtask and the occurrence of its parent.
  expect(childOccurrenceId(task, label)).toBe('75454c80-7510-5aed-9413-0f99b1c6ebbd')
  expect(labelLinkId(task.toUpperCase(), label.toUpperCase())).toBe(labelLinkId(task, label))
  expect(
    labelLinkId('00000000-0000-4000-8000-000000000000', 'ffffffff-ffff-4fff-bfff-ffffffffffff'),
  ).toBe('a929dcad-b1b6-59c2-82b2-48682587ab7d')
})
