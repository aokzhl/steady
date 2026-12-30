import { readFileSync } from 'node:fs'
import { vi } from 'vitest'
import { createScripted, readRecording } from './scripted-assistant.ts'

const read = (name: string) =>
  readFileSync(
    new URL(`../../../../contracts/assistant-streams/${name}.json`, import.meta.url),
    'utf8',
  )

/** What the service itself has sent, with the ids of a reply, its message and its answer. */
export const recording = (name: string, ...ids: string[]) => readRecording(read, name, ...ids)

export const createService = () =>
  createScripted({ fn: vi.fn as Parameters<typeof createScripted>[0]['fn'], read })
