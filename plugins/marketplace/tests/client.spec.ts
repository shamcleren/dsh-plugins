import { readFile } from 'node:fs/promises'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, name } from '../src/client/index.ts'
import { MarketplacePanel, RemoveControl } from '../src/client/MarketplacePanel.tsx'
import { en, zh, type LocaleKey } from '../src/client/locales.ts'
import type { MarketplaceRemote } from '../src/client/types.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

interface ButtonElementProps {
  disabled?: boolean
  onClick?: () => void
  children?: ReactNode
}

function collectButtons(node: ReactNode, out: ReactElement<ButtonElementProps>[] = []): ReactElement<ButtonElementProps>[] {
  if (Array.isArray(node)) {
    for (const child of node) collectButtons(child, out)
    return out
  }
  if (!isValidElement(node)) return out
  if (node.type === 'button') out.push(node as ReactElement<ButtonElementProps>)
  const children = (node.props as { children?: ReactNode }).children
  if (children !== undefined) collectButtons(children, out)
  return out
}

describe('Marketplace client bundle', () => {
  it('makes the market reachable on its bundle page and maps localized RPC error codes', async () => {
    const pages = new Map<string, { meta: Record<string, unknown>; render(): unknown }>()
    const call = vi.fn(async (_channel: string, endpoint: string) => {
      if (endpoint === 'beginOAuth') return { ok: false, error: { code: 'oauth-unconfigured', message: 'raw' } }
      return { ok: false, error: { code: 'source-untrusted', message: 'raw' } }
    })
    apply({
      effect: (callback: () => unknown) => { callback() },
      locale: { register: vi.fn(), bind: () => (key: LocaleKey) => en[key] },
      get: (service: string) => { expect(service).toBe('connection'); return { rpc: { call } } },
      slots: {
        // An unmounted legacy slot cannot render anything, even if its type remains exported.
        inject: (slot: string, register: () => unknown) => { if (slot === 'plugins.bundle.config') register() },
        register: (meta: Record<string, unknown>, render: () => unknown) => { pages.set(meta.key as string, { meta, render }) },
      },
    } as unknown as Context)
    const page = pages.get(name)
    expect(page?.meta).toMatchObject({ name: 'plugins.bundle.config', key: '@shamcleren/dsh-plugin-marketplace' })
    const rendered = page?.render() as ReactElement<{ remote: MarketplaceRemote }>
    expect(isValidElement(rendered)).toBe(true)
    expect(call).not.toHaveBeenCalled()

    await expect(rendered.props.remote.beginOAuth({ repositoryUrl: 'https://git.company.example/team/repo' }))
      .rejects.toThrow(en.oauthUnconfigured)
    await expect(rendered.props.remote.configure({ repositoryUrl: 'https://gitlab.example.com/team/repo' }))
      .rejects.toThrow(en.sourceUntrusted)
  })

  it('uses an inline two-step uninstall confirmation without ever invoking window.confirm', async () => {
    const confirmSpy = vi.fn(() => { throw new Error('window.confirm must not be called in WKWebView') })
    vi.stubGlobal('window', { confirm: confirmSpy })

    const t = (key: LocaleKey): string => en[key]
    const onRequestConfirm = vi.fn()
    const onConfirm = vi.fn()
    const onCancel = vi.fn()

    // Step 1: initial Remove button requests inline confirmation without deleting.
    const initialTree = RemoveControl({
      packageName: '@example/plugin',
      pendingConfirmation: false,
      busy: false,
      removing: false,
      t,
      onRequestConfirm,
      onConfirm,
      onCancel,
    })
    const initialButtons = collectButtons(initialTree)
    expect(initialButtons).toHaveLength(1)
    expect(initialButtons[0]?.props.children).toBe(en.remove)
    initialButtons[0]?.props.onClick?.()
    expect(onRequestConfirm).toHaveBeenCalledExactlyOnceWith('@example/plugin')
    expect(onConfirm).not.toHaveBeenCalled()
    expect(confirmSpy).not.toHaveBeenCalled()

    // Step 2: confirmation state renders Confirm uninstall + Cancel buttons.
    const confirmTree = RemoveControl({
      packageName: '@example/plugin',
      pendingConfirmation: true,
      busy: false,
      removing: false,
      t,
      onRequestConfirm,
      onConfirm,
      onCancel,
    })
    const confirmButtons = collectButtons(confirmTree)
    expect(confirmButtons).toHaveLength(2)
    expect(confirmButtons[0]?.props.children).toBe(en.confirmRemove)
    expect(confirmButtons[1]?.props.children).toBe(en.cancel)

    // Cancel aborts without calling delete.
    confirmButtons[1]?.props.onClick?.()
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onConfirm).not.toHaveBeenCalled()

    // Confirm triggers deletion directly without window.confirm.
    confirmButtons[0]?.props.onClick?.()
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('@example/plugin')
    expect(confirmSpy).not.toHaveBeenCalled()

    // Verify MarketplacePanel renders cleanly and source never calls modal confirm().
    const html = renderToStaticMarkup(createElement(MarketplacePanel, {
      remote: {} as MarketplaceRemote,
      t,
    }))
    expect(html).toContain(en.source)
    const panelSource = await readFile(new URL('../src/client/MarketplacePanel.tsx', import.meta.url), 'utf8')
    expect(panelSource).not.toMatch(/\bconfirm\s*\(/)
  })

  it('uses neutral self-hosted GitLab wording in English and Chinese locales without gitlab.example.com or Gongfeng assumptions', () => {
    const allCopy = [...Object.values(zh), ...Object.values(en)].join('\n')
    expect(allCopy).not.toContain('gitlab.example.com')
    expect(allCopy).not.toContain('Gongfeng')
    expect(allCopy).not.toContain('工蜂')
    expect(en.sourceHint).toContain('GitHub')
    expect(en.sourceHint).toContain('GitLab')
    expect(zh.sourceHint).toContain('GitHub')
    expect(zh.sourceHint).toContain('GitLab')
  })
})
