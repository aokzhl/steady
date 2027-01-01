import type { App } from 'electron'

type LinkedApp = Pick<App, 'on' | 'quit' | 'requestSingleInstanceLock'>

/** How long a copy that is not alone waits for the address it may have been opened with, in ms. */
const patience = 1000

type AppLinksPorts = {
  app: LinkedApp
  /** Whether an address is one of Steady. */
  isOwn: (address: string) => boolean
}

/**
 * The addresses the system opens Steady with. They may come before the app is ready, and to another copy of it
 * than the one that runs: the copy hands them over and quits.
 */
export function createAppLinks({ app, isOwn }: AppLinksPorts) {
  const early: string[] = []
  let take = (address: string): void => {
    early.push(address)
  }
  // Before anything else, or the address that starts the app is missed.
  app.on('open-url', (event, address) => {
    event.preventDefault()
    if (isOwn(address)) take(address)
  })
  return {
    /** Hears every address from now on, and the ones that came before. */
    listen(listener: (address: string) => void) {
      take = listener
      for (const address of early.splice(0)) listener(address)
    },
    /**
     * What another copy was opened with, for `second-instance`, or this one. Apart from a Mac, as where CI checks
     * the app, the address is in the arguments.
     */
    handedOver(argv: string[], data: unknown) {
      const given =
        typeof data === 'object' && data !== null && 'address' in data ? data.address : null
      const address = typeof given === 'string' ? given : argv.find(isOwn)
      if (address !== undefined && isOwn(address)) take(address)
    },
    /** For a copy that is not alone: gives the address to the one that runs, and quits. */
    handOver() {
      // Such a copy never becomes ready, and macOS names the address a moment after the launch.
      const timer = setTimeout(() => app.quit(), patience)
      take = (address) => {
        clearTimeout(timer)
        app.requestSingleInstanceLock({ address })
        app.quit()
      }
      const [address] = early
      if (address !== undefined) take(address)
    },
  }
}
