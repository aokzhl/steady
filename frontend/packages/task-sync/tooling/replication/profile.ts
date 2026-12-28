import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { untilFirstLoad, type Profile } from '../../index.ts'
import { profileId } from '../../model/derived-id.ts'
import { schemaBeforeProfiles } from '../legacy-client.ts'
import type { Devices } from './devices.ts'
import { waitFor, profileOf, delivered, details } from './shown.ts'
import { accountA, accountB, day, focusSql } from './stand.ts'

/**
 * The name of the profile travels as one row, two first names conflict until a new one, B gets none and can
 * give none, and a client from before the names gets no row it does not know.
 */
export async function profile(at: Devices) {
  const { link, macA, phoneA } = at

  // The name of the profile (#238). The first names of two devices are one row, and another one is a conflict
  // that a new name ends.
  const isKept = (name: string | null, state: string) => (profile: Profile) =>
    profile.name === name && profile.delivery.state === state
  await profileOf(macA, isKept(null, 'confirmed'))
  await link.offline()
  await phoneA.setProfileName('Аня')
  await macA.setProfileName('Анна')
  await delivered(macA)
  await profileOf(macA, isKept('Анна', 'confirmed'))
  await profileOf(phoneA, isKept('Аня', 'pending'))
  await link.online()
  await profileOf(phoneA, isKept('Аня', 'conflict'))
  const names = () =>
    focusSql(`SELECT id || ' ' || display_name FROM profiles WHERE owner_id = '${accountA.id}'`)
  assert.equal(names(), profileId(accountA.id) + ' Анна')
  await phoneA.setProfileName('Анна К.')
  await profileOf(phoneA, isKept('Анна К.', 'confirmed'))
  await profileOf(macA, isKept('Анна К.', 'confirmed'))

  // B gets no name of A and cannot give A one.
  const namesOfB = at.device('names-of-b')
  assert.equal((await namesOfB.session.signIn(accountB))?.id, accountB.id)
  const spaceOfB = namesOfB.open(accountB.id)
  await untilFirstLoad(spaceOfB)
  await profileOf(spaceOfB, isKept(null, 'confirmed'))
  const foreign = {
    id: randomUUID(),
    table: 'profiles',
    op: 'put',
    row_id: profileId(accountA.id),
    data: { display_name: 'Борис' },
  } as const
  assert.deepEqual(await namesOfB.applyTaskChanges([foreign]), [
    { id: foreign.id, status: 'rejected', reason: 'invalid' },
  ])
  await spaceOfB.close()

  // The client of the build before gets no name and works on.
  const nameless = at.device('before-profiles')
  assert.equal((await nameless.session.signIn(accountA))?.id, accountA.id)
  const beforeProfiles = nameless.openEarlier(schemaBeforeProfiles, {
    deleted_tasks: '1',
    subtasks: '1',
    series: '1',
    weeks: '1',
    time_results: '1',
  })
  const known = await macA.createTask({ title: 'Для прежней сборки', day })
  await waitFor(async () => (await beforeProfiles.list(day)).some(({ id }) => id === known.id))
  assert.equal(await beforeProfiles.unknown('profiles'), 0)
  await beforeProfiles.mark(known.id, true)
  await details(macA, ({ completed }) => completed, known.id)
  await beforeProfiles.close()

  // An empty name takes it away on both.
  await macA.setProfileName('')
  await profileOf(phoneA, isKept(null, 'confirmed'))
  assert.equal(names(), '')
}
