import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import { describe, expect, it } from 'vitest'
import {
  WeChatAccountStore,
  wechatTokenCredentialRef,
  type WeChatCredentialStore,
} from '../../src/adapters/wechat/storage.js'

function memoryCredentials(writable = true): WeChatCredentialStore & { values: Map<string, string> } {
  const values = new Map<string, string>()
  return {
    values,
    async resolve(ref) {
      const value = values.get(String(ref))
      return value === undefined ? undefined : { value }
    },
    async describe() {
      return { writable }
    },
    async set(ref, value) {
      if (!writable) throw new Error('read-only credentials')
      values.set(String(ref), value)
    },
  }
}

describe('WeChatAccountStore', () => {
  it('restores accounts, cursors, and peer context tokens after restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-wechat-store-'))
    try {
      const store = await WeChatAccountStore.open(directory)
      await store.saveAccount({ accountId: 'account-a', token: 'secret-token', baseUrl: 'https://example.test' })
      await store.saveCursor('account-a', 'cursor-2')
      await store.saveContextToken('account-a', 'peer-a', 'context-3')

      const restored = await WeChatAccountStore.open(directory)

      expect(restored.accounts([])).toEqual([
        { accountId: 'account-a', token: 'secret-token', baseUrl: 'https://example.test' },
      ])
      expect(restored.cursor('account-a')).toBe('cursor-2')
      expect(restored.contextToken('account-a', 'peer-a')).toBe('context-3')
      expect((await readFile(join(directory, 'accounts.json'), 'utf8')).endsWith('\n')).toBe(true)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('selects only explicitly configured accounts', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-wechat-accounts-'))
    try {
      const store = await WeChatAccountStore.open(directory)
      await store.saveAccount({ accountId: 'a', token: 'one', baseUrl: 'https://a.test' })
      await store.saveAccount({ accountId: 'b', token: 'two', baseUrl: 'https://b.test' })

      expect(store.accounts(['b']).map(account => account.accountId)).toEqual(['b'])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('produces stable, collision-free POSIX credential refs', () => {
    const refA = wechatTokenCredentialRef('account-a')
    const refB = wechatTokenCredentialRef('account_a')
    const refC = wechatTokenCredentialRef('bot123')
    expect(refA.startsWith('WECHAT_ILINK_TOKEN_')).toBe(true)
    expect(refB.startsWith('WECHAT_ILINK_TOKEN_')).toBe(true)
    expect(refC).toBe('WECHAT_ILINK_TOKEN_BOT123')
    expect(isCredentialRefName(refA)).toBe(true)
    expect(isCredentialRefName(refB)).toBe(true)
    expect(isCredentialRefName(refC)).toBe(true)
    expect(refA).not.toBe(refB)
  })

  it('stores tokens in ctx.credentials without plaintext persistence and falls back to legacy accounts.json', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-wechat-creds-'))
    try {
      const creds = memoryCredentials(true)
      const store = await WeChatAccountStore.open(directory, creds)
      await store.saveAccount({
        accountId: 'bot-1@im.bot',
        userId: 'owner-1',
        token: 'ilink-secret-value',
        baseUrl: 'https://ilink.example.test',
      })

      const expectedRef = wechatTokenCredentialRef('bot-1@im.bot')
      expect(creds.values.get(expectedRef)).toBe('ilink-secret-value')
      const persisted = await readFile(join(directory, 'accounts.json'), 'utf8')
      expect(persisted).not.toContain('ilink-secret-value')
      expect(persisted).toContain(expectedRef)

      // Reopening with credentials restores the token transparently.
      const restored = await WeChatAccountStore.open(directory, creds)
      expect(restored.accounts([])).toEqual([{
        accountId: 'bot-1@im.bot',
        userId: 'owner-1',
        token: 'ilink-secret-value',
        baseUrl: 'https://ilink.example.test',
      }])

      // Rotating the token in ctx.credentials is picked up dynamically by resolveToken().
      creds.values.set(expectedRef, 'rotated-secret-value')
      await expect(restored.resolveToken('bot-1@im.bot')).resolves.toBe('rotated-secret-value')
      expect(restored.accounts([])[0]?.token).toBe('rotated-secret-value')

      // Legacy plaintext accounts.json stays readable even when credentials has no entry for it.
      const legacyDir = await mkdtemp(join(tmpdir(), 'dsh-wechat-legacy-'))
      try {
        await writeFile(join(legacyDir, 'accounts.json'), JSON.stringify({
          version: 1,
          accounts: {
            'legacy-bot': {
              accountId: 'legacy-bot',
              token: 'legacy-plaintext-token',
              baseUrl: 'https://legacy.example.test',
            },
          },
          cursors: {},
          contextTokens: {},
        }))
        const legacyStore = await WeChatAccountStore.open(legacyDir, memoryCredentials(true))
        expect(legacyStore.accounts([])).toEqual([{
          accountId: 'legacy-bot',
          token: 'legacy-plaintext-token',
          baseUrl: 'https://legacy.example.test',
        }])

        // Read-only credential provider transparently falls back to accounts.json on save.
        const readonlyStore = await WeChatAccountStore.open(legacyDir, memoryCredentials(false))
        await readonlyStore.saveAccount({
          accountId: 'fallback-bot',
          token: 'fallback-token',
          baseUrl: 'https://fallback.example.test',
        })
        const reopened = await WeChatAccountStore.open(legacyDir)
        expect(reopened.accounts(['fallback-bot'])[0]?.token).toBe('fallback-token')
      } finally {
        await rm(legacyDir, { recursive: true, force: true })
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
