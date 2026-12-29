import type { Transaction } from '@powersync/common'

import type { Theme, ThemePort } from '../model/proposed-tools.ts'

type Write = <T>(command: (tx: Transaction) => Promise<T>) => Promise<T>
type Change = { from: Theme; to: Theme }

const clear = (tx: Transaction, proposal: string) =>
  tx.execute('UPDATE proposals SET theme = NULL WHERE id = ?', [proposal])

/**
 * Changes the theme of the device together with the file of the account, which does not have it (#340). The change
 * is noted in the row of the Proposal first. Then the transaction of the decision removes the note, and the theme
 * is written as its last step: a theme that cannot be kept takes the transaction back. A note that is still there
 * tells that the transaction did not end, by an error or by a crash, and the theme goes back to what it was.
 */
export function openThemeChange(port: ThemePort | null, write: Write) {
  async function takeBack(proposal: string, { from, to }: Change) {
    // Unless the user has chosen another one since.
    if (port?.read() === to) await port.choose(from)
    await write((tx) => clear(tx, proposal))
  }
  /** The changes go one after another: each notes the theme the last one has left. */
  let last: Promise<unknown> = Promise.resolve()
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const next = last.catch(() => {}).then(run)
    last = next
    return next
  }

  return {
    /** The theme of the device; null where it cannot be changed. */
    read: () => port?.read() ?? null,
    /** Runs `command` in a transaction, with the theme `to` if it tells that it is done. */
    write: <T>(
      proposal: string,
      to: Theme | undefined,
      command: (tx: Transaction) => Promise<{ isDone: boolean; answer: T }>,
    ): Promise<T> =>
      inTurn(async () => {
        const from = port?.read()
        const change = from && to && from !== to ? { from, to } : null
        if (change)
          await write((tx) =>
            tx.execute('UPDATE proposals SET theme = ? WHERE id = ?', [
              JSON.stringify(change),
              proposal,
            ]),
          )
        try {
          return await write(async (tx) => {
            const { isDone, answer } = await command(tx)
            if (change) await clear(tx, proposal)
            if (change && isDone) await port!.choose(change.to)
            return answer
          })
        } catch (error) {
          // It stays noted for the next start if this fails too.
          if (change) await takeBack(proposal, change).catch(() => {})
          throw error
        }
      }),
    /** Takes back what a crash has left half done, as the space opens. */
    async recover() {
      const noted = await write((tx) =>
        tx.getAll<{ id: string; theme: string }>(
          'SELECT id, theme FROM proposals WHERE theme IS NOT NULL',
        ),
      )
      for (const { id, theme } of noted) await takeBack(id, JSON.parse(theme) as Change)
    },
  }
}
