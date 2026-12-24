import { expect, test, vi } from 'vitest'
import { leaveTitle } from './title-edit'
import { createTitleSaver } from './title-saver'

/** The field of a title, which saves itself as it loses the focus. */
function field(typed: string) {
  const saveField = createTitleSaver()
  const refused = vi.fn()
  const save = () =>
    saveField({
      typed: () => typed,
      blocked: () => null,
      write: async () => true,
      saved: () => {},
      refused,
    })
  return { save, focus: vi.fn(), refused }
}

test.each([
  { order: 'before the press ends', settled: true },
  { order: 'while the details are closing', settled: false },
])('a title refused $order keeps the user in its field', async ({ settled }) => {
  const title = field(' ')
  const close = vi.fn()
  // The press takes the focus from the field first.
  const left = title.save()
  if (settled) await left
  await leaveTitle(title, close)
  await left
  expect(title.refused).toHaveBeenCalled()
  expect(title.focus).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
})

test.each([true, false])('a valid title lets the user go, saved before: %s', async (settled) => {
  const title = field('Утром')
  const close = vi.fn()
  const left = title.save()
  if (settled) await left
  await leaveTitle(title, close)
  expect(close).toHaveBeenCalledOnce()
  expect(title.focus).not.toHaveBeenCalled()
})
