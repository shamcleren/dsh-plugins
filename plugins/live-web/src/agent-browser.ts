import { createPageTracker, observePage } from './page-observation.js'
import { randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { ElementHandle, JSHandle, Page, Frame, BrowserContext, CDPSession, Request } from 'playwright'
import type { BrowserService } from '@anweat/dsh-browser'
import { openSession, releaseIdleBrowser } from './browser-provider.js'
import type { Site } from './site.js'
import { allowsApproval, createRequestPolicy, createSessionRequestPolicy, navigationUrl } from './site.js'
import { BrowserArgs, RECORD_BATCH, MAX_RECORDS, isHighRiskControlLabel, type LoginHandoff, type PageObservation, type HumanInput } from './agent-contract.js'
import { BrowserStream, fitContents } from './browser-stream.js'
import { INITIAL_VIEWPORT } from './live-protocol.js'
import { Approvals } from './approval.js'
import { Executions, executionRule, normalizeLabel, forbiddenLabel } from './agent-execution.js'

export const DEFAULT_READ_LABELS = ['Details', 'View', 'Search', 'Back', 'Overview', '查看详情', '详情', '返回', '搜索'] as const
const UNIVERSAL_READ_LABELS = ['Next', 'Previous', 'Prev', 'More', 'Filter', 'Sort', 'Show', 'Open', 'All', 'Refresh', '下一页', '上一页', '筛选', '排序', '更多', '展开', '全部', '刷新'] as const
const MODAL_DISMISS_LABELS = ['关闭', '关闭弹窗', 'Close', '知道了', '我知道了', '稍后再说', '跳过', '暂不', 'Dismiss', '×', '✕', 'X'] as const
const SESSION_FORBIDDEN_LABEL = /保存|发布|删除|移除|销毁|注销|退出|支付|付款|购买|下单|转账|提交|发送|确认|审批|批准|拒绝|重置|清空|分享|权限|上传|下载|导出|导入|授权|解绑|\b(?:save|publish|delete|remove|destroy|logout|sign\s*out|pay\s*now|checkout|purchase|buy\s*now|place\s*order|transfer|submit|send|confirm|approve|reject|reset|clear|share|permission|upload|download|export|import|authorize|revoke)\b/i
const SESSION_LOGIN_PATH = /\/(login|signin|sign-in|sso|oauth|auth)(\/|$)/i
type PageTracker = JSHandle<ReturnType<typeof createPageTracker>>
type RawSnapshot = ReturnType<typeof observePage>
type LocatedControl = RawSnapshot['controls'][number] & { frame: Frame }
type CombinedSnapshot = Omit<RawSnapshot, 'controls'> & { controls: LocatedControl[] }
type LoginControls = {
  summary: Omit<LoginHandoff, 'actions'> & { items: { label: string; primary: boolean }[] }
  resolve(index: number): Element | null
}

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
  private trackers = new Map<Frame, PageTracker>()
  private waiting = new Map<PageTracker, Promise<void>>()
  onPageChange?: () => void
  private controlSerial = 0
  private recordSerial = 0
  private recordLimit = RECORD_BATCH
  private recordKeys = new Map<string, string>()
  private controls = new Map<string, LocatedControl>()
  private loginControls?: JSHandle<LoginControls>
  loginHandoff?: LoginHandoff
  private observation?: PageObservation
  private stopped = false
  private loginFormVisible = false
  private headed = false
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
  get nativeAvailable(): boolean { return this.headed && this.ready && !this.stopped }

  async focusBrowser(): Promise<void> {
    if (!this.nativeAvailable || this.approvals.review) throw new Error('browser-not-ready')
    this.live.invalidate()
    await this.page!.bringToFront()
  }

  get ready(): boolean { return !!this.page && !this.page.isClosed() }
  get url(): string { return this.page?.url() ?? '' }
  private get browserSessionId(): string { return `live-web:${this.sessionId}` }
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
  private async sameOriginChildFrames(page: Page): Promise<Frame[]> {
    if (!this.sessionMode) return []
    let baseOrigin = ''
    try { baseOrigin = new URL(page.url()).origin } catch { return [] }
    const frames: Frame[] = []
    for (const frame of page.frames()) {
      if (frame === page.mainFrame() || frame.isDetached()) continue
      const url = frame.url()
      if (!url || !/^https?:\/\//i.test(url)) continue
      try {
        const parsed = new URL(url)
        if (parsed.origin !== baseOrigin || parsed.username || parsed.password) continue
      } catch { continue }
      const element = await frame.frameElement().catch(() => null)
      const box = element ? await element.boundingBox().catch(() => null) : null
      await element?.dispose().catch(() => {})
      if (!box || box.width < 200 || box.height < 120) continue
      frames.push(frame)
      if (frames.length >= 3) break
    }
    return frames
  }
  async refreshLoginState(): Promise<boolean> {
    if (!this.sessionMode || !this.ready || this.url === 'about:blank') return this.login
    const page = this.page!
    const hasPasswordInFrame = (frame: Frame) => frame.evaluate(() => {
      const visible = (el: Element) => {
        if (!el.getClientRects().length) return false
        for (let cur: Element | null = el; cur; cur = cur.parentElement) {
          const style = getComputedStyle(cur)
          if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
        }
        return true
      }
      const checkRoot = (root: Document | ShadowRoot, depth: number): boolean => {
        if (Array.from(root.querySelectorAll('input[type=password]')).some(visible)) return true
        if (depth >= 3) return false
        for (const el of Array.from(root.querySelectorAll('*')).slice(0, 1500)) {
          if (el.shadowRoot && visible(el) && checkRoot(el.shadowRoot, depth + 1)) return true
        }
        return false
      }
      return checkRoot(document, 0)
    }).catch(() => false)
    try {
      let found = await hasPasswordInFrame(page.mainFrame())
      if (!found) {
        for (const child of await this.sameOriginChildFrames(page)) {
          if (await hasPasswordInFrame(child)) { found = true; break }
        }
      }
      this.loginFormVisible = found
    } catch { /* Keep previous value if navigation is in progress. */ }
    return this.login
  }

  async initialize(): Promise<void> {
    if (this.stopped) throw new Error('stopped')
    await this.executions.load()
    if (this.ready) return
    // read() initializes only about:blank; policy is attached before the first external navigation.
    try {
      await openSession(this.service, `session:${this.browserSessionId}`)
      await this.configurePage()
    } catch (error) {
      // A half-configured page must never be reused without its request policy.
      await this.releaseSession(true)
      throw error
    }
  }

  private async configurePage(): Promise<void> {
    const state = this.service.sessionState({ id: this.browserSessionId })
    const page: Page | undefined = state?.page
    if (!page || typeof page.context !== 'function') throw new Error('browser-provider-incompatible')
    this.page = page; this.context = page.context(); this.pages.add(page)
    // A headless page cannot be promoted to a window. Never export its cookies or re-open its URL.
    this.headed = (await this.service.status?.({ session: this.browserSessionId }).catch(() => undefined))?.headless === false
    await page.setViewportSize(this.viewport)
    await this.context.addInitScript(() => {
      // Keep new service workers disabled without breaking SPAs that call navigator.serviceWorker.register().
      if ('serviceWorker' in navigator) {
        const disabled = {
          controller: null,
          ready: new Promise(() => {}),
          register: () => Promise.reject(new DOMException('Service workers are disabled', 'SecurityError')),
          getRegistration: () => Promise.resolve(undefined),
          getRegistrations: () => Promise.resolve([]),
          addEventListener() {},
          removeEventListener() {},
          dispatchEvent: () => false,
        }
        Object.defineProperty(navigator, 'serviceWorker', { get: () => disabled, configurable: false })
      }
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
    if (this.viewport !== INITIAL_VIEWPORT) await fitContents(cdp, this.viewport.width, this.viewport.height)
    page.on('framenavigated', frame => {
      if (this.page !== page) return
      if (frame === page.mainFrame()) this.live.invalidate()
      this.onPageChange?.()
    })
    page.once('close', () => {
      this.pages.delete(page); this.cdps.delete(page)
      if (this.stopped || this.page !== page) return
      const previous = [...this.pages].reverse().find(candidate => !candidate.isClosed())
      if (previous) this.activatePage(previous)
      else this.live.setPage()
      this.onPageChange?.()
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

  async restoreViewport(): Promise<void> {
    await this.clearLoginHandoff()
    await this.resize(INITIAL_VIEWPORT.width, INITIAL_VIEWPORT.height)
  }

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
        await fitContents(cdp, width, height)
      }
      this.viewport = width === INITIAL_VIEWPORT.width && height === INITIAL_VIEWPORT.height ? INITIAL_VIEWPORT : { width, height }
    } catch (error) {
      await Promise.allSettled([...this.cdps].map(async ([page, cdp]) => {
        if (page.isClosed()) return
        await page.setViewportSize(this.viewport)
        await fitContents(cdp, this.viewport.width, this.viewport.height)
      }))
      throw error
    }
  }

  private async verifiedHandle(target: LocatedControl) {
    const tracker = this.trackers.get(target.frame)
    const locator = target.frame.locator(target.selector)
    if (!tracker || target.frame.isDetached() || this.url !== this.observation?.url || await locator.count() !== 1) {
      throw new Error('page-changed-observe-again')
    }
    const handle = await locator.elementHandle({ timeout: 1500 })
    const valid = await handle.evaluate((el, args) => el.isConnected && args.tracker.identify(el) === args.identity,
      { tracker, identity: target.identity }).catch(() => false)
    if (!valid || !await handle.isVisible().catch(() => false)) {
      await handle.dispose().catch(() => {})
      throw new Error('page-changed-observe-again')
    }
    return handle
  }

  async act(raw: BrowserArgs, signal: AbortSignal, liveSearch = false): Promise<PageObservation | undefined> {
    const args = BrowserArgs.parse(raw)
    signal.throwIfAborted(); await this.initialize(); signal.throwIfAborted()
    if (this.approvals.review) throw new Error('approval-pending')
    let page = this.page!
    if (args.action === 'open') {
      this.recordLimit = RECORD_BATCH
      delete this.blockedOrigin
      this.loginFormVisible = false
      try {
        await page.goto(navigationUrl(this.site, args.url, { sessionMode: this.sessionMode, entryUrl: this.entryUrl }), { waitUntil: 'domcontentloaded', timeout: 30_000 })
      } catch (error) {
        if (error instanceof Error && /ERR_CERT_|ERR_SSL_/.test(error.message)) throw new Error('tls-certificate-error')
        throw error
      }
      if (this.sessionMode) {
        // Give SPAs a brief window to settle initial client-side SSO redirects or hydration.
        await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {})
      }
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
      const locator = await this.verifiedHandle(target)
      try {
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
          // Live search receives later results from the DOM watcher, including local-only SPAs.
          const response = liveSearch ? undefined : page.waitForResponse(r => {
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
            let targetHash: string | undefined
            if (anchor) {
              const raw = anchor.getAttribute('href')?.trim() ?? ''
              if (raw && (!raw.startsWith('#') || raw.startsWith('#/')) && !/^javascript:/i.test(raw) && !anchor.hasAttribute('download')) {
                try {
                  const resolved = new URL(anchor.href)
                  sameOriginHref = resolved.origin === location.origin && ['https:', 'http:'].includes(resolved.protocol) && !resolved.username && !resolved.password
                  if (sameOriginHref && resolved.pathname === location.pathname && resolved.search === location.search && resolved.hash.startsWith('#/')) {
                    targetHash = resolved.hash
                  }
                } catch { /* invalid */ }
              }
            }
            const modalContainerSelector = 'dialog[open],[role=dialog],[aria-modal=true],[class*="dialog"],[class*="modal"],[class*="popup"],[class*="drawer"],[class*="popover"],[class*="changelog"]'
            const closeIconSelector = '[class*="dialog-close"],[class*="modal-close"],[class*="close-btn"],[class*="icon-close"],[aria-label*="关闭"],[aria-label*="Close"]'
            const inModal = !!el.closest(modalContainerSelector)
            const rawLabel = el.getAttribute('aria-label') || ((el as HTMLElement).innerText ?? '').trim() || el.getAttribute('title') || ''
            const label = rawLabel || (el.matches(closeIconSelector) && inModal ? '关闭弹窗' : '')
            return {
              label,
              title: el.getAttribute('title') ?? '',
              isTab: el.matches('[role=tab]'),
              inModal,
              isCloseIcon: el.matches(closeIconSelector) && inModal,
              sameOriginHref,
              targetHash,
              currentHash: location.hash,
            }
          })
          const normalized = normalizeLabel(meta.label)
          const blocked = this.sessionMode ? SESSION_FORBIDDEN_LABEL.test(meta.label + ' ' + meta.title) : forbiddenLabel(meta.label + ' ' + meta.title)
          const isModalDismiss = this.sessionMode && (meta.isCloseIcon || (meta.inModal && MODAL_DISMISS_LABELS.map(normalizeLabel).includes(normalized)))
          const permittedClick = this.navigationLabels.includes(normalized) || isModalDismiss || (this.sessionMode && (meta.sameOriginHref || meta.isTab))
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
          } else {
            // Hash-route anchors queue `hashchange` asynchronously after click; wait for the event and next frame before observing.
            const hashChanged = this.sessionMode && meta.targetHash && meta.targetHash !== meta.currentHash
              ? target.frame.evaluate(() => new Promise<void>(resolve => {
                  let settled = false
                  const finish = () => {
                    if (settled) return
                    settled = true
                    window.removeEventListener('hashchange', onHash)
                    requestAnimationFrame(() => resolve())
                  }
                  const onHash = () => finish()
                  window.addEventListener('hashchange', onHash, { once: true })
                  setTimeout(finish, 500)
                })).catch(() => {})
              : undefined
            await locator.click({ timeout: 5000 })
            if (hashChanged) {
              await hashChanged
              await page.waitForLoadState('networkidle', { timeout: 1200 }).catch(() => {})
            }
          }
        }
      } finally { await locator.dispose().catch(() => {}) }
    }
    signal.throwIfAborted()
    if (await this.refreshLoginState()) return undefined
    try { return await this.observe() }
    catch (error) {
      if (error instanceof Error && error.message === 'login-required') return undefined
      throw error
    }
  }

  private async validateInput(locator: ElementHandle<HTMLElement | SVGElement>, target: LocatedControl): Promise<void> {
    const valid = await locator.evaluate((el, { label: targetLabel, purpose: targetPurpose, search, masks, sessionMode }) => {
      const input = el as HTMLInputElement
      const label = el.getAttribute('aria-label') || el.getAttribute('aria-placeholder') || input.labels?.[0]?.textContent?.trim() || (el as HTMLElement).innerText?.trim().slice(0, 200) || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || el.tagName.toLowerCase()
      const searchHint = /search|find|filter|query|搜索|检索|查找|筛选/i
      const isCompactTextarea = el.tagName === 'TEXTAREA' && (Number(el.getAttribute('rows') || '1') <= 2)
      const universalSearch = !!sessionMode
        && (el.matches('input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=password]),[role=searchbox]') || isCompactTextarea)
        && (input.type === 'search' || el.getAttribute('role') === 'searchbox' || !!el.closest('search,[role=search],[class*="search"]') || searchHint.test(label + ' ' + (el.getAttribute('placeholder') ?? '') + ' ' + (el.getAttribute('name') ?? '')))
      return !masks.some(selector => !!el.closest(selector)) && label === targetLabel && !input.disabled && !input.readOnly && input.type !== 'password'
        && !/password|secret|token|api.?key|验证码|密码|密钥/i.test(label + ' ' + input.autocomplete)
        && (targetPurpose !== 'search' || el.matches(search) || universalSearch)
    }, { label: target.label, purpose: target.purpose, search: this.site.selectors.search, masks: this.site.screenshotMasks, sessionMode: this.sessionMode })
    if (!valid) throw new Error('page-changed-observe-again')
  }

  /**
   * Direct owner-initiated execution from a DOM-truthful GenUI control (`triggerControl` RPC).
   * Non-destructive buttons, selects, and inputs execute in one click without a redundant approval modal;
   * high-risk destructive/financial/publish actions still route through visual screenshot confirmation.
   */
  async actDirect(raw: BrowserArgs, signal: AbortSignal): Promise<PageObservation | undefined> {
    const args = BrowserArgs.parse(raw)
    if (!['click', 'fill', 'select'].includes(args.action)) return this.act(args, signal)
    signal.throwIfAborted(); await this.initialize(); signal.throwIfAborted()
    if (this.approvals.review) throw new Error('approval-pending')
    if (await this.refreshLoginState()) return undefined
    const page = this.page!
    const target = this.resolve(args.observation_id, args.ref)
    if ((args.action === 'click' && target.canClick) || (args.action === 'fill' && target.canFill)) {
      return this.act(args, signal)
    }
    if (!target.approval?.includes(args.action as 'click' | 'fill' | 'select')) throw new Error('read-only')
    const locator = await this.verifiedHandle(target)
    try {
      if (!this.canApproveAt(page.url()) || target.sensitive) throw new Error('read-only')
      const meta = await locator.evaluate((el, masks) => {
        const input = el as HTMLInputElement
        const text = ((el instanceof HTMLElement ? el.innerText : el.textContent) ?? '').trim().slice(0, 200)
        const labelEl = input.labels?.[0]
        const nativeLabel = labelEl ? (labelEl.textContent ?? '').trim().slice(0, 200) : ''
        const modalContainerSelector = 'dialog[open],[role=dialog],[aria-modal=true],[class*="dialog"],[class*="modal"],[class*="popup"],[class*="drawer"],[class*="popover"],[class*="changelog"]'
        const closeIconSelector = '[class*="dialog-close"],[class*="modal-close"],[class*="close-btn"],[class*="icon-close"],[aria-label*="关闭"],[aria-label*="Close"]'
        const direct = el.getAttribute('aria-label') || el.getAttribute('aria-placeholder') || nativeLabel || text || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name')
        const label = direct || (el.matches(closeIconSelector) && el.closest(modalContainerSelector) ? '关闭弹窗' : el.tagName.toLowerCase())
        const disabled = !!input.disabled || el.matches(':disabled') || !!el.closest('[inert],[aria-disabled=true],dialog:not([open])')
        const masked = masks.some(selector => !!el.closest(selector))
        const sensitive = masked || input.type === 'password'
          || /password|secret|token|api.?key|验证码|密码|密钥/i.test(label + ' ' + (el.getAttribute('name') ?? '') + ' ' + el.id + ' ' + (input.autocomplete ?? ''))
        return {
          label,
          title: el.getAttribute('title') ?? '',
          disabled,
          readOnly: !!input.readOnly,
          sensitive,
        }
      }, this.site.screenshotMasks)
      if (meta.disabled || meta.sensitive || meta.label !== target.label) {
        throw new Error('page-changed-observe-again')
      }
      if (args.action === 'fill' && meta.readOnly) throw new Error('read-only')
      if (args.action === 'select' && !target.options?.some(opt => opt.value === (args.text ?? ''))) {
        throw new Error('invalid-option')
      }
      if (isHighRiskControlLabel(target.label + ' ' + meta.title)) {
        await this.approvals.prepare(page, target, args.action as 'click' | 'fill' | 'select', args, () => this.snapshot(page), this.site.screenshotMasks)
        return this.observation
      }
      if (args.action === 'click') {
        const beforeUrl = page.url()
        await locator.click({ timeout: 5000 })
        const afterUrl = page.url()
        if (afterUrl !== beforeUrl) {
          const sameDocHash = (() => {
            try {
              const a = new URL(beforeUrl), b = new URL(afterUrl)
              return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search && a.hash !== b.hash
            } catch { return false }
          })()
          if (sameDocHash) {
            await target.frame.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))).catch(() => {})
            await page.waitForLoadState('networkidle', { timeout: 1200 }).catch(() => {})
          } else {
            await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {})
          }
        } else {
          await page.waitForLoadState('domcontentloaded', { timeout: 1200 }).catch(() => {})
        }
      } else if (args.action === 'fill') {
        await locator.fill(args.text ?? '', { timeout: 5000 })
      } else if (args.action === 'select') {
        await locator.selectOption({ value: args.text ?? '' }, { timeout: 5000 })
      }
    } finally { await locator.dispose().catch(() => {}) }
    signal.throwIfAborted()
    if (await this.refreshLoginState()) return undefined
    try { return await this.observe() }
    catch (error) {
      if (error instanceof Error && error.message === 'login-required') return undefined
      throw error
    }
  }

  private async clearLoginHandoff(): Promise<void> {
    const controls = this.loginControls
    delete this.loginControls
    delete this.loginHandoff
    await controls?.dispose().catch(() => {})
  }

  /**
   * Owner-UI-only inspection of a login page: extracts non-sensitive clickable login actions
   * (e.g. "快速登录", "SSO 登录") so the owner can complete quick sign-in directly inside chat.
   * Never reads password values, tokens, or query parameters, and never enters model context.
   */
  async inspectLoginPage(): Promise<LoginHandoff | undefined> {
    await this.clearLoginHandoff()
    if (!this.ready || !this.login) return undefined
    const page = this.page!
    const scan = () => page.evaluateHandle((masks): LoginControls => {
      const visible = (el: Element) => {
        if (!el.getClientRects().length) return false
        for (let cur: Element | null = el; cur; cur = cur.parentElement) {
          const style = getComputedStyle(cur)
          if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
        }
        return true
      }
      const mask = masks.join(',') || ':not(*)'
      const selector = 'button,[role=button],input[type=button],input[type=submit],a[href]'
      const labelOf = (el: Element) => {
        if (!el.isConnected || !el.matches(selector) || !visible(el) || el.closest(mask)
          || el.matches(':disabled') || el.closest('[inert],[aria-disabled=true],footer,[role=contentinfo]')) return ''
        const value = el instanceof HTMLInputElement && el.matches('[type=button],[type=submit]') ? el.value : ''
        return (el.getAttribute('aria-label') || (el as HTMLElement).innerText?.trim() || value || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim()
      }
      const hasPassword = Array.from(document.querySelectorAll('input[type=password]')).some(visible)
      const sensitive = /password|secret|token|api.?key|验证码|密码|密钥/i
      const ignore = /隐私|条款|协议|帮助|客服|反馈|注册|忘记|找回|简体中文|繁體中文|中文|english|日本語|privacy|terms|policy|help|support|forgot|register|sign\s*up|cookie/i
      const primaryPattern = /快速登录|一键登录|快捷登录|立即登录|授权登录|企业微信|微信登录|扫码登录|登录|继续|sso|oauth|quick\s*log\s*in|sign\s*in|log\s*in|continue/i
      const seen = new Set<string>()
      const items: Array<{ el: Element; label: string; primary: boolean }> = []
      for (const el of document.querySelectorAll(selector)) {
        const label = labelOf(el)
        if (!label || label.length > 60 || sensitive.test(label) || ignore.test(label)) continue
        const isPrimary = primaryPattern.test(label)
        if (el.tagName === 'A' && !isPrimary) continue
        const key = label.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        items.push({ el, label, primary: isPrimary })
      }
      items.sort((a, b) => Number(b.primary) - Number(a.primary))
      const buttons = items.slice(0, 6)
      const url = location.origin + location.pathname
      return {
        summary: { url, title: document.title.trim().slice(0, 200), hasPassword, items: buttons.map(({ label, primary }) => ({ label, primary })) },
        // Keep the original nodes inside this document. Late-loading siblings can change CSS positions.
        resolve(index) {
          const button = buttons[index]
          return button && url === location.origin + location.pathname && labelOf(button.el) === button.label ? button.el : null
        },
      }
    }, this.site.screenshotMasks)
    for (let attempt = 0; attempt < 2; attempt++) {
      const controls = await scan().catch(() => undefined)
      if (!controls) return undefined
      const summary = await controls.evaluate(group => group.summary).catch(() => undefined)
      if (!summary || !this.login || this.stopped) { await controls.dispose().catch(() => {}); return undefined }
      if (attempt === 0 && !summary.items.length && !summary.hasPassword) {
        await controls.dispose().catch(() => {})
        await page.waitForLoadState('networkidle', { timeout: 1200 }).catch(() => {})
        continue
      }
      const { items, ...info } = summary
      // Every inspection issues fresh owner-only references, even on the same URL.
      const actions = items.map(({ label, primary }) => ({ ref: randomBytes(16).toString('base64url'), label, ...(primary ? { primary } : {}) }))
      this.loginControls = controls
      this.loginHandoff = { ...info, actions }
      return this.loginHandoff
    }
    return undefined
  }

  /** Clicks an owner-selected login action and observes immediately if sign-in completes. */
  async clickLoginAction(ref: string, signal: AbortSignal): Promise<PageObservation | undefined> {
    const controls = this.loginControls
    const index = this.loginHandoff?.actions.findIndex(action => action.ref === ref) ?? -1
    if (!this.ready || !this.login || !controls || index < 0) throw new Error('stale-handoff')
    const page = this.page!
    // Some SSO pages wait for an asynchronous response before navigating. Observe only
    // requests started by this page during the handoff, never their payloads.
    const pending = new Set<Request>()
    const started = (request: Request) => {
      if (['xhr', 'fetch', 'document'].includes(request.resourceType())) pending.add(request)
    }
    let settledAt = 0
    const finished = (request: Request) => { if (pending.delete(request)) settledAt = Date.now() }
    const target = await controls.evaluateHandle((group, i) => group.resolve(i), index).catch(() => undefined)
    try {
      const button = target?.asElement()
      if (!button || controls !== this.loginControls) throw new Error('stale-handoff')
      await this.clearLoginHandoff()
      signal.throwIfAborted()
      page.on('request', started).on('requestfinished', finished).on('requestfailed', finished)
      await button.click({ timeout: 5000 })
      const clickedAt = Date.now()
      // Keep the short handoff for additional verification, but allow a pending
      // request to finish and its response handler to redirect. Never replay the click.
      while (true) {
        signal.throwIfAborted()
        await page.waitForLoadState('domcontentloaded', { timeout: 800 }).catch(() => {})
        const login = await this.refreshLoginState()
        signal.throwIfAborted()
        if (!login) return await this.observe()
        const now = Date.now(), elapsed = now - clickedAt
        const awaitingRedirect = pending.size > 0 || now - settledAt < 750
        if (elapsed >= 15_000 || (elapsed >= 3500 && (this.loginFormVisible || !awaitingRedirect))) break
        await delay(150, undefined, { signal })
      }
    } finally {
      page.off('request', started).off('requestfinished', finished).off('requestfailed', finished)
      await target?.dispose().catch(() => {})
      if (controls === this.loginControls) await this.clearLoginHandoff()
    }
    await this.inspectLoginPage()
    return undefined
  }

  resolve(observationId?: string, ref?: string): LocatedControl {
    if (!observationId || observationId !== this.observation?.id || !ref) throw new Error('stale-observation')
    const control = this.controls.get(ref)
    if (!control) throw new Error('unknown-control')
    return control
  }

  // A single pending boolean per frame. No callable binding or page data crosses
  // the boundary. After the first mutation the next snapshot re-arms the tracker.
  private armTracker(tracker: PageTracker): void {
    if (!this.onPageChange || this.stopped || this.waiting.has(tracker)) return
    const wait = tracker.evaluate(t => t.waitForChange()).catch(() => true).then(changed => {
      this.waiting.delete(tracker)
      if (changed && !this.stopped) this.onPageChange?.()
    })
    this.waiting.set(tracker, wait)
  }

  private async releaseTracker(frame: Frame, tracker: PageTracker): Promise<void> {
    this.trackers.delete(frame)
    await tracker.evaluate(t => t.disconnect()).catch(() => {})
    await this.waiting.get(tracker)
    await tracker.dispose().catch(() => {})
  }

  private async trackerFor(frame: Frame): Promise<PageTracker> {
    const current = this.trackers.get(frame)
    if (current && await current.evaluate(() => true).catch(() => false)) return current
    if (current) await this.releaseTracker(frame, current)
    const tracker = await frame.evaluateHandle(createPageTracker, { epoch: randomUUID(), card: this.site.selectors.card })
    this.trackers.set(frame, tracker)
    return tracker
  }

  async refreshIfChanged(expectedId: string, mode: 'poll' | 'refresh' | 'more' = 'poll'): Promise<PageObservation | undefined> {
    if (!this.ready || this.stopped || this.approvals.review || this.observation?.id !== expectedId) return
    if (mode === 'more' && this.observation.coverage?.more) this.recordLimit = Math.min(this.recordLimit + RECORD_BATCH, MAX_RECORDS)
    const dirty = mode !== 'poll' || this.observation.url !== this.url ||
      (await Promise.all([...this.trackers.values()].map(t => t.evaluate(v => v.changed()).catch(() => true)))).some(Boolean)
    if (!dirty) return
    const refreshed = await this.observe(true)
    return refreshed.id === expectedId ? undefined : refreshed
  }

  private async snapshot(page: Page): Promise<CombinedSnapshot> {
    const rule = executionRule(this.site, page.url())
    const evalArgs = {
      recordLimit: this.recordLimit,
      maxRecords: MAX_RECORDS,
      selectors: this.site.selectors,
      readLabels: this.navigationLabels,
      rule,
      emptyText: this.site.emptyText,
      masks: this.site.screenshotMasks,
      approvalEnabled: this.canApproveAt(page.url()),
      sessionMode: this.sessionMode,
    }
    const tracker = await this.trackerFor(page.mainFrame())
    const main = await page.mainFrame().evaluate(observePage, { ...evalArgs, tracker })
    this.armTracker(tracker)
    const controls: LocatedControl[] = main.controls.map(control => ({ ...control, frame: page.mainFrame() }))
    const childFrames = await this.sameOriginChildFrames(page)
    for (const [frame, tracker] of this.trackers) {
      if (frame !== page.mainFrame() && !childFrames.includes(frame)) await this.releaseTracker(frame, tracker)
    }
    if (!childFrames.length) return { ...main, controls }

    let hasLoginInput = main.hasLoginInput
    let records = main.records
    let columns = main.columns
    let recordSource = main.recordSource
    let recordsState = main.recordsState
    let coverage = main.coverage
    let truncated = main.truncated
    const blocks = [...main.document.blocks]
    const gaps = [...main.document.gaps]
    const texts: string[] = main.text ? [main.text] : []
    let readChildCount = 0

    for (let i = 0; i < childFrames.length; i++) {
      const child = childFrames[i]!
      const prefix = `f${i + 1}`
      const sub = await this.trackerFor(child).then(async tracker => {
        const data = await child.evaluate(observePage, { ...evalArgs, tracker })
        this.armTracker(tracker)
        return data
      }).catch(() => undefined)
      if (!sub) continue
      readChildCount++
      if (sub.hasLoginInput) hasLoginInput = true
      if (sub.truncated) truncated = true
      const remapRef = (ref: string) => `${prefix}${ref}`
      for (const control of sub.controls) {
        if (controls.length >= 160) break
        controls.push({ ...control, ref: remapRef(control.ref), frame: child })
      }
      if (!records.length && (sub.records.length || !recordSource && sub.recordSource)) {
        records = sub.records.map(row => ({
          ...row,
          actions: row.actions.map(act => ({ ...act, ref: remapRef(act.ref) })),
        }))
        columns = sub.columns
        recordSource = sub.recordSource
        recordsState = sub.recordsState
        coverage = sub.coverage
      }
      for (const block of sub.document.blocks) {
        if (blocks.length >= 60) { truncated = true; break }
        if (block.kind === 'table' && block.rowActions?.length) {
          blocks.push({ ...block, rowActions: block.rowActions.map(act => ({ ...act, ref: remapRef(act.ref) })) })
        } else {
          blocks.push(block)
        }
      }
      if (sub.text.trim()) texts.push(sub.text.trim())
    }

    const totalFrames = page.frames().filter(f => f !== page.mainFrame() && !f.isDetached()).length
    const allChildFramesRead = readChildCount > 0 && readChildCount >= totalFrames
    const filteredGaps = gaps.filter(gap => {
      if (gap.kind === 'embedded' && allChildFramesRead) return false
      if (gap.kind === 'unstructured' && blocks.length > 0 && readChildCount > 0) return false
      return true
    })
    const combinedText = texts.join('\n\n').slice(0, 16000)
    return {
      title: main.title,
      text: combinedText,
      controls,
      records,
      ...(columns?.length ? { columns } : {}),
      ...(recordSource ? { recordSource } : {}),
      recordsState,
      ...(coverage ? { coverage } : {}),
      document: { blocks, gaps: filteredGaps, truncated: main.document.truncated || truncated },
      truncated: truncated || combinedText.length >= 16000,
      hasLoginInput,
    }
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

  // Never recycle an old action target just because its DOM position is occupied again.
  private stabilizeRefs(result: CombinedSnapshot): void {
    const oldControls = new Map([...this.controls.values()].map(c => [c.identity, c]))
    const refs = new Map<string, string>()
    for (const control of result.controls) {
      const previous = oldControls.get(control.identity)
      const ref = previous && previous.label === control.label && previous.role === control.role && previous.purpose === control.purpose
        ? previous.ref : 'e' + this.controlSerial++
      refs.set(control.ref, ref)
      control.ref = ref
    }
    const remap = <T extends { ref: string }>(actions: T[]) => actions.flatMap(action => {
      const ref = refs.get(action.ref)
      return ref ? [{ ...action, ref }] : []
    })
    for (const block of result.document.blocks) {
      if (block.kind === 'table' && block.rowActions) block.rowActions = remap(block.rowActions)
    }
    const url = new URL(this.url)
    const keys = result.records.map(row => {
      const id = Object.entries(row.meta ?? {}).find(([key]) => /^(id|key|number|编号|单号|工单号|工单编号)$/i.test(key))?.[1]
      return JSON.stringify([url.origin, url.pathname, url.hash, result.recordSource, row.id, id, row.href, row.name])
    })
    const nextKeys = new Map<string, string>()
    for (const [i, row] of result.records.entries()) {
      const key = keys[i]!
      const unique = keys.indexOf(key) === keys.lastIndexOf(key)
      row.id = (unique && this.recordKeys.get(key)) || 'r' + this.recordSerial++
      if (unique) nextKeys.set(key, row.id)
      row.actions = remap(row.actions)
    }
    this.recordKeys = nextKeys
  }

  async observe(onlyChanges = false): Promise<PageObservation> {
    const page = this.page!
    if (await this.refreshLoginState()) throw new Error('login-required')
    await page.waitForLoadState('domcontentloaded', { timeout: 10_000 })
    if (this.sessionMode) {
      const childFrames = await this.sameOriginChildFrames(page)
      await Promise.allSettled(childFrames.map(frame => frame.waitForLoadState('domcontentloaded', { timeout: 3000 })))
    }
    let result = await this.snapshot(page)
    if (!onlyChanges && this.sessionMode && !result.hasLoginInput && !result.records.length && !result.document.blocks.length && result.text.trim().length < 40) {
      await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {})
      result = await this.snapshot(page)
    }
    if (this.sessionMode && (result.hasLoginInput || await this.refreshLoginState())) {
      if (result.hasLoginInput) this.loginFormVisible = true
      throw new Error('login-required')
    }
    this.stabilizeRefs(result)
    const previous = this.observation
    const nextControls = new Map(result.controls.map(control => [control.ref, control]))
    const { hasLoginInput: _hasLoginInput, ...rest } = result
    const observation: PageObservation = {
      ...rest,
      id: randomUUID(),
      url: page.url(),
      capturedAt: new Date().toISOString(),
      controls: result.controls.map(({ selector: _selector, frame: _frame, identity: _identity, ...control }) => control),
    }
    this.controls = nextControls
    if (onlyChanges && previous && JSON.stringify({ ...observation, id: previous.id, capturedAt: previous.capturedAt }) === JSON.stringify(previous)) return previous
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
  async close(reclaim = false): Promise<void> {
    this.stopped = true
    delete this.onPageChange
    await this.clearLoginHandoff()
    await this.approvals.clear()
    await Promise.all([...this.trackers].map(([frame, tracker]) => this.releaseTracker(frame, tracker)))
    await this.live.close()
    await Promise.allSettled([...this.cdps.values()].map(cdp => cdp.detach()))
    await this.releaseSession(reclaim)
  }

  private async releaseSession(reclaim: boolean): Promise<void> {
    const state = this.service.sessionState({ id: this.browserSessionId })
    const context: BrowserContext | undefined = this.context ?? state?.context
    const browser = reclaim ? context?.browser() : null
    // Let the provider persist any scoped auth state before closing the pages.
    if (state) await this.service.closePage(state)
    await Promise.allSettled([...this.pages].map(page => page.close()))
    this.pages.clear()
    this.cdps.clear()
    delete this.page
    delete this.context
    if (browser) await releaseIdleBrowser(this.service, browser)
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
