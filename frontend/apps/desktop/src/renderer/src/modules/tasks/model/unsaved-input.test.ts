import { expect, test, vi } from 'vitest'

import { holdUnsavedInput, mayLeave, onUnsavedQuestion } from './unsaved-input'

vi.mock('@/shared/api', () => ({ setUnsavedInput: vi.fn(async () => {}) }))

test('leaving the space saves the input and asks only about what could not be saved', async () => {
  let broken = false
  let written = 0
  const release = holdUnsavedInput(async () => {
    if (!broken) written += 1
    return !broken
  })
  const asked: string[] = []
  let answer = false
  const stop = onUnsavedQuestion(async (leaving) => {
    asked.push(leaving)
    return answer
  })
  try {
    expect(await mayLeave('space')).toBe(true)
    expect(written).toBe(1)
    expect(asked).toEqual([])

    broken = true
    expect(await mayLeave('space')).toBe(false)
    answer = true
    expect(await mayLeave('window')).toBe(true)
    expect(asked).toEqual(['space', 'window'])
  } finally {
    stop()
    release()
  }
  // Nothing is held, so there is nothing to lose or to ask about.
  expect(await mayLeave('space')).toBe(true)
  expect(asked).toHaveLength(2)
})

test('input that could not be saved is not left behind without an answer', async () => {
  const release = holdUnsavedInput(async () => false)
  try {
    expect(await mayLeave('space')).toBe(false)
  } finally {
    release()
  }
})
