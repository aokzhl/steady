import { expect, test, vi } from 'vitest'
import { TitleGuard } from './title-edit'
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
  const guard = new TitleGuard()
  const focus = vi.fn()
  guard.setEdit({ save, focus })
  return { guard, save, focus, refused }
}

test.each([
  { order: 'before the press ends', settled: true },
  { order: 'while the details are closing', settled: false },
])('a title refused $order keeps the user in its field', async ({ settled }) => {
  const { guard, save, focus, refused } = field(' ')
  const close = vi.fn()
  // The press takes the focus from the field first.
  const left = save()
  if (settled) await left
  guard.after(close)
  await vi.waitFor(() => expect(focus).toHaveBeenCalledOnce())
  expect(refused).toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
})

test.each([true, false])('a valid title lets the user go, saved before: %s', async (settled) => {
  const { guard, save, focus } = field('Утром')
  const close = vi.fn()
  const left = save()
  if (settled) await left
  guard.after(close)
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(focus).not.toHaveBeenCalled()
})

test('without an edit the user goes at once', () => {
  const { guard } = field('Утром')
  guard.setEdit(null)
  const close = vi.fn()
  guard.after(close)
  expect([close.mock.calls.length, guard.isEditing]).toEqual([1, false])
})
