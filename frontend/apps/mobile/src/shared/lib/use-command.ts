import { Command } from '@steady/stores'
import { useEffect, useState } from 'react'

type CommandProps<Input, Result> = {
  send: (input: Input) => Promise<Result>
  /** Not called once the component is gone: what the user has opened since is not its own. */
  onDone?: ((result: Result, input: Input) => void) | undefined
}

function createCommand<Input, Result>(first: CommandProps<Input, Result>, overlaps: boolean) {
  let latest = first
  let isThere = false
  return {
    command: new Command<Input, Result>((input) => latest.send(input), {
      overlaps,
      onDone: (result, input) => {
        if (isThere) latest.onDone?.(result, input)
      },
    }),
    /** Goes by `next` from now on. */
    follow(next: CommandProps<Input, Result>) {
      latest = next
    },
    appear() {
      isThere = true
      return () => {
        isThere = false
      }
    },
  }
}

/** `Command` for as long as the component is there; it always sends by the last render. */
export function useCommand<Input = void, Result = void>(
  send: CommandProps<Input, Result>['send'],
  {
    onDone,
    overlaps = false,
  }: Pick<CommandProps<Input, Result>, 'onDone'> & {
    /** See `Command`. */
    overlaps?: boolean
  } = {},
) {
  const [own] = useState(() => createCommand({ send, onDone }, overlaps))
  useEffect(() => own.follow({ send, onDone }))
  useEffect(() => own.appear(), [own])
  return own.command
}
