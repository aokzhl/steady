import type { Account, Credentials, Tokens, SessionState } from '../model/session-state.ts'

export type SessionVault = {
  read(): Promise<SessionState>
  write(state: SessionState): Promise<void>
}

export type SessionApi = {
  signIn(credentials: Credentials): Promise<Tokens | null>
  refresh(refreshToken: string): Promise<Tokens | null>
  account(accessToken: string): Promise<Account | null>
  revoke(refreshToken: string): Promise<void>
}
