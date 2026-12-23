import { expect, test } from 'vitest'

import { createTrustedSenders } from './trusted-senders'

const frameAt = (url: string) => ({ url, origin: 'file://' })
const pageAt = (url: string) => ({ mainFrame: frameAt(url) })
const [windowUrl, panelUrl] = ['file:///out/index.html', 'file:///out/panel.html']
const [window, panel] = [pageAt(windowUrl), pageAt(panelUrl)]
let open: typeof panel | null = panel

const assert = createTrustedSenders({
  window: { contents: () => window as never, url: windowUrl, origin: 'file://' },
  panel: { contents: () => open as never, url: panelUrl, origin: 'file://' },
})
const from = (page: ReturnType<typeof pageAt>, frame: unknown = page.mainFrame) =>
  ({ sender: page, senderFrame: frame }) as unknown as Parameters<typeof assert>[0]

test('each page has the channels of its own alone', () => {
  expect(() => assert(from(window), 'window')).not.toThrow()
  expect(() => assert(from(panel), 'panel')).not.toThrow()
  // The tasks and the account are not for the panel.
  expect(() => assert(from(panel), 'window')).toThrow('Unrecognized request sender')
  expect(() => assert(from(window), 'panel')).toThrow('Unrecognized request sender')
})

test('another frame, address or window is refused', () => {
  expect(() => assert(from(window, frameAt(windowUrl)), 'window')).toThrow()
  expect(() => assert(from(window, null), 'window')).toThrow()
  const moved = pageAt('https://example.test/')
  const elsewhere = createTrustedSenders({
    window: { contents: () => moved as never, url: windowUrl, origin: 'file://' },
    panel: { contents: () => null, url: panelUrl, origin: 'file://' },
  })
  expect(() => elsewhere(from(moved), 'window')).toThrow()
  open = null
  expect(() => assert(from(panel), 'panel')).toThrow()
  open = panel
})
