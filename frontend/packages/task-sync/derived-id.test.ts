import { expect, test } from 'vitest'

import { childOccurrenceId, labelLinkId, proposalId } from './model/derived-id.ts'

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

test.each([
  ['call_AbC', 'cc59915a-cebc-585b-b65a-5f49264b58bb'],
  // The longest name of one block, the shortest of two and the longest the service takes.
  ['x'.repeat(39), '235e0373-6c41-5a5d-85e0-4716410feffe'],
  ['x'.repeat(40), 'c7202e83-fa6f-5f26-a4a5-a4f06ddbf0b2'],
  ['call_' + 'z'.repeat(123), 'a3b75fbf-0a1d-5317-aec7-a7c3379334c3'],
])('the id of a Proposal is the UUIDv5 of its call: %s', (call, id) => {
  expect(proposalId('7d3f0c52-9d43-4c0e-8a55-0f6f1a2b3c4d', call)).toBe(id)
})
