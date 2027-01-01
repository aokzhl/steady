import { expect, test, vi } from 'vitest'

import { createAppLinks } from './app-links'

const own = 'app.steady.desktop:/sign-in?code=c0de'

function launched() {
  let open!: (event: { preventDefault: () => void }, address: string) => void
  const app = {
    on: vi.fn((_event: string, listener: typeof open) => (open = listener)),
    quit: vi.fn(),
    requestSingleInstanceLock: vi.fn((_data?: unknown) => false),
  }
  const links = createAppLinks({
    app: app as unknown as Parameters<typeof createAppLinks>[0]['app'],
    isOwn: (address) => address.startsWith('app.steady.desktop:'),
  })
  return {
    ...{ app, links },
    open: (address: string) => open({ preventDefault: () => {} }, address),
  }
}

test('an address that starts the app waits until somebody hears it', () => {
  const { links, open } = launched()
  open(own)
  open('https://example.test/')
  const heard: string[] = []
  links.listen((address) => heard.push(address))
  expect(heard).toEqual([own])
  open(own + '2')
  expect(heard).toEqual([own, own + '2'])
})

test('another copy of the app hands its address to the one that runs and quits', () => {
  vi.useFakeTimers()
  try {
    const copy = launched()
    copy.links.handOver()
    // macOS names it only after the copy has found that it is not alone.
    copy.open(own)
    expect(copy.app.requestSingleInstanceLock).toHaveBeenCalledExactlyOnceWith({ address: own })
    expect(copy.app.quit).toHaveBeenCalledOnce()
    // One that was opened without an address has nothing to hand over.
    const bare = launched()
    bare.links.handOver()
    expect(bare.app.quit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(bare.app.requestSingleInstanceLock).not.toHaveBeenCalled()
    expect(bare.app.quit).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})

test('the app that runs takes only addresses of its own from another copy', () => {
  const running = launched()
  const heard: string[] = []
  running.links.listen((address) => heard.push(address))
  running.links.handedOver(['Steady'], { address: own })
  running.links.handedOver(['Steady', own], undefined)
  running.links.handedOver(['Steady', '--flag'], null)
  running.links.handedOver(['Steady'], { address: 'https://example.test/' })
  expect(heard).toEqual([own, own])
})
