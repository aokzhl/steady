export type Credentials = { email: string; password: string }
export type Account = { id: string; email: string }
export type Tokens = { access_token: string; refresh_token: string }
export type SessionState = { tokens: Tokens | null; pendingRevocations: string[] }
