import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import createClient from 'openapi-fetch'
import { z } from 'zod'
import type { paths as FocusPaths } from '@steady/native-session/focus'
import type { paths as SsoPaths } from '@steady/native-session/sso'
import type { Account, Credentials } from '../ipc'

const tokens = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1) })
const identity = z.object({ id: z.uuid(), email: z.string().min(1) })

function httpsBase(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Для входа нужен HTTPS-адрес сервисов Steady.')
  }
  return url.href.replace(/\/$/, '')
}

export class AccountSession {
  private readonly file = join(app.getPath('userData'), 'account-session.enc')
  private pending = false
  private accessToken: Promise<string | null> | undefined

  constructor(private readonly origins: { sso: string; focus: string }) {}

  private async account(accessToken: string): Promise<Account | null> {
    const client = createClient<FocusPaths>({ baseUrl: httpsBase(this.origins.focus) })
    const { data, response } = await client.GET('/account', {
      headers: { Authorization: 'Bearer ' + accessToken },
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    })
    if (response.status === 401) return null
    if (!response.ok) throw new Error('Focus недоступен. Попробуйте ещё раз.')
    return identity.parse(data)
  }

  private async restoreAccessToken(): Promise<string | null> {
    let encrypted: Buffer
    try {
      encrypted = await readFile(this.file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
    const { result } = await safeStorage.decryptStringAsync(encrypted)
    const saved = tokens.parse(JSON.parse(result))
    return saved.access_token
  }

  async current(): Promise<Account | null> {
    this.accessToken ??= this.restoreAccessToken().catch((error: unknown) => {
      this.accessToken = undefined
      throw error
    })
    const access = await this.accessToken
    return access ? this.account(access) : null
  }

  async signIn(input: Credentials): Promise<Account | null> {
    if (this.pending) throw new Error('Вход уже выполняется.')
    this.pending = true
    try {
      const client = createClient<SsoPaths>({ baseUrl: httpsBase(this.origins.sso) })
      const { data, response } = await client.POST('/sessions', {
        body: input,
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
      if (response.status === 401) return null
      if (!response.ok) throw new Error('Не удалось войти. Попробуйте ещё раз.')
      const issued = tokens.parse(data)
      const account = await this.account(issued.access_token)
      if (!account) throw new Error('Focus не подтвердил аккаунт.')
      if (!(await safeStorage.isAsyncEncryptionAvailable()))
        throw new Error('Хранилище ключей недоступно.')
      const temp = this.file + '.' + randomUUID()
      try {
        await writeFile(temp, await safeStorage.encryptStringAsync(JSON.stringify(issued)), {
          mode: 0o600,
          flag: 'wx',
        })
        await rename(temp, this.file)
      } finally {
        await rm(temp, { force: true })
      }
      this.accessToken = Promise.resolve(issued.access_token)
      return account
    } finally {
      this.pending = false
    }
  }
}
