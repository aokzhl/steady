import { expect, test } from 'vitest'

import type { Profile, TaskSpace } from './index.ts'
import { profileId } from './model/derived-id.ts'
import {
  normalProfileName,
  profileDeliveryNote,
  profileInitial,
  profileLabel,
  profileNameProblem,
} from './model/profile.ts'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, accountB, testSpaces } from './tooling/test-spaces.ts'
import { when } from './tooling/watches.ts'

const spaces = testSpaces()
const profileOf = (tasks: TaskSpace, expected?: (profile: Profile) => boolean) =>
  when<Profile>((...on) => tasks.watchProfile(...on), expected)

test('a guest and each account have a name of their own, which stays over a restart', async () => {
  const guest = spaces.open('guest')
  expect(await profileOf(guest)).toEqual({ name: null, delivery: { state: 'local' }, revision: 1 })
  await guest.setProfileName('  Гостья  ')
  expect(await profileOf(guest)).toMatchObject({ name: 'Гостья', delivery: { state: 'local' } })
  expect(await guest.unsentChanges()).toBe(0)
  const a = spaces.open(accountA)
  expect(await profileOf(a)).toMatchObject({ name: null, delivery: { state: 'confirmed' } })
  await a.setProfileName('Анна')
  expect(await a.unsentChanges()).toBe(1)
  expect(await profileOf(spaces.open(accountB))).toMatchObject({ name: null })
  await spaces.closeAll()
  expect(await profileOf(spaces.open('guest'))).toMatchObject({ name: 'Гостья' })
  expect((await profileOf(spaces.open(accountA))).name).toBe('Анна')
  // An empty name is none.
  const again = spaces.open('guest')
  await again.setProfileName('  ')
  expect(await profileOf(again)).toMatchObject({ name: null })
})

test('the name of an account goes to its other devices and back', async () => {
  const focus = fakeFocus()
  const [mac, phone] = [device('mac', focus), device('phone', focus)]
  await mac.setProfileName('Анна')
  await sync(mac, focus)
  await sync(phone, focus)
  expect(await profileOf(phone)).toEqual({
    ...{ name: 'Анна', delivery: { state: 'confirmed' }, revision: 2 },
  })
  await phone.setProfileName('Аня')
  await phone.setProfileName('Аня К.')
  await sync(phone, focus)
  await sync(mac, focus)
  expect(await profileOf(mac)).toMatchObject({ name: 'Аня К.', delivery: { state: 'confirmed' } })
  await mac.setProfileName('')
  await sync(mac, focus)
  await sync(phone, focus)
  expect(await profileOf(phone)).toMatchObject({ name: null, delivery: { state: 'confirmed' } })
  expect(focus.rows.has(profileId(accountA))).toBe(true)
})

test('the first names of two devices offline are one row, and two different ones conflict', async () => {
  const focus = fakeFocus()
  const [mac, phone] = [device('mac', focus), device('phone', focus)]
  await mac.setProfileName('Анна')
  await sync(mac, focus)
  // The phone has not heard of that name.
  focus.online = false
  await phone.setProfileName('Аня')
  expect(await profileOf(phone)).toMatchObject({ delivery: { state: 'pending' } })
  focus.online = true
  await sync(phone, focus)
  expect([...focus.rows.values()].filter(({ table }) => table === 'profiles')).toHaveLength(1)
  const kept = await profileOf(phone)
  expect(kept).toMatchObject({ name: 'Аня', delivery: { state: 'conflict' } })
  expect(profileDeliveryNote(kept.delivery)).toBe('Конфликт: на сервере другое имя')
  await sync(mac, focus)
  expect(await profileOf(mac)).toMatchObject({ name: 'Анна', delivery: { state: 'confirmed' } })
  // The next name goes to Focus in its place, as the user knows of the other one: also the same again.
  await phone.setProfileName('Аня')
  expect(await profileOf(phone)).toMatchObject({ name: 'Аня', delivery: { state: 'pending' } })
  await sync(phone, focus)
  await sync(mac, focus)
  for (const tasks of [mac, phone])
    expect(await profileOf(tasks)).toMatchObject({ name: 'Аня', delivery: { state: 'confirmed' } })
})

test('a new name ends a conflict before the checkpoint too', async () => {
  const focus = fakeFocus()
  const [mac, phone] = [device('mac', focus), device('phone', focus)]
  await mac.setProfileName('Анна')
  await sync(mac, focus)
  await phone.setProfileName('Аня')
  await expect.poll(() => phone.unsentChanges(), { timeout: 15_000 }).toBe(0)
  expect(await profileOf(phone)).toMatchObject({ delivery: { state: 'conflict' } })
  await phone.setProfileName('Анна К.')
  await sync(phone, focus)
  expect(await profileOf(phone)).toMatchObject({
    ...{ name: 'Анна К.', delivery: { state: 'confirmed' }, revision: 3 },
  })
  expect(focus.rows.get(profileId(accountA))!.values.display_name).toBe('Анна К.')
})

test('a refused name does not lock the profile', async () => {
  const focus = fakeFocus()
  const [mac, phone] = [device('mac', focus), device('phone', focus)]
  const refuse = async (name: string) => {
    focus.respond = () => 'invalid'
    await mac.setProfileName(name)
    await expect.poll(() => mac.unsentChanges(), { timeout: 15_000 }).toBe(0)
    focus.respond = null
  }
  // The first name, whose refused row is still on the device, and then after a checkpoint.
  for (const checkpoint of [false, true]) {
    await refuse('Плохое')
    if (checkpoint) await sync(mac, focus)
    const { name, delivery } = await profileOf(mac)
    expect([name, delivery.state]).toEqual(['Плохое', 'rejected'])
    expect(profileDeliveryNote(delivery)).toBe('Не отправлено: сервер не принял данные')
    await mac.setProfileName(checkpoint ? 'Анна' : 'Аня')
    await sync(mac, focus)
    expect(await profileOf(mac)).toMatchObject({ delivery: { state: 'confirmed' } })
    if (!checkpoint) focus.rows.clear()
    if (!checkpoint) await sync(mac, focus)
  }
  await sync(phone, focus)
  expect(await profileOf(phone)).toMatchObject({ name: 'Анна' })
  // And a change of a name that is there.
  await refuse('Плохое')
  await mac.setProfileName('Анна К.')
  await sync(mac, focus)
  expect(await profileOf(mac)).toMatchObject({ name: 'Анна К.', delivery: { state: 'confirmed' } })
  // Named on the other device after a refusal here: the next name is a change of that one.
  focus.rows.clear()
  await sync(mac, focus)
  await sync(phone, focus)
  await refuse('Плохое')
  await phone.setProfileName('Телефон')
  await sync(phone, focus)
  await sync(mac, focus)
  await mac.setProfileName('Мак')
  await sync(mac, focus)
  expect(focus.rows.get(profileId(accountA))!.values.display_name).toBe('Мак')
})

test('a change begun before another device renamed it is a conflict, not a silent change', async () => {
  const focus = fakeFocus()
  const [mac, phone] = [device('mac', focus), device('phone', focus)]
  await mac.setProfileName('Анна')
  await sync(mac, focus)
  await sync(phone, focus)
  const { revision } = await profileOf(phone)
  await mac.setProfileName('Анна К.')
  await sync(mac, focus)
  await sync(phone, focus)
  await phone.setProfileName('Аня', revision)
  await sync(phone, focus)
  expect(await profileOf(phone)).toMatchObject({ name: 'Аня', delivery: { state: 'conflict' } })
  expect(focus.rows.get(profileId(accountA))!.values.display_name).toBe('Анна К.')
})

test('a name has at most 48 characters, and without one the email or the guest shows', async () => {
  const guest = spaces.open('guest')
  expect(profileNameProblem('🦊'.repeat(48))).toBeNull()
  expect(profileNameProblem('')).toBeNull()
  // Nothing to see is no name, as in Focus.
  for (const empty of ['\u0085', '\u200b', ' \u2060\ufeff ', '\u3164', '\u200d'.repeat(60)]) {
    expect(profileNameProblem(empty)).toBeNull()
    expect(normalProfileName(empty)).toBeNull()
  }
  expect(normalProfileName(' ❤️ Аня\u200b ')).toBe('❤️ Аня\u200b')
  const long = 'я'.repeat(49)
  expect(profileNameProblem(long)).toBe('Сократите имя до 48 символов. Сейчас 49.')
  await expect(guest.setProfileName(long)).rejects.toThrow('Сократите имя до 48 символов.')
  expect(profileLabel('Анна', 'a@example.test')).toBe('Анна')
  expect(profileLabel(null, 'a@example.test')).toBe('a@example.test')
  expect(profileLabel(null, null)).toBe('Гость')
  expect(['анна', '🦊 Лис', ''].map(profileInitial)).toEqual(['А', '🦊', ''])
})
