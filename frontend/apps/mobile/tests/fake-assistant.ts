import type { AssistantApi } from '@steady/stores/assistant'
import { createScripted, readRecording } from '@steady/stores/testing-assistant'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (name: string) =>
  readFileSync(join(__dirname, `../../../../contracts/assistant-streams/${name}.json`), 'utf8')
const create = () => createScripted({ fn: ((run: never) => jest.fn(run)) as never, read })

/** What a test of the service has recorded, with the ids of a reply, its message and its answer. */
export const recording = (name: string, ...ids: string[]) => readRecording(read, name, ...ids)

type Session = { taskOwner: (scope: unknown) => string }

/**
 * Stands in for the network of the Assistant and the functions of the model, each account with a service of its
 * own: the test opens, cuts and feeds the connections of `serviceOf`.
 */
export const assistants = {
  services: new Map<string, ReturnType<typeof create>>(),
  reset: () => assistants.services.clear(),
}
export function serviceOf(account: string) {
  const service = assistants.services.get(account) ?? create()
  assistants.services.set(account, service)
  return service
}

/** `createAssistant` of `@steady/assistant-client`, whose every call names the scope of an account. */
export const createAssistant = ({ session }: { session: Session }) =>
  new Proxy(
    {},
    {
      get:
        (_target, name: keyof AssistantApi) =>
        (scope: unknown, ...given: unknown[]) => {
          const { api } = serviceOf(session.taskOwner(scope))
          return (api[name] as (...args: unknown[]) => unknown)(...given)
        },
    },
  )
