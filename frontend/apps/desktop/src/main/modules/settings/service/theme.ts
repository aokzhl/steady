import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { z } from 'zod'

import { themes, type Theme } from '../../../../ipc'

const record = z.object({ theme: z.literal(themes) })

type Appearance = { themeSource: Theme }

/**
 * The theme of the windows of this Mac, one for the guest and every account, in `settings.json` of `profile`. It
 * is applied to `appearance` at once, before a window opens. A file that cannot be read is «Как в системе».
 */
export function createThemeSetting(profile: string, appearance: Appearance) {
  const file = join(profile, 'settings.json')
  function stored(): Theme {
    try {
      return record.parse(JSON.parse(readFileSync(file, 'utf8'))).theme
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('Steady theme', error)
      return 'system'
    }
  }
  let theme = stored()
  appearance.themeSource = theme
  let last: Promise<unknown> = Promise.resolve()

  async function write(next: Theme) {
    const temp = file + '.' + randomUUID()
    try {
      await writeFile(temp, JSON.stringify({ theme: next }), { flag: 'wx', flush: true })
      await rename(temp, file)
    } finally {
      await rm(temp, { force: true })
    }
    theme = next
    appearance.themeSource = next
  }

  return {
    read: () => theme,
    /** Keeps the theme and then shows it; fails without a change. */
    choose(next: Theme): Promise<void> {
      const written = last.then(() => write(next))
      last = written.catch(() => {})
      return written
    },
  }
}
