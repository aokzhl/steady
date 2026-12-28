// The stand of tooling/stand.sh as the sections of the check see it.
import { execFileSync } from 'node:child_process'

export const env = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}`)
  return value
}
/** The day of the check, and the one after it. */
export const day = '2026-12-10'
export const nextDay = '2026-12-11'
export const accountA = {
  id: env('STEADY_TEST_ACCOUNT_ID'),
  email: env('STEADY_TEST_EMAIL'),
  password: env('STEADY_TEST_PASSWORD'),
}
export const accountB = {
  id: env('STEADY_TEST_ACCOUNT_ID_B'),
  email: env('STEADY_TEST_EMAIL_B'),
  password: env('STEADY_TEST_PASSWORD_B'),
}
export type Origins = { sso: string; focus: string; sync: string }
export const stand: Origins = {
  sso: env('STEADY_SSO_ORIGIN'),
  focus: env('STEADY_FOCUS_ORIGIN'),
  sync: env('STEADY_SYNC_ORIGIN'),
}

export function focusSql(sql: string) {
  return execFileSync('docker', [
    'exec',
    env('STEADY_POSTGRES_CONTAINER'),
    'psql',
    '-X',
    '-q',
    '-tA',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    'focus',
    '-d',
    'focus',
    '-c',
    sql,
  ])
    .toString()
    .trim()
}
