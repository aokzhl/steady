import type { Account, Credentials, Tokens, SessionState } from '../model/session-state.ts'

export type SessionVault = {
  read(): Promise<SessionState>
  write(state: SessionState): Promise<void>
}

/** sso knows the email and the password, but the code from its letter has not been entered yet. */
export class EmailNotConfirmed extends Error {}

export type SessionApi = {
  /** Null refuses the email or the password; `EmailNotConfirmed` is thrown for a right pair. */
  signIn(credentials: Credentials): Promise<Tokens | null>
  refresh(refreshToken: string): Promise<Tokens | null>
  account(accessToken: string): Promise<Account | null>
  revoke(refreshToken: string): Promise<void>
}
