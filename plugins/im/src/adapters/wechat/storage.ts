import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { credentialRef, isCredentialRefName, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import type { WeChatAccountCredentials } from './protocol.js'

const TOKEN_REF_PREFIX = 'WECHAT_ILINK_TOKEN_'

export interface WeChatCredentialStore {
  resolve(ref: CredentialRef): Promise<{ value: string } | undefined>
  set?(ref: CredentialRef, value: string): Promise<void>
  describe?(ref: CredentialRef): Promise<{ writable?: boolean }>
}

interface StoredAccountRecord {
  accountId: string
  /** Present for legacy plaintext accounts or when no writable credential store is mounted. */
  token?: string
  /** Stable credential reference when the bot token is stored in `ctx.credentials`. */
  tokenRef?: string
  baseUrl: string
  userId?: string
}

interface AccountDocument {
  version: 1
  accounts: Record<string, StoredAccountRecord>
  cursors: Record<string, string>
  contextTokens: Record<string, string>
}

const EMPTY_DOCUMENT: AccountDocument = { version: 1, accounts: {}, cursors: {}, contextTokens: {} }

/** Stable POSIX credential reference name for one WeChat iLink account token. */
export function wechatTokenCredentialRef(accountId: string): string {
  const sanitized = accountId.replace(/[^A-Za-z0-9]+/gu, '_').replace(/^_+|_+$/gu, '').toUpperCase()
  if (sanitized.length === 0) {
    const digest = createHash('sha256').update(accountId).digest('hex').slice(0, 16).toUpperCase()
    return `${TOKEN_REF_PREFIX}${digest}`
  }
  const needsSuffix = /[^A-Za-z0-9]/u.test(accountId) || sanitized.length > 48
  if (!needsSuffix) return `${TOKEN_REF_PREFIX}${sanitized}`
  const digest = createHash('sha256').update(accountId).digest('hex').slice(0, 8).toUpperCase()
  return `${TOKEN_REF_PREFIX}${sanitized.slice(0, 40)}_${digest}`
}

function parseDocument(text: string): AccountDocument {
  const parsed = JSON.parse(text) as Partial<AccountDocument>
  if (parsed.version !== 1 || !plainRecord(parsed.accounts)
    || !plainRecord(parsed.cursors) || !plainRecord(parsed.contextTokens)) {
    throw new Error('wechat: account document has an unsupported format')
  }
  const accounts: Record<string, StoredAccountRecord> = {}
  for (const [accountId, account] of Object.entries(parsed.accounts)) {
    if (!plainRecord(account) || account.accountId !== accountId
      || !nonEmptyString(account.baseUrl) || !optionalString(account.userId)) {
      throw new Error('wechat: account document contains an invalid account')
    }
    const hasToken = account.token !== undefined
    const hasTokenRef = account.tokenRef !== undefined
    if (hasToken && !nonEmptyString(account.token)) {
      throw new Error('wechat: account document contains an invalid account')
    }
    if (hasTokenRef && (!nonEmptyString(account.tokenRef) || !isCredentialRefName(account.tokenRef))) {
      throw new Error('wechat: account document contains an invalid account')
    }
    if (!hasToken && !hasTokenRef) {
      throw new Error('wechat: account document contains an invalid account')
    }
    const record: StoredAccountRecord = {
      accountId,
      baseUrl: account.baseUrl,
      ...(hasToken ? { token: account.token as string } : {}),
      ...(hasTokenRef ? { tokenRef: account.tokenRef as string } : {}),
      ...(account.userId === undefined ? {} : { userId: account.userId as string }),
    }
    accounts[accountId] = record
  }
  return { version: 1, accounts, cursors: stringRecord(parsed.cursors),
    contextTokens: stringRecord(parsed.contextTokens) }
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function contextKey(accountId: string, userId: string): string {
  return createHash('sha256').update(JSON.stringify([accountId, userId])).digest('hex')
}

function stringRecord(record: Record<string, unknown>): Record<string, string> {
  for (const value of Object.values(record)) {
    if (typeof value !== 'string') throw new Error('wechat: account document contains a non-string state value')
  }
  return record as Record<string, string>
}

/** Owner-only account, cursor, and reply-context persistence. */
export class WeChatAccountStore {
  private writeTail: Promise<void> = Promise.resolve()
  private readonly resolvedTokens = new Map<string, string>()

  private constructor(
    private readonly filename: string,
    private readonly document: AccountDocument,
    private credentials?: WeChatCredentialStore,
  ) {}

  static async open(channelHome: string, credentials?: WeChatCredentialStore): Promise<WeChatAccountStore> {
    const filename = join(channelHome, 'accounts.json')
    let document: AccountDocument
    try {
      document = parseDocument(await readFile(filename, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      document = structuredClone(EMPTY_DOCUMENT)
    }
    const store = new WeChatAccountStore(filename, document, credentials)
    await store.refreshCredentials(credentials)
    return store
  }

  /** Attach or refresh the optional credential service and resolve stored token refs. */
  async refreshCredentials(credentials?: WeChatCredentialStore): Promise<boolean> {
    this.credentials = credentials
    let changed = false
    for (const [accountId, stored] of Object.entries(this.document.accounts)) {
      const previous = this.resolvedTokens.get(accountId)
      const next = await this.readTokenForRecord(stored)
      if (next !== undefined) {
        this.resolvedTokens.set(accountId, next)
      } else if (credentials !== undefined) {
        this.resolvedTokens.delete(accountId)
      }
      if (next !== previous) changed = true
    }
    return changed
  }

  /** Resolve the live bot token for one account, preferring `ctx.credentials` with legacy fallback. */
  async resolveToken(accountId: string): Promise<string | undefined> {
    const stored = this.document.accounts[accountId]
    if (this.credentials !== undefined) {
      const ref = stored?.tokenRef ?? wechatTokenCredentialRef(accountId)
      try {
        const resolved = await this.credentials.resolve(credentialRef(ref))
        if (nonEmptyString(resolved?.value)) {
          this.resolvedTokens.set(accountId, resolved.value)
          return resolved.value
        }
      } catch {
        // Fall through to cached or legacy plaintext token so transient provider errors do not drop login state.
      }
    }
    return this.resolvedTokens.get(accountId) ?? stored?.token
  }

  /** Known credential references owned by stored accounts. */
  credentialRefs(): string[] {
    return Object.values(this.document.accounts).map(
      account => account.tokenRef ?? wechatTokenCredentialRef(account.accountId),
    )
  }

  accounts(selected: readonly string[]): WeChatAccountCredentials[] {
    const accounts: WeChatAccountCredentials[] = []
    for (const stored of Object.values(this.document.accounts)) {
      const token = this.resolvedTokens.get(stored.accountId) ?? stored.token
      if (!nonEmptyString(token)) continue
      accounts.push({
        accountId: stored.accountId,
        token,
        baseUrl: stored.baseUrl,
        ...(stored.userId === undefined ? {} : { userId: stored.userId }),
      })
    }
    return selected.length === 0 ? accounts : accounts.filter(account => selected.includes(account.accountId))
  }

  tokens(): string[] {
    return this.accounts([]).map(account => account.token)
  }

  cursor(accountId: string): string {
    return this.document.cursors[accountId] ?? ''
  }

  contextToken(accountId: string, userId: string): string | undefined {
    return this.document.contextTokens[contextKey(accountId, userId)]
  }

  async saveAccount(account: WeChatAccountCredentials): Promise<void> {
    const ref = wechatTokenCredentialRef(account.accountId)
    let storedInCredentials = false
    if (this.credentials?.set !== undefined) {
      try {
        const branded = credentialRef(ref)
        const writable = this.credentials.describe === undefined
          ? true
          : (await this.credentials.describe(branded)).writable !== false
        if (writable) {
          await this.credentials.set(branded, account.token)
          storedInCredentials = true
        }
      } catch {
        storedInCredentials = false
      }
    }
    this.document.accounts[account.accountId] = storedInCredentials
      ? {
          accountId: account.accountId,
          tokenRef: ref,
          baseUrl: account.baseUrl,
          ...(account.userId === undefined ? {} : { userId: account.userId }),
        }
      : {
          accountId: account.accountId,
          token: account.token,
          baseUrl: account.baseUrl,
          ...(account.userId === undefined ? {} : { userId: account.userId }),
        }
    this.resolvedTokens.set(account.accountId, account.token)
    await this.persist()
  }

  async saveCursor(accountId: string, cursor: string): Promise<void> {
    this.document.cursors[accountId] = cursor
    await this.persist()
  }

  async saveContextToken(accountId: string, userId: string, token: string): Promise<void> {
    this.document.contextTokens[contextKey(accountId, userId)] = token
    await this.persist()
  }

  async drain(): Promise<void> {
    await this.writeTail
  }

  private async readTokenForRecord(stored: StoredAccountRecord): Promise<string | undefined> {
    if (this.credentials !== undefined) {
      const ref = stored.tokenRef ?? wechatTokenCredentialRef(stored.accountId)
      try {
        const resolved = await this.credentials.resolve(credentialRef(ref))
        if (nonEmptyString(resolved?.value)) return resolved.value
      } catch {
        // Fall back transparently to legacy plaintext token if present.
      }
    }
    return nonEmptyString(stored.token) ? stored.token : undefined
  }

  private async persist(): Promise<void> {
    const snapshot = `${JSON.stringify(this.document, null, 2)}\n`
    const write = this.writeTail.then(async () => {
      await writeFileAtomic(this.filename, snapshot, { mode: 0o600, dirMode: 0o700 })
    })
    this.writeTail = write.catch(() => undefined)
    await write
  }
}
