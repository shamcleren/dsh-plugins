import { observePage } from './page-observation.js'
import { randomUUID } from 'node:crypto'
import type { Page, BrowserContext, CDPSession, Request } from 'playwright'
import type { BrowserService } from '@anweat/dsh-browser'
import type { Site } from './site.js'
import { allowsApproval, createRequestPolicy, createSessionRequestPolicy, navigationUrl } from './site.js'
import { BrowserArgs, type PageObservation, type HumanInput } from './agent-contract.js'
import { BrowserStream } from './browser-stream.js'
import { INITIAL_VIEWPORT } from './live-protocol.js'
import { Approvals } from './approval.js'
import { Executions, executionRule, normalizeLabel, forbiddenLabel } from './agent-execution.js'

export const DEFAULT_READ_LABELS = ['Details', 'View', 'Search', 'Back', 'Overview', '查看详情', '详情', '返回', '搜索'] as const
const UNIVERSAL_READ_LABELS = ['Next', 'Previous', 'Prev', 'More', 'Filter', 'Sort', 'Show', 'Open', 'All', 'Refresh', '下一页', '上一页', '筛选', '排序', '更多', '展开', '全部', '刷新'] as const
const SESSION_FORBIDDEN_LABEL = /保存|发布|删除|移除|销毁|注销|退出|支付|付款|购买|下单|转账|提交|发送|确认|审批|批准|拒绝|重置|清空|分享|权限|上传|下载|导出|导入|授权|解绑|\b(?:save|publish|delete|remove|destroy|logout|sign\s*out|pay\s*now|checkout|purchase|buy\s*now|place\s*order|transfer|submit|send|confirm|approve|reject|reset|clear|share|permission|upload|download|export|import|authorize|revoke)\b/i
const SESSION_LOGIN_PATH = /\/(login|signin|sign-in|sso|oauth|auth)(\/|$)/i
type LocatedControl = ReturnType<typeof observePage>['controls'][number]

/** Adds bounded site navigation and explicitly registered chat actions to the public browser service. */
export class AgentBrowser {
  private page?: Page
  private context?: BrowserContext
  private cdps = new Map<Page, CDPSession>()
  private pages = new Set<Page>()
  private allowPopup = false
  private popupAdmitted = false
  private popupRequests = new WeakSet<Request>()
  readonly live = new BrowserStream()
  private viewport = INITIAL_VIEWPORT
  readonly approvals = new Approvals()
  readonly executions: Executions
  private controls = new Map<string, LocatedControl>()
  private observation?: PageObservation
  private stopped = false
  private loginFormVisible = false
  readonly sessionMode: boolean
  readonly entryUrl: string
  blockedOrigin?: string
  constructor(
    private service: BrowserService,
    readonly sessionId: string,
    readonly site: Site,
    journalPath?: string,
    options?: { sessionMode?: boolean; entryUrl?: string },
  ) {
    this.sessionMode = !!options?.sessionMode
    this.entryUrl = options?.entryUrl ?? site.url
    this.executions = new Executions(journalPath ? { path: journalPath, sessionId, siteUrl: site.url } : undefined)
  }
  get ready(): boolean { return !!this.page && !this.page.isClosed() }
  get url(): string { return this.page?.url() ?? '' }
  private get readOnlyLabels(): string[] {
    const base = this.sessionMode ? [...DEFAULT_READ_LABELS, ...UNIVERSAL_READ_LABELS] : [...DEFAULT_READ_LABELS]
    return [...new Set([...base, ...this.site.readOnlyLabels].map(normalizeLabel).filter(Boolean))]
  }
  private get executionLabels(): string[] {
    return [...new Set(this.site.execution.flatMap(rule => rule.labels).map(normalizeLabel).filter(Boolean))]
  }
  private get popupLabels(): Set<string> {
    return new Set(this.site.execution.filter(rule => rule.mode === 'use').flatMap(rule => rule.labels).map(normalizeLabel).filter(Boolean))
  }
  private get navigationLabels(): string[] {
    return [...new Set([...this.readOnlyLabels, ...this.executionLabels])]
  }
  private canApproveAt(url: string): boolean {
    if (!url || url === 'about:blank') return false
    if (this.sessionMode) {
      try { return !this.login && new URL(url).origin === new URL(this.site.url).origin } catch { return false }
    }
    return allowsApproval(this.site, url)
  }
  get login(): boolean {
    if (!this.ready || this.url === 'about:blank') return false
    const url = new URL(this.url)
    if (this.sessionMode) {
      return url.origin !== new URL(this.site.url).origin
        || this.site.loginPaths.includes(url.pathname)
        || SESSION_LOGIN_PATH.test(url.pathname)
        || this.loginFormVisible
    }
    return !executionRule(this.site, this.url) && (url.origin !== new URL(this.site.url).origin || this.site.loginPaths.includes(url.pathname))
  }
  async refreshLoginState(): Promise<boolean> {
    if (!this.sessionMode || !this.ready || this.url === 'about:blank') return this.login
    try {
      this.loginFormVisible = await this.page!.evaluate(() =>
        Array.from(document.querySelectorAll('input[type=password]')).some(el => {
          if (!el.getClientRects().length) return false
          for (let cur: Element | null = el; cur; cur = cur.parentElement) {
            const style = getComputedStyle(cur)
            if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
          }
          return true
        }),
      )
    } catch { /* Keep previous value if navigation is in progress. */ }
    return this.login
  }

  async initialize(): Promise<void> {
    if (this.stopped) throw new Error('stopped')
    await this.executions.load()
    if (this.ready) return
    // read() initializes only about:blank; policy is attached before the first external navigation.
    await this.service.read({ session: `session:${this.sessionId}` })
    const state = this.service.sessionState({ id: this.sessionId })
    const page: Page | undefined = state?.page
    if (!page || typeof page.context !== 'function') throw new Error('browser-provider-incompatible')
    this.page = page; this.context = page.context(); this.pages.add(page)
    await page.setViewportSize(this.viewport)
    await this.context.addInitScript(() => {
      // A fresh context has no existing workers. Keep new workers outside this browsing session.
      if ('serviceWorker' in navigator) Object.defineProperty(navigator, 'serviceWorker', { get: () => undefined, configurable: false })
    })
    const siteOrigin = new URL(this.site.url).origin
    await this.context.routeWebSocket('**/*', socket => {
      if (this.sessionMode) {
        try {
          const parsed = new URL(socket.url())
          const expectedHost = new URL(siteOrigin).host
          if (parsed.protocol === 'wss:' && parsed.host === expectedHost) { socket.connectToServer(); return }
        } catch { /* close invalid socket */ }
      }
      socket.close()
    })
    const strictPolicy = createRequestPolicy(this.site)
    const sessionPolicy = this.sessionMode ? createSessionRequestPolicy(this.site) : undefined
    await this.context.route('**/*', async route => {
      const request = route.request()
      // A use-page popup is admitted only during its observed navigation action.
      if (request.isNavigationRequest()) {
        let requestPage: Page | undefined
        try { requestPage = request.frame().page() } catch { /* A popup's initial request predates its frame. */ }
        if (!requestPage || !this.pages.has(requestPage)) {
          const previous = request.redirectedFrom()
          const admittedRedirect = !!previous && this.popupRequests.has(previous)
          const destination = (sessionPolicy ?? strictPolicy).upgrade(request.url()) ?? request.url()
          if (this.allowPopup && (admittedRedirect || !this.popupAdmitted && executionRule(this.site, destination))) {
            this.popupAdmitted = true; this.popupRequests.add(request)
            if (requestPage) this.pages.add(requestPage)
          } else { await route.abort('blockedbyclient'); return }
        }
      }
      const upgradePolicy = sessionPolicy ?? strictPolicy
      const secure = request.isNavigationRequest() && request.method() === 'GET' ? upgradePolicy.upgrade(request.url()) : undefined
      if (secure) {
        await route.fulfill({ status: 307, headers: { location: secure, 'cache-control': 'no-store' }, body: '' }); return
      }
      const permitted = sessionPolicy
        ? (request.isNavigationRequest() ? sessionPolicy.permitsDocument(request.url()) : sessionPolicy.permitsSubresource(request.url()))
        : strictPolicy.permits(request.url())
      if (!permitted) {
        if (request.isNavigationRequest()) {
          try { this.blockedOrigin = new URL(request.url()).origin } catch { this.blockedOrigin = request.url().slice(0, 120) }
        }
        await route.abort('blockedbyclient'); return
      }
      await route.continue()
    })
    await this.attach(page)
  }

  private async attach(page: Page): Promise<void> {
    const strictPolicy = createRequestPolicy(this.site)
    const sessionPolicy = this.sessionMode ? createSessionRequestPolicy(this.site) : undefined
    this.pages.add(page)
    await page.setViewportSize(this.viewport)
    const cdp = await this.context!.newCDPSession(page); this.cdps.set(page, cdp)
    if (this.viewport !== INITIAL_VIEWPORT) await this.fitContents(cdp, this.viewport.width, this.viewport.height)
    page.on('framenavigated', frame => { if (this.page === page && frame === page.mainFrame()) this.live.invalidate() })
    page.once('close', () => {
      this.pages.delete(page); this.cdps.delete(page)
      if (this.stopped || this.page !== page) return
      const previous = [...this.pages].reverse().find(candidate => !candidate.isClosed())
      if (previous) this.activatePage(previous)
      else this.live.setPage()
    })
    cdp.on('Fetch.requestPaused', event => {
      const upgradePolicy = sessionPolicy ?? strictPolicy
      const secure = event.resourceType === 'Document' && event.request.method === 'GET' ? upgradePolicy.upgrade(event.request.url) : undefined
      if (secure) {
        void cdp.send('Fetch.fulfillRequest', { requestId: event.requestId, responseCode: 307,
          responseHeaders: [{ name: 'Location', value: secure }, { name: 'Cache-Control', value: 'no-store' }], body: '' }).catch(() => {})
        return
      }
      const permitted = sessionPolicy
        ? (event.resourceType === 'Document' ? sessionPolicy.permitsDocument(event.request.url) : sessionPolicy.permitsSubresource(event.request.url))
        : strictPolicy.permits(event.request.url)
      if (!permitted && event.resourceType === 'Document') {
        try { this.blockedOrigin = new URL(event.request.url).origin } catch { this.blockedOrigin = event.request.url.slice(0, 120) }
      }
      void cdp.send(permitted ? 'Fetch.continueRequest' : 'Fetch.failRequest', {
        requestId: event.requestId, ...(!permitted ? { errorReason: 'BlockedByClient' as const } : {}),
      }).catch(() => {})
    })
    await cdp.send('Network.setBypassServiceWorker', { bypass: true })
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] })
    this.activatePage(page)
  }

  private activatePage(page: Page): void {
    this.page = page
    const cdp = this.cdps.get(page)
    if (cdp) this.live.setPage(page, cdp)
  }

  async restoreViewport(): Promise<void> { await this.resize(INITIAL_VIEWPORT.width, INITIAL_VIEWPORT.height) }

  async resize(width: number, height: number): Promise<void> {
    if (!this.ready) throw new Error('browser-not-ready')
    if (this.approvals.review) throw new Error('approval-pending')
    if (this.viewport.width === width && this.viewport.height === height) return
    this.live.invalidate()
    delete this.observation
    this.controls.clear()
    try {
      for (const [page, cdp] of this.cdps) {
        if (page.isClosed()) continue
        await page.setViewportSize({ width, height })
        await this.fitContents(cdp, width, height)
      }
      this.viewport = width === INITIAL_VIEWPORT.width && height === INITIAL_VIEWPORT.height ? INITIAL_VIEWPORT : { width, height }
    } catch (error) {
      await Promise.allSettled([...this.cdps].map(async ([page, cdp]) => {
        if (page.isClosed()) return
        await page.setViewportSize(this.viewport)
        await this.fitContents(cdp, this.viewport.width, this.viewport.height)
      }))
      throw error
    }
  }

  // Desktop Chrome can add window insets that make the compositor smaller than the emulated viewport.
  private async fitContents(cdp: CDPSession, width: number, height: number): Promise<void> {
    const { windowId } = await cdp.send('Browser.getWindowForTarget')
    await cdp.send('Browser.setContentsSize', { windowId, width, height })
  }

  async act(raw: BrowserArgs, signal: AbortSignal): Promise<PageObservation | undefined> {
    const args = BrowserArgs.parse(raw)
    signal.throwIfAborted(); await this.initialize(); signal.throwIfAborted()
    if (this.approvals.review) throw new Error('approval-pending')
    let page = this.page!
    if (args.action === 'open') {
      delete this.blockedOrigin
      this.loginFormVisible = false
      await page.goto(navigationUrl(this.site, args.url, { sessionMode: this.sessionMode, entryUrl: this.entryUrl }), { waitUntil: 'domcontentloaded', timeout: 30_000 })
    } else if (await this.refreshLoginState()) return undefined
    else if (args.action === 'wait') await this.executions.wait(signal)
    else if (args.action === 'back') {
      const response = await page.goBack({ waitUntil: 'domcontentloaded', timeout: 20_000 })
      if (!response && this.pages.size > 1) { const previous = [...this.pages].find(candidate => candidate !== page && !candidate.isClosed()); if (previous) this.activatePage(previous) }
    }
    else if (args.action === 'scroll') await page.mouse.wheel(0, args.delta ?? 600)
    else if (args.action === 'submit' && args.request_id && this.executions.hasReceipt(args.request_id)) { /* Return current evidence without another dispatch. */ }
    else if (['fill', 'select', 'press', 'click', 'submit'].includes(args.action)) {
      const target = this.resolve(args.observation_id, args.ref)
      const locator = page.locator(target.selector)
      if (page.url() !== this.observation?.url || await locator.count() !== 1 || !await locator.isVisible()) throw new Error('page-changed-observe-again')
      if (args.action === 'select' || (args.action === 'fill' && !target.canFill) || (args.action === 'click' && !target.canClick)) {
        const action = args.action
        if (action !== 'fill' && action !== 'select' && action !== 'click' || !this.canApproveAt(page.url())) throw new Error('read-only')
        await this.approvals.prepare(page, target, action, args, () => this.snapshot(page), this.site.screenshotMasks)
        return this.observation
      }
      if (args.action === 'fill') {
        if (target.sensitive) throw new Error('read-only')
        await this.validateInput(locator, target)
        if (target.purpose === 'message') {
          const rule = executionRule(this.site, page.url())
          if (!rule || !await locator.evaluate((el, rule) => el.matches(rule.input) && !!el.closest(rule.scope), rule)) throw new Error('execution-control-changed')
        }
        await locator.fill(args.text ?? '', { timeout: 5000 })
      } else if (args.action === 'press') {
        if (!target.canFill || target.purpose !== 'search') throw new Error('read-only')
        await this.validateInput(locator, target)
        const response = page.waitForResponse(r => {
          try { return new URL(r.url()).origin === new URL(this.site.url).origin && ['xhr', 'fetch'].includes(r.request().resourceType()) } catch { return false }
        }, { timeout: 8000 }).catch(() => undefined)
        await locator.press('Enter', { timeout: 5000 }); await response
      } else if (args.action === 'submit') {
        const rule = executionRule(this.site, page.url())
        if (!rule || target.purpose !== 'submit' || !args.request_id) throw new Error('execution-not-authorized')
        await this.executions.submit(page, rule, args.request_id, target.selector)
      } else if (target.purpose === 'disclosure') {
        if (!await locator.evaluate(toggleDisclosure, this.site.screenshotMasks)) throw new Error('page-changed-observe-again')
      } else {
        if (!target.canClick || target.purpose !== 'navigation') throw new Error('read-only')
        const meta = await locator.evaluate(el => {
          const anchor = el instanceof HTMLAnchorElement ? el : null
          let sameOriginHref = false
          if (anchor) {
            const raw = anchor.getAttribute('href')?.trim() ?? ''
            if (raw && !raw.startsWith('#') && !/^javascript:/i.test(raw) && !anchor.hasAttribute('download')) {
              try {
                const resolved = new URL(anchor.href)
                sameOriginHref = resolved.origin === location.origin && ['https:', 'http:'].includes(resolved.protocol) && !resolved.username && !resolved.password
              } catch { /* invalid */ }
            }
          }
          return {
            label: el.getAttribute('aria-label') || ((el as HTMLElement).innerText ?? '').trim() || el.getAttribute('title') || '',
            title: el.getAttribute('title') ?? '',
            isTab: el.matches('[role=tab]'),
            sameOriginHref,
          }
        })
        const normalized = normalizeLabel(meta.label)
        const blocked = this.sessionMode ? SESSION_FORBIDDEN_LABEL.test(meta.label + ' ' + meta.title) : forbiddenLabel(meta.label + ' ' + meta.title)
        const permittedClick = this.navigationLabels.includes(normalized) || (this.sessionMode && (meta.sameOriginHref || meta.isTab))
        if (meta.label !== target.label || blocked || !permittedClick) throw new Error('page-changed-observe-again')
        if (this.popupLabels.has(normalized)) {
          this.allowPopup = true; this.popupAdmitted = false
          const popup = page.waitForEvent('popup', { timeout: 4000 }).catch(() => undefined)
          try {
            await locator.click({ timeout: 5000 })
            const opened = await popup
            if (opened) {
              if (!this.popupAdmitted) { await opened.close(); throw new Error('popup-not-allowed') }
              await this.attach(opened); page = opened
            }
          } finally { this.allowPopup = false }
        } else await locator.click({ timeout: 5000 })
      }
    }
    signal.throwIfAborted()
    if (await this.refreshLoginState()) return undefined
    return this.observe()
  }

  private async validateInput(locator: ReturnType<Page['locator']>, target: LocatedControl): Promise<void> {
    const valid = await locator.evaluate((el, { target, search, masks, sessionMode }) => {
      const input = el as HTMLInputElement
      const label = el.getAttribute('aria-label') || el.getAttribute('aria-placeholder') || input.labels?.[0]?.textContent?.trim() || (el as HTMLElement).innerText?.trim().slice(0, 200) || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || el.tagName.toLowerCase()
      const searchHint = /search|find|filter|query|搜索|检索|查找|筛选/i
      const universalSearch = !!sessionMode
        && el.matches('input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=password]),[role=searchbox]')
        && (input.type === 'search' || el.getAttribute('role') === 'searchbox' || !!el.closest('search,[role=search]') || searchHint.test(label + ' ' + (el.getAttribute('placeholder') ?? '') + ' ' + (el.getAttribute('name') ?? '')))
      return !masks.some(selector => !!el.closest(selector)) && label === target.label && !input.disabled && !input.readOnly && input.type !== 'password'
        && !/password|secret|token|api.?key|验证码|密码|密钥/i.test(label + ' ' + input.autocomplete)
        && (target.purpose !== 'search' || el.matches(search) || universalSearch)
    }, { target, search: this.site.selectors.search, masks: this.site.screenshotMasks, sessionMode: this.sessionMode })
    if (!valid) throw new Error('page-changed-observe-again')
  }

  resolve(observationId?: string, ref?: string): LocatedControl {
    if (!observationId || observationId !== this.observation?.id || !ref) throw new Error('stale-observation')
    const control = this.controls.get(ref)
    if (!control) throw new Error('unknown-control')
    return control
  }

  private snapshot(page: Page) {
    const rule = executionRule(this.site, page.url())
    return page.evaluate(observePage, { selectors: this.site.selectors, readLabels: this.navigationLabels, rule, emptyText: this.site.emptyText,
      masks: this.site.screenshotMasks, approvalEnabled: this.canApproveAt(page.url()), sessionMode: this.sessionMode })
  }

  async approve(id: string, signal: AbortSignal): Promise<PageObservation | undefined> {
    const page = this.page!
    if (!this.ready || this.login || !this.canApproveAt(page.url())) {
      await this.approvals.clear(id)
      throw new Error('stale-approval')
    }
    await this.approvals.apply(id, page, () => this.snapshot(page), signal)
    // A dispatched action cannot be replayed if the resulting page fails to render.
    try { return await this.refreshLoginState() ? undefined : await this.observe() }
    catch { throw new Error('approval-result-uncertain') }
  }

  async observe(): Promise<PageObservation> {
    const page = this.page!
    if (await this.refreshLoginState()) throw new Error('login-required')
    await page.waitForLoadState('domcontentloaded', { timeout: 10_000 })
    const result = await this.snapshot(page)
    if (this.sessionMode && result.hasLoginInput) {
      this.loginFormVisible = true
      throw new Error('login-required')
    }
    this.controls = new Map(result.controls.map(control => [control.ref, control]))
    const { hasLoginInput: _hasLoginInput, ...rest } = result
    const observation: PageObservation = { ...rest, id: randomUUID(), url: page.url(), capturedAt: new Date().toISOString(), controls: result.controls.map(({ selector: _selector, ...control }) => control) }
    this.observation = observation
    await this.executions.refresh()
    return observation
  }

  async frame(): Promise<Buffer> {
    if (!this.ready) throw new Error('browser-not-ready')
    // Frames are transient owner-only transport; they never enter the model or durable history.
    return this.page!.screenshot({ type: 'jpeg', quality: 65, timeout: 5000 })
  }

  async input(input: HumanInput, epoch?: number): Promise<void> {
    if (!this.ready) throw new Error('browser-not-ready')
    if (this.approvals.review) throw new Error('approval-pending')
    const page = this.page!
    if (epoch !== undefined && epoch !== this.live.epoch) throw new Error('stale-frame')
    const viewport = page.viewportSize() ?? this.viewport
    if ('x' in input && input.x !== undefined && input.x >= viewport.width
      || 'y' in input && input.y !== undefined && input.y >= viewport.height) throw new Error('stale-frame')
    if (input.kind === 'scroll') {
      if (input.x !== undefined && input.y !== undefined) await page.mouse.move(input.x, input.y)
      if (epoch !== undefined && epoch !== this.live.epoch) throw new Error('stale-frame')
      await page.mouse.wheel(input.deltaX ?? 0, input.delta)
      return
    }
    if (!this.login) {
      // Business pages remain read-only during takeover. Login pages accept native input.
      if (input.kind !== 'click') throw new Error('read-only')
      const disclosure = await page.evaluateHandle(({ x, y }) => document.elementFromPoint(x, y)?.closest('summary') ?? null, input)
      try {
        const summary = disclosure.asElement()
        if (summary && await summary.evaluate(toggleDisclosure, this.site.screenshotMasks)) return
      } finally { await disclosure.dispose() }
      const hit = await page.evaluate(({ x, y, sessionMode }) => {
        const el = document.elementFromPoint(x, y)?.closest('button,a,[role=button],[role=tab]')
        const label = el?.getAttribute('aria-label') || (el as HTMLElement | null)?.innerText?.trim() || ''
        const title = el?.getAttribute('title') ?? ''
        const blocked = (sessionMode
          ? /保存|发布|删除|移除|销毁|注销|退出|支付|付款|购买|下单|转账|提交|发送|确认|审批|批准|拒绝|重置|清空|分享|权限|上传|下载|导出|导入|授权|解绑|\b(?:save|publish|delete|remove|destroy|logout|sign\s*out|pay\s*now|checkout|purchase|buy\s*now|place\s*order|transfer|submit|send|confirm|approve|reject|reset|clear|share|permission|upload|download|export|import|authorize|revoke)\b/i
          : /保存|发布|删除|分享|权限|save|publish|delete|share|permission/i).test(label + ' ' + title)
        let sameOriginLink = false
        if (sessionMode && !blocked && el instanceof HTMLAnchorElement) {
          const raw = el.getAttribute('href')?.trim() ?? ''
          if (raw && !raw.startsWith('#') && !/^javascript:/i.test(raw) && !el.hasAttribute('download')) {
            try {
              const resolved = new URL(el.href)
              sameOriginLink = resolved.origin === location.origin && ['https:', 'http:'].includes(resolved.protocol) && !resolved.username && !resolved.password
            } catch { /* invalid */ }
          }
        }
        return { label: blocked ? '' : label, safeSessionNav: !!sessionMode && !blocked && (sameOriginLink || !!el?.matches('[role=tab]')) }
      }, { ...input, sessionMode: this.sessionMode })
      if (!hit.safeSessionNav && !this.readOnlyLabels.includes(normalizeLabel(hit.label))) {
        if (!this.canApproveAt(page.url())) throw new Error('read-only')
        await this.observe()
        const candidates = [...this.controls.values()].filter(control => control.approval?.includes('click'))
        const selector = await page.evaluate(({ x, y, selectors }) => {
          const picked = document.elementFromPoint(x, y)
          for (let el = picked; el; el = el.parentElement) {
            const match = selectors.find(selector => el!.matches(selector))
            if (match) return match
          }
          return undefined
        }, { ...input, selectors: candidates.map(control => control.selector) })
        const target = candidates.find(control => control.selector === selector)
        if (!target) throw new Error('read-only')
        await this.approvals.prepare(page, target, 'click', { action: 'click' }, () => this.snapshot(page), this.site.screenshotMasks)
        return
      }
    }
    if (input.kind === 'click') await page.mouse.click(input.x, input.y)
    else if (input.kind === 'text') await page.keyboard.insertText(input.text)
    else if (input.kind === 'key') await page.keyboard.press(input.key)
  }
  async close(): Promise<void> {
    this.stopped = true
    await this.approvals.clear()
    await this.live.close()
    await Promise.allSettled([...this.cdps.values()].map(cdp => cdp.detach()))
    await Promise.allSettled([...this.pages].map(page => page.close()))
    const state = this.service.sessionState({ id: this.sessionId })
    if (state) await this.service.closePage(state)
  }
}

// Native disclosure can be toggled directly without dispatching a click to page handlers.
function toggleDisclosure(el: Element, masks: string[]): boolean {
  const parent = el.parentElement
  if (el.tagName !== 'SUMMARY' || !(parent instanceof HTMLDetailsElement) || parent.querySelector(':scope > summary') !== el
    || !el.getClientRects().length || el.closest('[inert],[hidden],[aria-hidden=true],[aria-disabled=true]')
    || masks.some(selector => el.closest(selector))
    || /保存|发布|删除|分享|权限|上传|下载|save|publish|delete|share|permission|upload|download|password|secret|token|api.?key|验证码|密码|密钥/i.test([el.textContent, el.getAttribute('aria-label'), el.getAttribute('title')].join(' '))) return false
  parent.open = !parent.open
  return true
}
