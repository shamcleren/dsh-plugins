import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'tsdown'
import { chromium } from 'playwright'
import { beforeAll, beforeEach, afterAll, afterEach, expect, it } from 'vitest'
import config from '../tsdown.client.config.ts'
let directory, server, browser, page, origin
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'live-web-ui-'))
  await build({ ...config, plugins: [...config.plugins, {
    name: 'unused-host-code-renderers',
    // Form/stat UI never uses these host-only code renderers. Fail if that changes.
    resolveId(id) { if (id === '@deepseek-ai/dsh-client-ui-primitives') return '\0host-code-renderers.js' },
    load(id) { if (id === '\0host-code-renderers.js') return 'const unsupported=()=>{throw new Error("Host code rendering requires the official-profile smoke test")};export {unsupported as CodeBlock,unsupported as DiffBlock,unsupported as JsonTree,unsupported as writeClipboard};' },
  }], config: false, entry: { ui: 'tests/fixtures/workspace-ui.tsx' }, outDir: directory, format: 'esm', deps: { alwaysBundle: [/./] }, outputOptions: { codeSplitting: false, entryFileNames: 'ui.js' }, report: false })
  const bytes = await readFile(join(directory, 'ui.js'))
  server = createServer((req, res) => {
    res.setHeader('content-type', req.url === '/ui.js' ? 'text/javascript' : 'text/html; charset=utf-8')
    res.end(req.url === '/ui.js' ? bytes : '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0;background:#f5f7fb;color:#243047}#root{max-width:440px;min-height:100vh;margin:auto;background:#fff;border:1px solid #dce3ee}</style><div id="root"></div><script type="module" src="/ui.js"></script>')
  }).listen(0, '127.0.0.1'); await once(server, 'listening'); origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) })
}, 45_000)
beforeEach(async () => { page = await browser.newPage({ viewport: { width: 400, height: 1000 } }); const errors = []; page.on('pageerror', error => errors.push(error.message)); await page.goto(origin); await page.waitForFunction(() => !!window.reviewUI, undefined, { timeout: 5000 }).catch(() => { throw new Error('UI did not mount: ' + errors.join('; ')) }); await page.getByRole('heading', { name: '服务市场 · 交互验收' }).waitFor() })
afterEach(async () => { await page.close() })
afterAll(async () => { await browser?.close(); if (server) { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed } if (directory) await rm(directory, { recursive: true, force: true }) })
const patch = value => page.evaluate(next => window.reviewUI.patch(next), value)
const screenshot = async name => { if (process.env.DSH_LIVE_WEB_UI_ARTIFACT_DIR ?? process.env.DSH_SAAS_UI_ARTIFACT_DIR) { const outDir = process.env.DSH_LIVE_WEB_UI_ARTIFACT_DIR ?? process.env.DSH_SAAS_UI_ARTIFACT_DIR; await mkdir(outDir, { recursive: true }); await page.screenshot({ path: join(outDir, name + '.png'), fullPage: true }) } }

it('shows selectable results directly in a narrow panel and renders actual GenUI form validation and multiline input', async () => {
  await page.getByRole('heading', { name: '初始化助手', exact: true }).waitFor()
  expect(await page.getByRole('button', { name: '调试', exact: true }).count()).toBe(0)
  await screenshot('saas-records')
  await patch({ phase: 'awaiting_input', question: { id: '00000000-0000-4000-8000-000000000003', title: '补充本次任务', fields: [{ name: 'message', label: '需要发送的内容', type: 'textarea', required: true }] } })
  await page.getByRole('heading', { name: '补充本次任务', exact: true }).waitFor()
  expect(await page.getByRole('button', { name: '提交并继续', exact: true }).isDisabled()).toBe(true)
  expect(await page.evaluate(() => window.reviewUI.calls.filter(call => call.method === 'answer').length)).toBe(0)
  await page.locator('textarea').fill('第一行任务\n第二行补充说明')
  await screenshot('saas-review-form')
  await page.getByRole('button', { name: '提交并继续', exact: true }).evaluate(button => { button.click(); button.click() })
  await page.getByRole('status').filter({ hasText: '已提交' }).waitFor()
  expect(await page.evaluate(() => window.reviewUI.calls.filter(call => call.method === 'answer'))).toMatchObject([{ payload: { answers: { message: '第一行任务\n第二行补充说明' } } }])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await patch({ phase: 'awaiting_input', question: { id: '00000000-0000-4000-8000-000000000004', title: '可选说明', fields: [{ name: 'note', label: '备注', required: false, type: 'text' }] } })
  await page.getByRole('button', { name: '跳过可选参数', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '已提交' }).waitFor()
  expect(await page.evaluate(() => window.reviewUI.calls.filter(call => call.method === 'answer').at(-1).payload.answers)).toEqual({})
}, 15_000)

it('keeps filtered records alongside the live page and receipts, and signals stale state after disconnect', async () => {
  await page.getByRole('searchbox').fill('复杂')
  await patch({ view: 'details', selected: { id: 'r0', name: '初始化助手', version: 'v1.2', type: '单智能体', description: '', tags: [], actions: [] }, details: { id: 'details', url: 'https://portal.example.test/config', title: '配置', text: '只读配置正文', controls: [], records: [], recordsState: 'unavailable', capturedAt: '2026-11-23T08:01:00Z', truncated: false }, executions: [{ id: 'fixture', mode: 'debug', status: 'completed', input: '17+25（合成结果，用于UI验收）', output: '42', url: 'https://portal.example.test/config', startedAt: '2026-11-23T08:02:00Z', updatedAt: '2026-11-23T08:02:01Z' }] })
  await page.locator('.lw-agent .lw-stream[data-stale=false] canvas').waitFor()
  const live = page.getByRole('button', { name: '原网页', exact: true })
  const results = page.getByRole('button', { name: '执行结果', exact: true })
  const heading = page.getByRole('heading', { name: '长名称与复杂输入验证助手', exact: true })
  expect(await heading.isVisible()).toBe(true)
  await live.click()
  expect(await page.locator('.lw-agent canvas').count()).toBe(0)
  await results.click()
  await page.getByText('42', { exact: true }).waitFor()
  await live.click()
  await page.locator('.lw-agent .lw-stream[data-stale=false] canvas').waitFor()
  expect(await heading.isVisible()).toBe(true)
  expect(await page.getByRole('searchbox').inputValue()).toBe('复杂')
  expect(await page.evaluate(() => window.reviewUI.calls.map(c => c.method))).not.toContain('view')
  await live.click()
  await screenshot('saas-review-results')
  await page.evaluate(() => window.reviewUI.disconnect(true))
  await page.getByRole('alert').filter({ hasText: '连接已中断' }).waitFor()
  expect(await page.getByText('42', { exact: true }).isVisible()).toBe(true)
  expect(await page.getByRole('button', { name: '调试', exact: true }).isDisabled()).toBe(true)
  await page.evaluate(() => window.reviewUI.disconnect(false)); await page.getByRole('button', { name: '重新连接', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: '连接已中断' }).waitFor({ state: 'detached' })
}, 15_000)

it('opens the original-page dialog, suspends stale frames, and offers keyboard escape', async () => {
  await page.getByRole('button', { name: '放大', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '实时页面', exact: true })
  await dialog.getByRole('img').waitFor()
  await dialog.getByRole('button', { name: '接管浏览器', exact: true }).click()
  await dialog.getByRole('button', { name: '交还 Agent 并继续', exact: true }).waitFor()
  await page.evaluate(() => window.reviewUI.disconnectFrame(true))
  await dialog.getByRole('status').filter({ hasText: '画面暂时中断' }).waitFor()
  expect(await dialog.getByRole('img').getAttribute('aria-disabled')).toBe('true')
  await screenshot('saas-review-disconnected-frame')
  await page.evaluate(() => window.reviewUI.disconnectFrame(false))
  await dialog.locator('canvas[aria-disabled=false]').waitFor()
  await page.keyboard.press('Escape'); expect(await dialog.isVisible()).toBe(false)
}, 15_000)

it('shows one query view for existing presentation values while preserving record selection', async () => {
  for (const view of ['table', 'list', 'summary']) {
    const siteName = '查询测试 · ' + view
    await patch({ view, siteName })
    await page.getByRole('heading', { name: siteName, exact: true }).waitFor()
    expect(await page.getByRole('region', { name: '查询结果', exact: true }).isVisible()).toBe(true)
    expect(await page.getByRole('button', { name: /^(表格|列表)$/ }).count()).toBe(0)
    expect(await page.getByRole('heading', { name: '初始化助手', exact: true }).count()).toBe(1)
  }
  await page.getByRole('button', { name: '让 Agent 查看 初始化助手', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '已提交' }).waitFor()
  expect(await page.evaluate(() => window.reviewUI.calls.filter(call => call.method === 'select'))).toMatchObject([{
    payload: { observationId: '00000000-0000-4000-8000-000000000002', recordId: 'r0' },
  }])
}, 15_000)

it('uses the live page as the original view without a DOM reconstruction', async () => {
  await patch({ view: 'details', listing: undefined, details: undefined })
  const frame = page.locator('.lw-agent .lw-stream[data-stale=false] canvas')
  await frame.waitFor()
  expect(await page.getByRole('button', { name: '原网页', exact: true }).getAttribute('aria-expanded')).toBe('true')
  expect(await page.getByRole('button', { name: '结构视图', exact: true }).count()).toBe(0)
  expect(await frame.getAttribute('aria-disabled')).toBe('true')
  await page.getByRole('button', { name: '接管浏览器', exact: true }).click()
  await frame.and(page.locator('[width="480"][aria-disabled=false]')).waitFor()
  const box = await frame.boundingBox()
  await page.mouse.move(box.x + 50, box.y + 80)
  await page.mouse.wheel(0, 90)
  await page.waitForFunction(() => window.reviewUI.calls.some(call => call.method === 'input' && call.payload.input.kind === 'scroll'))
  const scroll = await page.evaluate(() => window.reviewUI.calls.find(call => call.method === 'input').payload)
  expect(scroll).toMatchObject({ epoch: 2, input: { kind: 'scroll', x: expect.any(Number), y: expect.any(Number) } })
  expect(scroll.input.delta).toBeGreaterThanOrEqual(90)
  await screenshot('saas-docked-original')
  await page.getByRole('button', { name: '交还 Agent 并继续', exact: true }).click()
  await frame.and(page.locator('[aria-disabled=true]')).waitFor()
}, 15_000)

it('keeps the login popup and forwards composed text from its keyboard field', async () => {
  await patch({ phase: 'human', humanReason: 'login' })
  const modal = page.getByRole('dialog', { name: '实时页面' })
  const frame = modal.locator('canvas[aria-disabled=false]')
  await frame.click()
  const keyboard = modal.getByRole('textbox', { name: '输入到登录网页' })
  await keyboard.fill('用于测试的中文输入')
  await page.waitForFunction(() => window.reviewUI.calls.some(call => call.method === 'input' && call.payload.input.kind === 'text'))
  expect(await page.evaluate(() => window.reviewUI.calls.find(call => call.payload.input?.kind === 'text').payload.input.text)).toBe('用于测试的中文输入')
}, 15_000)

it('shows the action, proposed parameters and static screenshot before the owner can approve', async () => {
  const id = '00000000-0000-4000-8000-000000000009'
  await patch({ phase: 'awaiting_approval', approvalEnabled: true, review: {
    id, action: 'fill', label: '检索数量', before: '5', after: '8', expiresAt: '2099-01-01T00:00:00.000Z',
    url: 'https://portal.example.test/config', pageTitle: '智能体配置', fields: [], fieldsLimited: false,
    target: { left: 9, top: 12, width: 30, height: 8 },
  } })
  const card = page.getByRole('region', { name: '确认网页操作' })
  await card.getByText('填写 · 检索数量').waitFor()
  await card.getByRole('img', { name: '操作前的原页面截图' }).waitFor()
  await card.getByText('8', { exact: true }).waitFor()
  await screenshot('saas-approval-card')
  await card.getByRole('button', { name: '放大查看原页面' }).click()
  const zoom = page.getByRole('dialog', { name: '操作前的原页面截图' })
  await zoom.waitFor()
  await zoom.getByRole('button', { name: '收起页面' }).click()
  await card.getByRole('button', { name: '确认并执行' }).click()
  await card.waitFor({ state: 'detached' })
  expect(await page.evaluate(() => window.reviewUI.calls.filter(call => call.method === 'approve'))).toMatchObject([
    { payload: { approvalId: id } },
  ])
}, 15_000)

it('manages sites visually without YAML editing and switches active portal in a 400px panel', async () => {
  await page.getByRole('button', { name: '站点', exact: true }).click()
  const manager = page.getByRole('region', { name: '常用站点' })
  await manager.getByRole('heading', { name: '服务市场 · 交互验收' }).waitFor()
  await manager.getByRole('button', { name: '收藏站点', exact: true }).click()
  await manager.getByLabel('站点名称 *').fill('Jira Ops')
  await manager.getByLabel('入口地址 (HTTPS) *').fill('https://jira.example.test/issues')
  await manager.getByLabel('额外只读按钮文案（可选，逗号或换行分隔）').fill('View Issue, Board')
  await manager.getByLabel('Agent 站点提示（可选，追加到系统提示词）').fill('Filter open P1 issues first.')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await manager.getByRole('button', { name: '保存站点', exact: true }).click()
  await manager.getByRole('heading', { name: 'Jira Ops', exact: true }).waitFor()
  expect(await page.evaluate(() => window.reviewUI.calls.find(call => call.method === 'saveSite'))).toMatchObject({
    payload: {
      site: {
        name: 'Jira Ops',
        url: 'https://jira.example.test/issues',
        allowedOrigins: ['https://jira.example.test'],
        readOnlyLabels: ['View Issue', 'Board'],
        promptHint: 'Filter open P1 issues first.',
      },
    },
  })
  await manager.getByRole('button', { name: '打开', exact: true }).click()
  await page.getByRole('heading', { name: 'Jira Ops', exact: true }).waitFor()
  expect(await page.getByRole('combobox', { name: '切换常用站点' }).inputValue()).toBe('jira-ops')
}, 15_000)

it('filters by terms, types and tags, compares across filters locally, then sends only the chosen row', async () => {
  const search = page.getByRole('searchbox', { name: '在已读取的记录中搜索' })
  const records = page.locator('.lw-records article')
  await search.fill('Ｖ１.２ 参数')
  expect(await records.count()).toBe(1)
  await search.press('Escape')
  await page.getByRole('button', { name: '按标签筛选 运维' }).click()
  expect(await records.count()).toBe(1)
  await page.getByRole('button', { name: '对比 初始化助手' }).click()
  await page.getByRole('button', { name: '移除标签 运维' }).click()
  await page.getByRole('button', { name: '工作流 1', exact: true }).click()
  expect(await records.count()).toBe(1)
  await page.getByRole('button', { name: '对比 长名称与复杂输入验证助手' }).click()
  const comparison = page.getByRole('region', { name: '对比', exact: true })
  expect(await comparison.innerText()).toContain('v1.2')
  expect(await comparison.innerText()).toContain('v2.0')
  expect(await comparison.getByText('不在当前筛选范围').count()).toBe(1)
  await screenshot('saas-compare')
  await search.fill('no matches')
  await page.getByText('没有匹配的记录，试试减少筛选条件。').waitFor()
  await page.getByRole('button', { name: '显示全部记录' }).click()
  expect(await records.count()).toBe(0)
  expect(await comparison.getByRole('button', { name: /让 Agent 查看/ }).count()).toBe(2)
  expect(await search.evaluate(element => document.activeElement === element)).toBe(true)
  expect(await page.evaluate(() => window.reviewUI.calls)).toEqual([])
  await comparison.getByRole('button', { name: '让 Agent 查看 长名称与复杂输入验证助手' }).evaluate(button => { button.click(); button.click() })
  await page.getByRole('status').filter({ hasText: '已提交' }).waitFor()
  expect(await page.evaluate(() => window.reviewUI.calls)).toEqual([{ method: 'select',
    payload: { sessionId: 'ui-review', observationId: '00000000-0000-4000-8000-000000000002', recordId: 'r1', locale: 'zh' } }])
  expect(await comparison.getByRole('button', { name: '让 Agent 查看 初始化助手' }).isDisabled()).toBe(true)
}, 15_000)

it('mounts one picker after the answer even when the host never mounts the folded tool rows', async () => {
  await page.evaluate(() => {
    const { apply, createRoot, createElement, state } = window.reviewUI
    const slots = new Map()
    const session = state()
    let locale
    apply({
      locale: { register: (_, dict) => { locale = dict.zh }, bind: () => key => locale[key] },
      effect: effect => effect(),
      get: () => ({ rpc: { call: async () => ({ ok: true, value: state() }) } }),
      slots: { inject: (_, register) => register(), register: (meta, view) => slots.set(meta.name, { meta, view }) },
      sidebarRightTabs: { register() {} },
    })
    const { meta, view } = slots.get('conversation.chat.turnTail')
    const result = JSON.stringify({ ...session, listing: undefined, observation: session.listing })
    const tool = (seq, text, extra = {}) => ({ root: {
      name: 'web_present', seq, kind: 'tool-result', content: [{ type: 'text', text }], isError: false, ...extra,
    } })
    const calls = [
      tool(1, 'old presentation', { name: 'saas_present' }), tool(3, result), tool(4, 'other', { name: 'web_browse' }),
      tool(5, 'failed', { isError: true }), { root: { phase: 'start', name: 'web_present' } }, tool(8, 'late'),
    ]
    const legacyOnly = [tool(2, result, { name: 'saas_present' })]
    const useChat = read => read({ nodes: { turnDataSource: (turn, kind) => {
      if (kind !== 'tool-call') throw Error('unexpected node kind')
      return { subscribe: () => () => {}, getSnapshot: () => turn === 2 ? calls : legacyOnly }
    } } })
    const tail = document.createElement('div')
    tail.id = 'answers'
    document.body.prepend(tail)
    createRoot(tail).render([1, 2].map(turn => createElement(view, {
      ...meta.inject(session.sessionId), key: turn, turn: { turn, end: { seq: 6 } }, seq: 2, useChat,
    })))
  })
  const answer = page.locator('#answers')
  await answer.getByRole('searchbox').first().fill('v2.0')
  // Both current web_present and legacy saas_present history turns render cleanly.
  expect(await answer.locator('.lw-chat').count()).toBe(2)
  expect(await answer.locator('article h3').first().textContent()).toBe('长名称与复杂输入验证助手')
  expect(await answer.locator('.lw-tool-link').count()).toBe(0)
})

it('shares live filters with the conversation card and retires it when a newer result reuses r0', async () => {
  await page.goto(origin + '/?chat')
  const chat = page.locator('.lw-chat')
  const panel = page.locator('.lw-workspace')
  await chat.getByRole('searchbox').fill('v1.2')
  await chat.getByRole('button', { name: '对比 初始化助手' }).click()
  expect(await panel.getByRole('searchbox').inputValue()).toBe('v1.2')
  expect(await panel.getByRole('region', { name: '对比' }).isVisible()).toBe(true)
  await panel.getByRole('button', { name: '站点', exact: true }).click()
  await panel.getByRole('button', { name: '返回', exact: true }).click()
  expect(await chat.getByRole('searchbox').inputValue()).toBe('v1.2')
  await chat.getByRole('button', { name: '让 Agent 查看 初始化助手' }).click()
  await panel.getByText('已提交，等待 Agent').waitFor()
  const replacement = { id: '00000000-0000-4000-8000-000000000012', recordsState: 'ready', capturedAt: '2026-11-23T08:00:00Z',
    url: 'https://portal.example.test/agents', records: [{ id: 'r0', name: '新记录', description: '', type: '', tags: [], version: '' }] }
  await patch({ phase: 'ready', listing: replacement, selectedId: undefined, selected: undefined })
  await panel.getByRole('heading', { name: '新记录' }).waitFor()
  expect(await chat.count()).toBe(0)
  expect(await panel.getByRole('searchbox').inputValue()).toBe('')
  expect(await panel.getByRole('region', { name: '对比' }).count()).toBe(0)
  expect(await panel.locator('article[data-selected=true]').count()).toBe(0)
  await page.getByRole('button', { name: '侧栏面板' }).click()
  expect(await page.evaluate(() => window.reviewUI.calls.map(c => c.method))).toEqual(['listSites', 'select', 'openPanel'])
}, 15_000)

it('recognizes result cards through a read-only site mapping and rejects incomplete or invalid selectors', async () => {
  await patch({ configured: false, siteName: '', sites: [], browserReady: false, listing: undefined })
  await page.getByRole('button', { name: '站点', exact: true }).click()
  await page.getByRole('button', { name: '收藏站点', exact: true }).click()
  const form = page.locator('.lw-site-form')
  await form.getByLabel('站点名称 *').fill('工单中心')
  await form.getByLabel('入口地址 (HTTPS) *').fill('https://desk.example.test/')
  await form.getByText('识别结果卡片').click()
  await form.getByPlaceholder('.result-card').fill('.ticket')
  await form.getByRole('button', { name: '保存站点' }).click()
  await page.getByRole('alert').filter({ hasText: '请填写卡片和名称' }).waitFor()
  await form.getByPlaceholder('.title').fill('[')
  await form.getByRole('button', { name: '保存站点' }).click()
  expect(await page.evaluate(() => window.reviewUI.calls.some(c => c.method === 'saveSite'))).toBe(false)
  await form.getByPlaceholder('.title').fill('.summary')
  await form.getByPlaceholder('.tag', { exact: true }).fill('.badge')
  await form.getByRole('button', { name: '保存站点' }).click()
  expect(await page.evaluate(() => window.reviewUI.calls.find(c => c.method === 'saveSite').payload.site.selectors)).toEqual({
    card: '.ticket', name: '.summary', tags: '.badge', results: ':not(*)', search: ':not(*)',
    version: ':not(*)', type: ':not(*)', description: ':not(*)',
  })
}, 15_000)

it('keeps long English and website text in a 300px dark dock even when the host window is wide', async () => {
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.goto(origin + '/?en')
  await page.addStyleTag({ content: '#root{width:300px;background:#151a23;--dsw-alias-bg-layer-1:#151a23;--dsw-alias-bg-layer-2:#1d222d;--dsw-alias-label-primary:#f2f5ff;--dsw-alias-link:#789aff}' })
  const long = 'Long-'.repeat(23)
  const rows = Array.from({ length: 15 }, (_, i) => ({ id: 'r' + i, name: 'Ticket ' + i, type: 'Group ' + i,
    description: 'Request details ' + i, tags: ['team'], version: 'v1' }))
  rows[0] = { ...rows[0], name: long, description: '<img src=x onerror=alert(1)>' + long, tags: [long, 'team', 'team', 'release', 'beta'] }
  await patch({ siteName: 'Service directory', listing: { id: 'new-list', url: 'https://portal.example.test/tickets',
    recordsState: 'ready', capturedAt: '2026-11-23T08:00:00Z', records: rows, truncated: true } })
  const dock = page.locator('.lw-workspace')
  await dock.getByText('Service directory').waitFor()
  await dock.getByText('This view contains only the captured part of the page.').waitFor()
  expect(await dock.getByRole('combobox', { name: 'Type' }).count()).toBe(1)
  expect(await dock.locator('.lw-records article').count()).toBe(12)
  await dock.getByRole('button', { name: /Show more records/ }).click()
  expect(await dock.locator('.lw-records article').count()).toBe(15)
  await dock.getByRole('button', { name: /\+1 Expand/ }).click()
  await dock.getByRole('button', { name: 'Filter by tag beta' }).waitFor()
  expect(await dock.locator('img').count()).toBe(0)
  await dock.getByRole('button', { name: 'Compare ' + long, exact: true }).click()
  await dock.getByRole('button', { name: 'Compare Ticket 14', exact: true }).click()
  expect(await dock.locator('.lw-records article').count()).toBe(13)
  expect(await dock.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dock.getByRole('combobox', { name: 'Type' }).selectOption('Group 14')
  expect(await dock.locator('.lw-records article').count()).toBe(0)
  await dock.getByRole('button', { name: 'Clear comparison' }).click()
  expect(await dock.locator('.lw-records article').count()).toBe(1)
  await screenshot('live-web-narrow-dark')
}, 15_000)

it('keeps local exploration available offline without dispatching actions and exposes a single recovery path', async () => {
  await page.evaluate(() => window.reviewUI.disconnect(true))
  await page.getByRole('alert').filter({ hasText: '连接已中断' }).waitFor()
  await page.getByRole('searchbox').fill('运维')
  expect(await page.locator('.lw-records article').count()).toBe(1)
  expect(await page.getByRole('button', { name: '让 Agent 查看 初始化助手' }).isDisabled()).toBe(true)
  await page.getByRole('button', { name: '对比 初始化助手' }).click()
  await page.evaluate(() => window.reviewUI.disconnect(false))
  await page.getByRole('button', { name: '重新连接' }).click()
  await page.getByRole('alert').waitFor({ state: 'detached' })
  expect(await page.getByRole('searchbox').inputValue()).toBe('运维')
  expect(await page.getByRole('button', { name: '让 Agent 查看 初始化助手' }).isEnabled()).toBe(true)
  expect(await page.evaluate(() => window.reviewUI.calls)).toEqual([])
}, 15_000)

it('renders Data-Bound GenUI dashboard in chat, escapes untrusted markdown, dispatches controls, and preserves historical read-only snapshots', async () => {
  await page.setViewportSize({ width: 820, height: 1000 })
  await page.goto(origin + '/?snapshot')
  const chat = page.locator('.lw-chat[data-snapshot=live]')
  await chat.getByRole('heading', { name: '工单看板 · Data-Bound GenUI' }).waitFor()
  // Untrusted website markdown/KaTeX in summary must never produce live links or KaTeX math.
  expect(await chat.locator('a[href="https://evil.test"]').count()).toBe(0)
  expect(await chat.locator('.katex').count()).toBe(0)
  expect(await chat.getByText('已读取记录').isVisible()).toBe(true)
  expect(await chat.getByText('分布概览').isVisible()).toBe(true)

  // Trigger a safe page control directly from the GenUI card.
  await chat.getByRole('button', { name: '下一页', exact: true }).click()
  await page.waitForFunction(() => window.reviewUI.calls.some(c => c.method === 'triggerControl'))
  expect(await page.evaluate(() => window.reviewUI.calls.find(c => c.method === 'triggerControl').payload)).toMatchObject({
    observationId: '00000000-0000-4000-8000-000000000002',
    ref: 'e9',
    action: 'click',
  })

  // Switch between Smart View (Data-Bound GenUI) and Card Compare view in place.
  await chat.getByRole('button', { name: '卡片对比', exact: true }).click()
  await chat.getByRole('searchbox', { name: '在已读取的记录中搜索' }).waitFor()
  await chat.getByRole('button', { name: '智能视图', exact: true }).click()
  await chat.getByText('分布概览').waitFor()

  // When a newer observation arrives reusing r0, the chat card stays visible as a historical read-only snapshot with disabled session buttons.
  const replacement = {
    id: '00000000-0000-4000-8000-000000000099', recordsState: 'ready', capturedAt: '2026-12-19T09:00:00Z',
    url: 'https://issues.example.test/next', title: 'Next Page', text: '', controls: [], truncated: false,
    records: [{ id: 'r0', name: '新页面工单', description: '', type: '', tags: [], version: '', actions: [] }],
  }
  await patch({ phase: 'ready', listing: replacement, observation: replacement })
  const historical = page.locator('.lw-chat[data-snapshot=historical]')
  await historical.waitFor()
  expect(await historical.getByText('快照', { exact: true }).isVisible()).toBe(true)
  expect(await historical.getByText('初始化助手').isVisible()).toBe(true)
  expect(await historical.getByRole('button', { name: '下一页', exact: true }).isDisabled()).toBe(true)
  expect(await historical.getByRole('button', { name: '侧栏面板', exact: true }).isEnabled()).toBe(true)
}, 15_000)

it('renders structured details Data-Bound GenUI with tabs, fields, gaps callout, and quick URL opener in sidebar', async () => {
  await page.setViewportSize({ width: 520, height: 1000 })
  await page.goto(origin + '/?details-snap')
  const card = page.locator('.lw-chat')
  await card.getByRole('heading', { name: '配置详情快照' }).waitFor()
  expect(await card.getByText('gpt-safe · $100').isVisible()).toBe(true)
  expect(await card.getByText('已隐藏').isVisible()).toBe(true)
  expect(await card.getByText('已开启').isVisible()).toBe(true)
  expect(await card.getByText('部分页面区域未完整结构化').isVisible()).toBe(true)
  // Switch to table tab inside the GenUI details view (local tab interaction).
  await card.getByRole('tab', { name: '数据表' }).click()
  await card.getByText('ap-east').waitFor()

  // Quick URL bar in sidebar opens any HTTPS site without MCP or pre-config.
  const dock = page.locator('.lw-workspace')
  const urlInput = dock.getByRole('textbox', { name: '打开网页' })
  await urlInput.fill('https://any-console.example.test/dashboard')
  await dock.getByRole('button', { name: '打开', exact: true }).click()
  await dock.getByText('当前会话网页').waitFor()
  expect(await page.evaluate(() => window.reviewUI.calls.find(c => c.method === 'openUrl').payload)).toMatchObject({
    url: 'https://any-console.example.test/dashboard',
  })
  // One-click Save site opens SiteManager pre-filled with the session site URL.
  await dock.getByRole('button', { name: '收藏站点', exact: true }).click()
  const form = dock.locator('.lw-site-form')
  await form.waitFor()
  expect(await form.getByLabel('入口地址 (HTTPS) *').inputValue()).toBe('https://any-console.example.test/dashboard')
}, 15_000)

it('renders open GenUI specs with live slider+computed formulas, segmented-control+when switching, $bind choices/carousel, and fill approval handoff', async () => {
  await page.setViewportSize({ width: 820, height: 1000 })
  await page.goto(origin + '/?open-spec')
  const card = page.locator('.lw-chat[data-snapshot=live]')
  await card.getByRole('heading', { name: '开放式交互模拟面板' }).waitFor()
  // Live computed formula evaluates initial slider value (6 * 100 = 600).
  await expect.poll(() => card.innerText()).toContain('600')
  // Adjusting slider recalculates locally with zero RPC round-trips.
  const slider = card.locator('input[type=range]')
  await slider.fill('12')
  await expect.poll(() => card.innerText()).toContain('1200')
  expect(await page.evaluate(() => window.reviewUI.calls.filter(c => c.method === 'triggerControl').length)).toBe(0)

  // Segmented control switches between $bind records_choices and $bind records_cards carousel locally.
  await card.getByText('选择一条或多条记录交给 Agent 继续处理').waitFor()
  await card.getByText('卡片漫游', { exact: true }).click()
  await card.getByText('检查项目初始化参数').waitFor()
  expect(await page.evaluate(() => window.reviewUI.calls.filter(c => c.method === 'followup').length)).toBe(0)

  // Submitting form with fill:<ref> routes directly into triggerControl(action='fill') for approval review.
  await card.getByRole('button', { name: '填入控制台（需确认）' }).click()
  await page.waitForFunction(() => window.reviewUI.calls.some(c => c.method === 'triggerControl'))
  expect(await page.evaluate(() => window.reviewUI.calls.find(c => c.method === 'triggerControl').payload)).toMatchObject({
    observationId: '00000000-0000-4000-8000-000000000002',
    ref: 'c1',
    action: 'fill',
    text: '12',
  })
}, 15_000)

it('blends into the session composer via SessionWebDock (hidden when idle, inline approval/login) and ComposerWebTrigger', async () => {
  await page.setViewportSize({ width: 640, height: 900 })
  await page.goto(origin + '/?dock')
  const dock = page.locator('.lw-session-dock')
  // Active browser shows compact live strip above composer.
  await dock.waitFor()
  expect(await dock.getByText('服务市场 · 交互验收').isVisible()).toBe(true)

  // Idle session hides the dock completely (zero visual clutter).
  await patch({ browserReady: false, phase: 'ready', review: undefined, question: undefined })
  await dock.waitFor({ state: 'detached' })

  // Composer globe trigger opens quick URL popover and attaches any HTTPS site directly.
  await page.getByRole('button', { name: '接入实时网页', exact: true }).click()
  const popover = page.getByRole('dialog', { name: '接入实时网页' })
  await popover.waitFor()
  await popover.getByRole('textbox', { name: '打开网页' }).fill('https://docs.example.test/guide')
  await popover.getByRole('button', { name: '打开', exact: true }).click()
  await popover.waitFor({ state: 'detached' })
  await dock.waitFor()
  expect(await dock.getByText('docs.example.test').isVisible()).toBe(true)

  // Write approval renders inline inside SessionWebDock right above the composer (no sidebar required).
  const approvalId = '00000000-0000-4000-8000-000000000077'
  await patch({ phase: 'awaiting_approval', approvalEnabled: true, review: {
    id: approvalId, action: 'click', label: '发布变更', expiresAt: '2099-01-01T00:00:00.000Z',
    url: 'https://docs.example.test/guide', pageTitle: 'Guide', fields: [], fieldsLimited: false,
    target: { left: 10, top: 10, width: 20, height: 10 },
  } })
  await dock.getByText('点击 · 发布变更').waitFor()
  await dock.getByRole('button', { name: '确认并执行' }).click()
  await page.waitForFunction(() => window.reviewUI.calls.some(c => c.method === 'approve'))
  expect(await page.evaluate(() => window.reviewUI.calls.find(c => c.method === 'approve').payload)).toMatchObject({ approvalId })
}, 15_000)
