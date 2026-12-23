import type { WebContents } from 'electron'

/** Which channels a window may use: the ones of the tasks and the account, or the ones of the panel. */
export type TrustedChannels = 'window' | 'panel'

type TrustedPage = {
  /** The page itself; null while its window is not open. */
  contents: () => Pick<WebContents, 'mainFrame'> | null
  url: string
  origin: string
}
type Sender = Pick<Electron.IpcMainInvokeEvent, 'sender' | 'senderFrame'>

/**
 * The pages main answers, each only on its own channels: its main frame, at its own address. So the panel of the
 * session cannot read the tasks or the account, whatever it asks for.
 */
export function createTrustedSenders(pages: Record<TrustedChannels, TrustedPage>) {
  return (event: Sender, channels: TrustedChannels) => {
    const { contents, url, origin } = pages[channels]
    const frame = event.senderFrame
    const page = contents()
    if (
      !frame ||
      !page ||
      event.sender !== page ||
      frame !== page.mainFrame ||
      frame.origin !== origin ||
      frame.url !== url
    )
      throw new Error('Unrecognized request sender')
  }
}
