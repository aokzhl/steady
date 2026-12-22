import { rmSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Removes the file of the demo task that versions before real guest tasks kept in the profile.
 * Its value is not carried over: the guest starts with an empty Today.
 */
export function removeDemoTask(profile: string) {
  for (const suffix of ['', '-journal', '-wal', '-shm'])
    rmSync(join(profile, 'demo-task.sqlite' + suffix), { force: true })
}
