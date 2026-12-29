import type { Writable } from 'node:stream'

/**
 * Lets the app outlive whoever reads its output: a closed terminal, or a check that was killed. Without a listener
 * the next line of a log is an uncaught error, and Electron shows a window about it, again for each line.
 */
export function outliveOutput(
  outputs: readonly Pick<Writable, 'on'>[],
  /** The output is closed; it may be called for each line. */
  onClosed: () => void,
) {
  for (const output of outputs) output.on('error', onClosed)
}
