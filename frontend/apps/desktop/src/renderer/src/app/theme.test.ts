import { expect, test } from 'vitest'

import { followSystemTheme } from './theme'

function fakeAppearance(dark: boolean) {
  const listeners = new Set<() => void>()
  const media = {
    matches: dark,
    addEventListener: (_type: 'change', listener: () => void) => listeners.add(listener),
  }
  const classes = new Set<string>()
  const root = {
    dataset: {} as DOMStringMap,
    classList: {
      toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
    },
  }
  return {
    media,
    root,
    theme: () => ({ data: root.dataset.colorTheme, dark: classes.has('dark') }),
    change(next: boolean) {
      media.matches = next
      for (const listener of listeners) listener()
    },
  }
}

test('the window takes the system appearance at start and follows its changes', () => {
  const appearance = fakeAppearance(false)
  followSystemTheme(appearance.root, appearance.media)
  expect(appearance.theme()).toEqual({ data: 'light', dark: false })

  appearance.change(true)
  expect(appearance.theme()).toEqual({ data: 'dark', dark: true })

  appearance.change(false)
  expect(appearance.theme()).toEqual({ data: 'light', dark: false })
})
