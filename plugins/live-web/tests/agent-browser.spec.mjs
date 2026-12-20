import { createServer } from 'node:http'
import { once } from 'node:events'
import { readLivePackets } from '../src/client/live-stream.ts'
import { chromium } from 'playwright'
import { beforeAll, afterAll, expect, it, vi } from 'vitest'
import { AgentBrowser, DEFAULT_READ_LABELS } from '../src/agent-browser.ts'
import { createSessionSite, Site } from '../src/site.ts'
import { startFixture } from '../scripts/fixture.mjs'

let browser, context, page, fixture, adapter
beforeAll(async () => {
  fixture = await startFixture()
  browser = await chromium.launch({ headless: true })
  context = await browser.newContext({ serviceWorkers: 'block' }); page = await context.newPage()
  adapter = new AgentBrowser({ read: async () => {}, sessionState: () => ({ page }), closePage: async () => page.close() }, 'native-fixture', Site.parse(fixture.site))
}, 20_000)
afterAll(async () => { await adapter?.close(); await browser?.close(); await fixture?.close() })
const act = args => adapter.act(args, new AbortController().signal)

it('queries from observed controls, rejects old refs, and reads configuration without exposing a password', async () => {
  await act({ action: 'open' })
  await page.locator('.resource-card-home').first().waitFor()
  let observed = await act({ action: 'observe' })
  const first = observed
  observed = await act({ action: 'fill', observation_id: observed.id, ref: observed.controls.find(control => control.canFill).ref, text: '初始化' })
  await expect(act({ action: 'press', observation_id: first.id, ref: first.controls.find(control => control.canFill).ref })).rejects.toThrow('stale-observation')
  await act({ action: 'press', observation_id: observed.id, ref: observed.controls.find(control => control.canFill).ref })
  await page.locator('.resource-card-home').nth(3).waitFor({ state: 'detached' })
  observed = await act({ action: 'observe' })
  expect(observed.records).toHaveLength(3)
  expect(observed.records[0].actions[0].label).toBe('去配置调试')
  observed = await act({ action: 'click', observation_id: observed.id, ref: observed.records[0].actions[0].ref })
  expect(new URL(observed.url).pathname).toBe('/agents/config')
  expect(observed.text).toContain('配置')
  expect(observed.controls.some(control => control.value === 'fixture-model')).toBe(true)
  expect(JSON.stringify(observed)).not.toContain('fixture-secret')
  expect(observed.controls.find(control => control.label === '自定义 Prompt').value).toBe('自定义 Prompt')
  expect(observed.controls.find(control => control.label === '引用角色').value).toBe('')
  const save = observed.controls.find(control => control.label === '保存')
  expect(save.canClick).toBe(false)
  await expect(act({ action: 'click', observation_id: observed.id, ref: save.ref })).rejects.toThrow('read-only')
}, 20_000)

it('revalidates a search input after it becomes a password or loses its authorized selector', async () => {
  await act({ action: 'open' })
  await page.setContent('<main><input class="div-input" contenteditable="true" aria-label="Search"></main>')
  let observed = await act({ action: 'observe' })
  let search = observed.controls.find(control => control.purpose === 'search')
  await page.locator(fixture.site.selectors.search).evaluate(el => { el.type = 'password' })
  await expect(act({ action: 'fill', observation_id: observed.id, ref: search.ref, text: 'must-not-type' })).rejects.toThrow('page-changed-observe-again')
  await expect(act({ action: 'press', observation_id: observed.id, ref: search.ref })).rejects.toThrow('page-changed-observe-again')
  expect(await page.locator(fixture.site.selectors.search).inputValue()).toBe('')
  await page.locator(fixture.site.selectors.search).evaluate(el => { el.type = 'text' })
  observed = await act({ action: 'observe' }); search = observed.controls.find(control => control.purpose === 'search')
  await page.locator(fixture.site.selectors.search).evaluate(el => { el.outerHTML = '<input aria-label="系统提示词" value="unchanged">' })
  await expect(act({ action: 'fill', observation_id: observed.id, ref: search.ref, text: 'must-not-type' })).rejects.toThrow('page-changed-observe-again')
  expect(await page.getByLabel('系统提示词').inputValue()).toBe('unchanged')
})

it('redacts visible secrets including contenteditable, masked controls and controls beyond the observation limit', async () => {
  await page.setContent('<main><div contenteditable="true" aria-label="API token">editable-secret</div><section class="private"><input aria-label="Account" value="masked-value"><div contenteditable="true">masked-text</div></section>' + '<button>filler</button>'.repeat(180) + '<div contenteditable="true" aria-label="密钥">late-secret</div></main>')
  adapter.site.screenshotMasks.push('.private')
  const observation = await act({ action: 'observe' })
  for (const secret of ['editable-secret', 'masked-value', 'masked-text', 'late-secret']) expect(JSON.stringify(observation)).not.toContain(secret)
  expect(observation.controls[0].sensitive).toBe(true)
  adapter.site.screenshotMasks.pop()
})

it('detects a registered same-origin login path and does not expose the login page', async () => {
  adapter.site.loginPaths.push('/login')
  await page.goto(fixture.origin + '/login')
  expect(adapter.login).toBe(true)
  expect(await act({ action: 'observe' })).toBeUndefined()
  adapter.site.loginPaths.pop()
})

it('rejects spent quick login references, replaced buttons, new masks and reloads at the same URL', async () => {
  const signal = new AbortController().signal
  adapter.site.loginPaths.push('/login')
  adapter.site.screenshotMasks.push('.private')
  const ref = async () => (await adapter.inspectLoginPage()).actions[0].ref
  const stale = async id => {
    await expect(adapter.clickLoginAction(id, signal)).rejects.toThrow('stale-handoff')
    expect(page.url()).toBe(fixture.origin + '/login')
  }
  try {
    await act({ action: 'open' })
    await page.goto(fixture.origin + '/login')
    const button = page.locator('button')
    const old = await ref(), current = await ref()
    expect(current).not.toBe(old)
    await stale(old)
    await button.evaluate(el => el.replaceWith(el.cloneNode(true)))
    await stale(current)
    const masked = await ref()
    await button.evaluate(el => el.classList.add('private'))
    await stale(masked)
    await button.evaluate(el => el.classList.remove('private'))
    const beforeReload = await ref()
    await page.reload()
    await stale(beforeReload)
  } finally {
    adapter.site.loginPaths.pop()
    adapter.site.screenshotMasks.pop()
  }
})

it('waits for an outstanding sign-in response beyond the initial handoff window without replaying the click', async () => {
  await adapter.initialize()
  const path = fixture.origin + '/confirm-login'
  const started = Promise.withResolvers(), reply = Promise.withResolvers()
  let requests = 0
  const route = async request => {
    requests++
    started.resolve()
    await reply.promise
    await request.fulfill({ status: 200, body: 'ok' })
  }
  await page.route(path, route)
  adapter.site.loginPaths.push('/login')
  const refresh = adapter.refreshLoginState.bind(adapter)
  const listeners = () => ['request', 'requestfinished', 'requestfailed'].map(name => page.listenerCount(name))
  const before = listeners()
  try {
    await page.goto(fixture.origin + '/login')
    await page.setContent(`<button onclick="fetch('/confirm-login').then(() => location.assign('/agents'))">快速登录</button>`)
    const handoff = await adapter.inspectLoginPage()
    // Advance only the deadline clock while a real fetch is pending. Release it after the first check.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.spyOn(adapter, 'refreshLoginState').mockImplementationOnce(async () => {
      await started.promise
      vi.setSystemTime(Date.now() + 4500)
      return refresh()
    }).mockImplementationOnce(async () => {
      const stillSigningIn = await refresh()
      reply.resolve()
      return stillSigningIn
    })
    const result = await adapter.clickLoginAction(handoff.actions[0].ref, new AbortController().signal)
    expect(result?.url).toBe(fixture.origin + '/agents')
    expect(requests).toBe(1)
    expect(listeners()).toEqual(before)
  } finally {
    vi.useRealTimers()
    vi.restoreAllMocks()
    reply.resolve()
    await page.unroute(path, route)
    adapter.site.loginPaths.pop()
  }
}, 10_000)

it('projects HTML and ARIA fields without turning placeholders or mode options into content', async () => {
  await page.setContent(`<main><h1>Project settings</h1><section><h2>Assistant settings</h2>
    <label for="prompt">Instructions</label><textarea id="prompt" placeholder="Write instructions here"></textarea>
    <label><input type="radio" name="mode" checked>Custom instructions</label>
    <label><input type="radio" name="mode">Use role</label>
    <span id="memory-name">Remember context</span><div role="switch" aria-labelledby="memory-name" aria-checked="true"></div>
    <div role="switch" aria-label="History" aria-checked="false"></div>
    <div role="checkbox" aria-label="Permissions" aria-checked="mixed"></div>
    <select aria-label="Default model"><option>Model A</option><option selected>Model B</option></select>
    <div role="combobox" aria-label="Backup model" aria-expanded="false">Model C</div>
    <div role="textbox" aria-label="Custom editor"></div>
    <div contenteditable="true" aria-label="Description" data-placeholder="Type here"></div>
    <input aria-label="Count" type="number" value="0">
    </section></main>`)
  const observed = await act({ action: 'observe' })
  const fields = observed.document.blocks.flatMap(block => block.kind === 'fields' ? block.fields : [])
  expect(fields.find(f => f.label === 'Instructions')).toMatchObject({ state: 'empty', value: '' })
  expect(fields.find(f => f.label === 'Custom instructions')).toMatchObject({ kind: 'choice', state: 'value', checked: 'on', value: '' })
  expect(fields.find(f => f.label === 'Use role')).toMatchObject({ checked: 'off' })
  expect(fields.find(f => f.label === 'Remember context')).toMatchObject({ checked: 'on' })
  expect(fields.find(f => f.label === 'History')).toMatchObject({ checked: 'off' })
  expect(fields.find(f => f.label === 'Permissions')).toMatchObject({ checked: 'mixed' })
  expect(fields.find(f => f.label === 'Default model').value).toBe('Model B')
  expect(fields.find(f => f.label === 'Backup model').value).toBe('Model C')
  expect(fields.find(f => f.label === 'Custom editor').state).toBe('unread')
  expect(fields.find(f => f.label === 'Description').state).toBe('empty')
  expect(fields.find(f => f.label === 'Count')).toMatchObject({ value: '0', state: 'value' })
  expect(JSON.stringify(observed.document)).not.toContain('Write instructions here')
  expect(observed.document.blocks.find(block => block.kind === 'fields').title).toBe('Assistant settings')
})

it('reads generic content without site query selectors and reports complex regions honestly', async () => {
  await page.setContent(`<main><h1>Operations</h1><section><h2>Overview</h2><p>Two items need review.</p>
    <dl><dt>Active</dt><dd>12</dd></dl>
    <table><caption>Requests</caption><thead><tr><th>Name</th><th>Status</th></tr></thead><tbody><tr><td>Alpha</td><td>Open</td></tr><tr><td>Beta</td><td>Closed</td></tr></tbody></table>
    <ul aria-label="Next steps"><li>Review Alpha</li><li>Archive Beta</li></ul>
    <details><summary>Advanced rules</summary><p>unread-content</p></details>
    <canvas aria-label="Traffic" width="500" height="160"></canvas>
    <iframe title="Embedded report" srcdoc="<p>frame-secret</p>"></iframe>
    <div class="monaco-editor" style="height:100px"><textarea aria-label="Rendered lines">partial-code</textarea></div>
    </section></main>`)
  const observed = await act({ action: 'observe' }), doc = observed.document
  expect(doc.blocks.find(block => block.kind === 'table')).toMatchObject({ title: 'Requests', columns: ['Name', 'Status'], rows: [['Alpha', 'Open'], ['Beta', 'Closed']] })
  expect(doc.blocks.find(block => block.kind === 'list')).toMatchObject({ items: ['Review Alpha', 'Archive Beta'] })
  expect(doc.blocks.some(block => block.kind === 'text' && block.text === 'Two items need review.')).toBe(true)
  expect(doc.gaps.map(gap => gap.kind)).toEqual(expect.arrayContaining(['collapsed', 'graphic', 'embedded', 'editor']))
  expect(JSON.stringify(doc)).not.toMatch(/unread-content|frame-secret|partial-code/)
  const generic = Site.parse({ name: 'Generic portal', url: fixture.origin, allowedOrigins: [fixture.origin] })
  expect(generic.selectors.search).toBe(':not(*)')
  expect(generic.execution).toEqual([])
})

it('keeps secrets, masks and hidden content out of every projection and reports unread custom pages', async () => {
  await page.setContent(`<main><h2>Account</h2><label for="s">API key</label><input id="s" value="secret-alpha">
    <div role="textbox" aria-label="Password">secret-beta</div><dl><dt>Access token</dt><dd>secret-gamma</dd></dl>
    <section aria-hidden="true"><label>Hidden<input value="secret-hidden"></label><p>hidden-copy</p></section>
    <div style="opacity:0"><p>invisible-copy</p></div><p>Public information</p></main>`)
  const observed = await act({ action: 'observe' })
  expect(JSON.stringify(observed)).not.toMatch(/secret-alpha|secret-beta|secret-gamma|secret-hidden|hidden-copy|invisible-copy/)
  expect(observed.document.blocks.flatMap(b => b.kind === 'fields' ? b.fields : []).filter(f => f.state === 'redacted')).toHaveLength(3)
  await page.setContent('<main><div>Unstructured widget</div><custom-widget></custom-widget></main>')
  await page.locator('custom-widget').evaluate(el => { el.attachShadow({ mode: 'open' }).innerHTML = '<p>Inside shadow</p>'; el.style.display = 'block'; el.style.height = '40px' })
  const fallback = (await act({ action: 'observe' })).document
  expect(fallback.blocks).toEqual([])
  expect(fallback.gaps.map(g => g.kind)).toEqual(expect.arrayContaining(['unstructured', 'embedded']))
})

it('bounds large structures and marks clipped tables instead of implying complete coverage', async () => {
  await page.setContent('<main><table aria-rowcount="300"><tr><th>Name</th></tr>' + Array.from({ length: 50 }, (_, i) => '<tr><td>record-' + i + '</td></tr>').join('') + '</table><textarea aria-label="Instructions">' + 'x'.repeat(10000) + '</textarea></main>')
  const doc = (await act({ action: 'observe' })).document
  expect(doc.blocks.find(b => b.kind === 'table').rows).toHaveLength(20)
  expect(doc.blocks.flatMap(b => b.kind === 'fields' ? b.fields : [])[0].value).toHaveLength(3000)
  expect(doc.truncated).toBe(true)
  expect(doc.gaps.some(g => g.kind === 'limit')).toBe(true)
})

it('opens a native disclosure directly and reads its resource and retrieval settings', async () => {
  await act({ action: 'open' })
  await page.setContent(`<main><details><summary>知识库（1）</summary><p>Fixture handbook</p>
    <label>检索数量<input type="number" value="5"></label></details></main>`)
  const before = await act({ action: 'observe' })
  expect(before.text).not.toContain('Fixture handbook')
  const toggle = before.controls.find(control => control.purpose === 'disclosure')
  expect(toggle).toMatchObject({ label: '知识库（1）', canClick: true })
  const after = await act({ action: 'click', observation_id: before.id, ref: toggle.ref })
  expect(after.text).toContain('Fixture handbook')
  expect(after.document.blocks.flatMap(block => block.fields ?? [])).toContainEqual(
    expect.objectContaining({ label: '检索数量', value: '5' }),
  )
  expect(adapter.approvals.review).toBeUndefined()
})

it('reviews custom clicks and edits with a frozen image, rejects changed parameters, and consumes approval once', async () => {
  const signal = new AbortController().signal
  await act({ action: 'open' })
  adapter.site.approvalPaths.push('/agents')
  try {
    await page.setContent(`<main><label>检索数量<input id="limit" type="number" value="5"></label>
      <label>API Key<input type="password" value="fixture-private"></label>
      <label>检索模式<select><option value="a">向量</option><option value="b">混合</option></select></label>
      <button type="button" aria-expanded="false" onclick="this.setAttribute('aria-expanded','true');document.querySelector('section').hidden=false">知识库（1）</button>
      <section hidden><p>Fixture handbook</p></section>
      <button onclick="window.saves=(window.saves||0)+1">保存</button></main>`)
    const request = async (action, label, text) => {
      const observation = await act({ action: 'observe' })
      const control = observation.controls.find(control => control.label === label)
      expect(control.approval).toContain(action)
      await act({ action, observation_id: observation.id, ref: control.ref, ...(text === undefined ? {} : { text }) })
      return adapter.approvals.review
    }
    let review = await request('click', '知识库（1）')
    expect(await page.getByText('Fixture handbook').isVisible()).toBe(false)
    expect(await adapter.approve(review.id, signal)).toMatchObject({ text: expect.stringContaining('Fixture handbook') })

    review = await request('fill', '检索数量', '8')
    expect(review).toMatchObject({ before: '5', after: '8', label: '检索数量' })
    expect(JSON.stringify(review)).not.toContain('fixture-private')
    expect(adapter.approvals.frame(review.id).subarray(0, 2).toString('hex')).toBe('ffd8')
    expect(() => adapter.approvals.frame('other')).toThrow('stale-approval')
    expect(await page.locator('#limit').inputValue()).toBe('5')
    await expect(act({ action: 'observe' })).rejects.toThrow('approval-pending')
    await adapter.approve(review.id, signal)
    expect(await page.locator('#limit').inputValue()).toBe('8')
    await expect(adapter.approve(review.id, signal)).rejects.toThrow('stale-approval')

    review = await request('select', '检索模式', 'b')
    expect(review).toMatchObject({ before: '向量', after: '混合' })
    await adapter.approve(review.id, signal)
    expect(await page.locator('select').inputValue()).toBe('b')

    review = await request('click', '保存')
    await page.locator('#limit').evaluate(el => { el.value = '9' })
    await expect(adapter.approve(review.id, signal)).rejects.toThrow('stale-approval')
    expect(await page.evaluate(() => window.saves ?? 0)).toBe(0)

    review = await request('click', '保存')
    await adapter.approvals.clear(review.id)
    await expect(adapter.approve(review.id, signal)).rejects.toThrow('stale-approval')
    expect(await page.evaluate(() => window.saves ?? 0)).toBe(0)

    review = await request('click', '保存')
    await page.getByRole('button', { name: '保存' }).evaluate(el => el.replaceWith(el.cloneNode(true)))
    await expect(adapter.approve(review.id, signal)).rejects.toThrow('stale-approval')
    expect(await page.evaluate(() => window.saves ?? 0)).toBe(0)

    review = await request('click', '保存')
    await adapter.approve(review.id, signal)
    expect(await page.evaluate(() => window.saves)).toBe(1)
    await expect(adapter.approve(review.id, signal)).rejects.toThrow('stale-approval')
  } finally { await adapter.approvals.clear(); adapter.site.approvalPaths.pop() }
}, 20_000)

it('pushes changing Chromium frames over one connection and rejects coordinates from an old viewport', async () => {
  await act({ action: 'open' })
  await page.setContent(`<main style="height:1800px"><div style="position:fixed;inset:0;pointer-events:none;animation:pulse 800ms infinite alternate"></div>
    <section id="scroll" style="margin:24px;width:320px;height:120px;overflow:auto"><div style="height:1200px">Scrollable content</div></section>
    <style>@keyframes pulse {to{background:#3080fb50}}</style></main>`)
  const server = createServer((_, response) => adapter.live.connect(response)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const abort = new AbortController()
  const frames = []
  let requests = 0
  server.on('request', () => { requests++ })
  const result = await fetch('http://127.0.0.1:' + server.address().port, { signal: abort.signal })
  expect(result.headers.get('content-type')).toBe('application/octet-stream')
  const stream = readLivePackets(result.body, packet => { if ('jpeg' in packet) frames.push(packet) })
  // Fetch rejects on intentional cancellation; attach early to avoid an unhandled rejection.
  void stream.catch(() => {})
  try {
    await expect.poll(() => frames.length, { timeout: 5000 }).toBeGreaterThanOrEqual(3)
    expect(frames[0]).toMatchObject({ epoch: adapter.live.epoch, width: 1280, height: 900 })
    expect(Array.from(frames[0].jpeg.slice(0, 2))).toEqual([255, 216])
    expect(Buffer.from(frames[0].jpeg).equals(Buffer.from(frames[2].jpeg))).toBe(false)
    const previous = adapter.live.epoch
    await adapter.resize(640, 560)
    await expect.poll(() => frames.find(frame => frame.epoch !== previous)?.width, { timeout: 5000 }).toBe(640)
    expect(frames.find(frame => frame.epoch !== previous).height).toBe(560)
    await expect(adapter.input({ kind: 'scroll', x: 100, y: 60, delta: 300 }, previous)).rejects.toThrow('stale-frame')
    await adapter.input({ kind: 'scroll', x: 100, y: 60, delta: 300 }, adapter.live.epoch)
    await expect.poll(() => page.locator('#scroll').evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    const resized = adapter.live.epoch
    await page.goto(fixture.origin + '/development')
    await expect.poll(() => frames.some(frame => frame.epoch > resized), { timeout: 5000 }).toBe(true)
    expect(requests).toBe(1)
  } finally {
    abort.abort(); await stream.catch(() => {})
    const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed
    await adapter.restoreViewport()
  }
}, 20_000)

it('uses neutral default read-only labels, honors site.readOnlyLabels, and keeps destructive labels blocked', async () => {
  expect(DEFAULT_READ_LABELS).toEqual(['Details', 'View', 'Search', 'Back', 'Overview', '查看详情', '详情', '返回', '搜索'])
  const genericContext = await browser.newContext({ serviceWorkers: 'block' })
  const genericPage = await genericContext.newPage()
  const genericSite = Site.parse({
    name: 'Generic Ops Portal',
    url: fixture.origin + '/agents',
    allowedOrigins: [fixture.origin],
    readOnlyLabels: ['Inspect Pipeline', 'Save'],
  })
  const genericAdapter = new AgentBrowser(
    { read: async () => {}, sessionState: () => ({ page: genericPage }), closePage: async () => genericPage.close() },
    'generic-labels',
    genericSite,
  )
  try {
    await genericAdapter.act({ action: 'open' }, new AbortController().signal)
    await genericPage.setContent(`<main>
      <button onclick="document.querySelector('#out').textContent='details-clicked'">Details</button>
      <button onclick="document.querySelector('#out').textContent='overview-clicked'">Overview</button>
      <button onclick="document.querySelector('#out').textContent='pipeline-clicked'">Inspect Pipeline</button>
      <button onclick="document.querySelector('#out').textContent='legacy-clicked'">去配置调试</button>
      <button onclick="document.querySelector('#out').textContent='save-clicked'">Save</button>
      <p id="out">initial</p>
    </main>`)
    let observed = await genericAdapter.act({ action: 'observe' }, new AbortController().signal)
    const find = label => observed.controls.find(control => control.label === label)
    expect(find('Details')).toMatchObject({ canClick: true, purpose: 'navigation' })
    expect(find('Overview')).toMatchObject({ canClick: true, purpose: 'navigation' })
    expect(find('Inspect Pipeline')).toMatchObject({ canClick: true, purpose: 'navigation' })
    // Hardcoded Chinese agent-market labels are NOT allowed unless explicitly configured.
    expect(find('去配置调试')).toMatchObject({ canClick: false, purpose: 'readonly' })
    // Destructive labels stay forbidden even if added to readOnlyLabels.
    expect(find('Save')).toMatchObject({ canClick: false, purpose: 'readonly' })
    await expect(genericAdapter.act({ action: 'click', observation_id: observed.id, ref: find('去配置调试').ref }, new AbortController().signal)).rejects.toThrow('read-only')
    await expect(genericAdapter.act({ action: 'click', observation_id: observed.id, ref: find('Save').ref }, new AbortController().signal)).rejects.toThrow('read-only')
    observed = await genericAdapter.act({ action: 'click', observation_id: observed.id, ref: find('Details').ref }, new AbortController().signal)
    expect(observed.text).toContain('details-clicked')
    observed = await genericAdapter.act({ action: 'click', observation_id: observed.id, ref: find('Inspect Pipeline').ref }, new AbortController().signal)
    expect(observed.text).toContain('pipeline-clicked')
  } finally {
    await genericAdapter.close()
    await genericContext.close()
  }
}, 20_000)

it('operates any arbitrary website in session mode without CSS selectors, auto-extracts tables/collections, gates writes with approval, and hands off password login', async () => {
  const signal = new AbortController().signal
  let deleted = 0
  let submittedTitle = ''
  const app = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    if (req.url?.startsWith('/detail')) {
      res.end(`<main><h1>Ticket #101 Detail</h1>
        <dl><dt>Status</dt><dd>Open</dd><dt>Owner</dt><dd>Alice</dd></dl>
        <label>Summary<input id="summary" type="text" value="Initial"></label>
        <button id="del" onclick="fetch('/api/delete',{method:'POST'});this.dataset.done='1'">Delete Ticket</button>
        <a href="/cards">View Cards</a>
      </main>`)
      return
    }
    if (req.url === '/api/delete') { deleted++; res.end('ok'); return }
    if (req.url?.startsWith('/cards')) {
      res.end(`<main><h1>Service Catalog</h1>
        <section id="grid">
          <article><h3>Payments Gateway</h3><span class="badge">Core</span><p>Handles card processing.</p><a href="/detail?id=1">Inspect</a></article>
          <article><h3>Notification Bus</h3><span class="badge">Infra</span><p>Delivers email and SMS alerts.</p><a href="/detail?id=2">Inspect</a></article>
          <article><h3>Ledger Service</h3><span class="badge">Finance</span><p>Reconciles daily settlement.</p><a href="/detail?id=3">Inspect</a></article>
        </section></main>`)
      return
    }
    if (req.url?.startsWith('/signin-modal')) {
      res.end(`<main><h1>Sign in required</h1><form><label>Password<input id="pw" type="password"></label><button type="button" id="login-ok" onclick="document.querySelector('#pw').hidden=true;document.querySelector('h1').textContent='Signed in'">Sign in</button></form></main>`)
      return
    }
    res.end(`<main>
      <h1>Arbitrary Issue Tracker</h1>
      <input type="search" placeholder="Search issues" onkeydown="if(event.key==='Enter'){document.querySelector('#q').textContent=this.value}">
      <span id="q"></span>
      <div role="tablist"><button role="tab" onclick="document.querySelector('#tab-state').textContent='closed-tab'">Closed</button></div>
      <span id="tab-state">open-tab</span>
      <table>
        <thead><tr><th>Title</th><th>Status</th><th>Owner</th></tr></thead>
        <tbody>
          <tr><td><a href="/detail?id=101">Payment callback timeout</a></td><td>Open</td><td>Alice</td></tr>
          <tr><td><a href="/detail?id=102">Refund CSV export</a></td><td>Review</td><td>Bob</td></tr>
        </tbody>
      </table>
      <button onclick="document.querySelector('#mut').textContent='published'">Publish All</button>
      <span id="mut">clean</span>
    </main>`)
  }).listen(0, '127.0.0.1')
  await once(app, 'listening')
  const appOrigin = `http://127.0.0.1:${app.address().port}`
  const { createSessionSite } = await import('../src/site.ts')
  const sessionSite = createSessionSite(appOrigin + '/issues?filter=open')
  const sessionCtx = await browser.newContext({ serviceWorkers: 'block' })
  const sessionPage = await sessionCtx.newPage()
  const sessionAdapter = new AgentBrowser(
    { read: async () => {}, sessionState: () => ({ page: sessionPage }), closePage: async () => sessionPage.close() },
    'session-universal',
    sessionSite.site,
    undefined,
    { sessionMode: true, entryUrl: sessionSite.entryUrl },
  )
  try {
    // 1. Open arbitrary URL with query string and auto-extract table records without CSS selectors.
    let observed = await sessionAdapter.act({ action: 'open', url: appOrigin + '/issues?filter=open' }, signal)
    expect(observed.url).toBe(appOrigin + '/issues?filter=open')
    expect(observed.recordSource).toBe('table')
    expect(observed.columns).toEqual(['Title', 'Status', 'Owner'])
    expect(observed.records).toHaveLength(2)
    expect(observed.records[0]).toMatchObject({
      name: 'Payment callback timeout',
      type: 'Open',
      meta: { Title: 'Payment callback timeout', Status: 'Open', Owner: 'Alice' },
    })
    expect(observed.records[0].actions[0].label).toBe('Payment callback timeout')

    // 2. Universal search input works without selectors.search.
    const search = observed.controls.find(c => c.purpose === 'search')
    expect(search).toMatchObject({ canFill: true })
    observed = await sessionAdapter.act({ action: 'fill', observation_id: observed.id, ref: search.ref, text: 'timeout' }, signal)
    observed = await sessionAdapter.act({ action: 'press', observation_id: observed.id, ref: observed.controls.find(c => c.purpose === 'search').ref }, signal)
    expect(observed.text).toContain('timeout')

    // 3. Safe [role=tab] clicks directly without readOnlyLabels.
    const tab = observed.controls.find(c => c.label === 'Closed')
    expect(tab).toMatchObject({ canClick: true, purpose: 'navigation' })
    observed = await sessionAdapter.act({ action: 'click', observation_id: observed.id, ref: tab.ref }, signal)
    expect(observed.text).toContain('closed-tab')

    // 4. Destructive button NEVER auto-clicks; enters approval review instead.
    const publish = observed.controls.find(c => c.label === 'Publish All')
    expect(publish).toMatchObject({ canClick: false, approval: ['click'] })
    await sessionAdapter.act({ action: 'click', observation_id: observed.id, ref: publish.ref }, signal)
    expect(sessionAdapter.approvals.review).toMatchObject({ action: 'click', label: 'Publish All' })
    expect(await sessionPage.locator('#mut').innerText()).toBe('clean')
    await sessionAdapter.approvals.clear()

    // 5. Same-origin safe hyperlink navigates into detail page; editing input & Delete button require approval.
    observed = await sessionAdapter.act({ action: 'observe' }, signal)
    const link = observed.records[0].actions[0]
    observed = await sessionAdapter.act({ action: 'click', observation_id: observed.id, ref: link.ref }, signal)
    expect(new URL(observed.url).pathname).toBe('/detail')
    const summaryInput = observed.controls.find(c => c.label === 'Summary')
    expect(summaryInput.approval).toContain('fill')
    await sessionAdapter.act({ action: 'fill', observation_id: observed.id, ref: summaryInput.ref, text: 'Updated summary' }, signal)
    expect(sessionAdapter.approvals.review).toMatchObject({ action: 'fill', before: 'Initial', after: 'Updated summary' })
    observed = await sessionAdapter.approve(sessionAdapter.approvals.review.id, signal)
    submittedTitle = await sessionPage.locator('#summary').inputValue()
    expect(submittedTitle).toBe('Updated summary')

    const del = observed.controls.find(c => c.label === 'Delete Ticket')
    expect(del).toMatchObject({ canClick: false, approval: ['click'] })
    await sessionAdapter.act({ action: 'click', observation_id: observed.id, ref: del.ref }, signal)
    expect(deleted).toBe(0)
    await sessionAdapter.approve(sessionAdapter.approvals.review.id, signal)
    expect(deleted).toBe(1)

    // 6. Auto-extract repeating card collection without selectors.card.
    observed = await sessionAdapter.act({ action: 'open', url: appOrigin + '/cards' }, signal)
    expect(observed.recordSource).toBe('collection')
    expect(observed.records).toHaveLength(3)
    expect(observed.records.map(r => r.name)).toEqual(['Payments Gateway', 'Notification Bus', 'Ledger Service'])

    // 7. Visible password input triggers automatic human login handoff without exposing page text.
    const loginResult = await sessionAdapter.act({ action: 'open', url: appOrigin + '/signin-modal' }, signal)
    expect(loginResult).toBeUndefined()
    expect(sessionAdapter.login).toBe(true)
    await sessionPage.locator('#login-ok').click()
    expect(await sessionAdapter.refreshLoginState()).toBe(false)
    observed = await sessionAdapter.act({ action: 'observe' }, signal)
    expect(observed.text).toContain('Signed in')
  } finally {
    await sessionAdapter.close()
    await sessionCtx.close()
    const closed = once(app, 'close'); app.close(); app.closeAllConnections(); await closed
  }
}, 25_000)

it('executes non-destructive direct UI clicks and modal close icons smoothly while keeping high-risk approval and quick-login handoff', async () => {
  let quickLoggedIn = false
  let nonRiskClicks = 0
  let highRiskClicks = 0
  let modalClosed = false
  const app = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    if (path === '/login') {
      res.end(`<main><h1>OA 登录</h1><p>检测到已登录账号</p><button id="quick" type="button" onclick="location.href='/console'">快速登录</button><a href="/privacy">隐私协议</a></main>`)
      return
    }
    if (path === '/console') {
      quickLoggedIn = true
      res.end(`<main>
        <h1>研发控制台</h1>
        <div class="bk-dialog" id="dlg"><i class="bk-dialog-close" style="display:inline-block;width:16px;height:16px" onclick="document.getElementById('dlg').hidden=true;document.getElementById('dlg-state').textContent='closed'"></i><p>Changelog v4.2</p></div>
        <p id="dlg-state">open</p>
        <button id="create" type="button" onclick="document.getElementById('status').textContent='created'">新建流水线</button>
        <button id="nuke" type="button" onclick="document.getElementById('status').textContent='deleted'">删除项目</button>
        <p id="status">idle</p>
      </main>`)
      return
    }
    res.end('ok')
  })
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve))
  const appOrigin = 'http://127.0.0.1:' + app.address().port
  const managed = createSessionSite(appOrigin + '/console')
  const sessionCtx = await browser.newContext()
  const sessionPage = await sessionCtx.newPage()
  const sessionAdapter = new AgentBrowser(
    { read: async () => {}, sessionState: () => ({ page: sessionPage }), closePage: async () => sessionPage.close() },
    'direct-ui-session',
    managed.site,
    undefined,
    { sessionMode: true, entryUrl: appOrigin + '/login' },
  )
  const signal = new AbortController().signal
  try {
    // 1. Login page with "快速登录" exposes owner-only quick-login action (excluding footer privacy links) and completes sign-in in one click.
    const openedLogin = await sessionAdapter.act({ action: 'open', url: appOrigin + '/login' }, signal)
    expect(openedLogin).toBeUndefined()
    expect(sessionAdapter.login).toBe(true)
    const handoff = await sessionAdapter.inspectLoginPage()
    expect(handoff).toMatchObject({ hasPassword: false, title: '', actions: [{ ref: expect.stringMatching(/^[\w-]{22}$/), label: '快速登录', primary: true }] })

    // A late-loading sibling must not invalidate the original button or receive the click.
    await sessionPage.locator('#quick').evaluate(button => {
      const other = document.createElement('button')
      other.textContent = '切换账号'
      button.before(other)
    })
    let observed = await sessionAdapter.clickLoginAction(handoff.actions[0].ref, signal)
    expect(quickLoggedIn).toBe(true)
    expect(sessionAdapter.login).toBe(false)
    expect(observed?.title || observed?.text).toContain('研发控制台')

    // 2. Framework dialog close icon (i.bk-dialog-close) is observed and safely dismissed without approval.
    const closeCtrl = observed.controls.find(c => c.label === '关闭弹窗')
    expect(closeCtrl).toMatchObject({ canClick: true, purpose: 'navigation' })
    observed = await sessionAdapter.act({ action: 'click', observation_id: observed.id, ref: closeCtrl.ref }, signal)
    modalClosed = (await sessionPage.locator('#dlg-state').innerText()) === 'closed'
    expect(modalClosed).toBe(true)

    // 3. Normal non-read-only button ("新建流水线"): Agent act() still requires approval, but user actDirect() clicks immediately!
    const createCtrl = observed.controls.find(c => c.label === '新建流水线')
    expect(createCtrl).toMatchObject({ canClick: false, approval: ['click'] })
    await sessionAdapter.act({ action: 'click', observation_id: observed.id, ref: createCtrl.ref }, signal)
    expect(sessionAdapter.approvals.review).toMatchObject({ action: 'click', label: '新建流水线' })
    await sessionAdapter.approvals.clear()

    observed = await sessionAdapter.act({ action: 'observe' }, signal)
    const createCtrl2 = observed.controls.find(c => c.label === '新建流水线')
    observed = await sessionAdapter.actDirect({ action: 'click', observation_id: observed.id, ref: createCtrl2.ref }, signal)
    expect(sessionAdapter.approvals.review).toBeUndefined()
    nonRiskClicks = (await sessionPage.locator('#status').innerText()) === 'created' ? 1 : 0
    expect(nonRiskClicks).toBe(1)

    // 4. High-risk destructive button ("删除项目") STILL routes through visual screenshot approval even on actDirect()!
    const deleteCtrl = observed.controls.find(c => c.label === '删除项目')
    await sessionAdapter.actDirect({ action: 'click', observation_id: observed.id, ref: deleteCtrl.ref }, signal)
    expect(sessionAdapter.approvals.review).toMatchObject({ action: 'click', label: '删除项目' })
    highRiskClicks = (await sessionPage.locator('#status').innerText()) === 'deleted' ? 1 : 0
    expect(highRiskClicks).toBe(0)
    await sessionAdapter.approvals.clear()
  } finally {
    await sessionAdapter.close()
    await sessionCtx.close()
    const closed = once(app, 'close'); app.close(); app.closeAllConnections(); await closed
  }
}, 25_000)

it('reads and operates same-origin micro-frontend iframes and open shadow roots in session mode while isolating cross-origin embeds', async () => {
  const app = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    if (path === '/iframe-shell') {
      res.end(`<main><iframe src="/pipeline-inner" style="width:800px;height:400px;border:0"></iframe></main>`)
      return
    }
    if (path === '/pipeline-inner') {
      res.end(`<main>
        <h1>全部流水线</h1>
        <table>
          <thead><tr><th>流水线名称</th><th>状态</th></tr></thead>
          <tbody>
            <tr><td>dsh-plugins-ci</td><td>成功</td></tr>
            <tr><td>live-web-release</td><td>运行中</td></tr>
          </tbody>
        </table>
        <button id="run-btn" type="button" onclick="document.getElementById('run-state').textContent='triggered'">触发构建</button>
        <p id="run-state">idle</p>
      </main>`)
      return
    }
    if (path === '/shadow-shell') {
      res.end(`<main><wujie-app id="subapp" style="display:block;width:720px;height:380px"></wujie-app>
        <script>
          const root = document.getElementById('subapp').attachShadow({ mode: 'open' });
          root.innerHTML = '<div><h2>Shadow Pipelines</h2><table><thead><tr><th>Name</th><th>Status</th></tr></thead><tbody><tr><td>alpha-job</td><td>OK</td></tr><tr><td>beta-job</td><td>Pending</td></tr></tbody></table><button id="shadow-btn" type="button">刷新列表</button><span id="shadow-out">ready</span></div>';
          root.getElementById('shadow-btn').addEventListener('click', () => { root.getElementById('shadow-out').textContent = 'refreshed'; });
        </script></main>`)
      return
    }
    res.end('ok')
  })
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve))
  const appOrigin = 'http://127.0.0.1:' + app.address().port
  const managed = createSessionSite(appOrigin + '/iframe-shell')
  const sessionCtx = await browser.newContext()
  const sessionPage = await sessionCtx.newPage()
  const sessionAdapter = new AgentBrowser(
    { read: async () => {}, sessionState: () => ({ page: sessionPage }), closePage: async () => sessionPage.close() },
    'microfrontend-session',
    managed.site,
    undefined,
    { sessionMode: true, entryUrl: appOrigin + '/iframe-shell' },
  )
  const signal = new AbortController().signal
  try {
    // 1. Same-origin visible iframe table and button are extracted and directly operable.
    let observed = await sessionAdapter.act({ action: 'open', url: appOrigin + '/iframe-shell' }, signal)
    expect(observed.recordSource).toBe('table')
    expect(observed.records.map(r => r.name)).toEqual(['dsh-plugins-ci', 'live-web-release'])
    expect(observed.document.gaps.some(g => g.kind === 'embedded')).toBe(false)
    const runCtrl = observed.controls.find(c => c.label === '触发构建')
    expect(runCtrl).toBeDefined()
    observed = await sessionAdapter.actDirect({ action: 'click', observation_id: observed.id, ref: runCtrl.ref }, signal)
    expect(observed.text).toContain('triggered')

    // 2. Large open micro-frontend shadowRoot (e.g. wujie-app) is extracted and directly operable via shadow-piercing selector.
    observed = await sessionAdapter.act({ action: 'open', url: appOrigin + '/shadow-shell' }, signal)
    expect(observed.recordSource).toBe('table')
    expect(observed.records.map(r => r.name)).toEqual(['alpha-job', 'beta-job'])
    const shadowBtn = observed.controls.find(c => c.label === '刷新列表')
    expect(shadowBtn).toBeDefined()
    observed = await sessionAdapter.actDirect({ action: 'click', observation_id: observed.id, ref: shadowBtn.ref }, signal)
    expect(observed.text).toContain('refreshed')
  } finally {
    await sessionAdapter.close()
    await sessionCtx.close()
    const closed = once(app, 'close'); app.close(); app.closeAllConnections(); await closed
  }
}, 25_000)

it('merges split-header and fixed-column enterprise tables into one clean table with real headers and omits language switches from login handoff', async () => {
  const app = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    if (path === '/login') {
      res.end(`<main><button type="button">快速登录</button><button type="button">简体中文</button></main>`)
      return
    }
    res.end(`<main>
      <style>.is-hidden .cell{visibility:hidden}</style>
      <div class="bk-table">
        <div class="bk-table-header-wrapper">
          <table><thead><tr><th class="is-hidden"><div class="cell"></div></th><th class="is-hidden"><div class="cell"></div></th><th><div class="cell">状态</div></th><th><div class="cell">创建人</div></th></tr></thead></table>
        </div>
        <div class="bk-table-body-wrapper">
          <table><tbody>
            <tr><td class="is-hidden"><div class="cell"></div></td><td class="is-hidden"><div class="cell">Build Pipeline A</div></td><td><div class="cell">成功</div></td><td><div class="cell">alice</div></td></tr>
            <tr><td class="is-hidden"><div class="cell"></div></td><td class="is-hidden"><div class="cell">Deploy Pipeline B</div></td><td><div class="cell">运行中</div></td><td><div class="cell">bob</div></td></tr>
          </tbody></table>
        </div>
        <div class="bk-table-fixed">
          <div class="bk-table-fixed-header-wrapper">
            <table><thead><tr><th><div class="cell"></div></th><th><div class="cell">流水线名称</div></th><th class="is-hidden"><div class="cell"></div></th><th class="is-hidden"><div class="cell"></div></th></tr></thead></table>
          </div>
          <div class="bk-table-fixed-body-wrapper">
            <table><tbody>
              <tr><td><div class="cell"></div></td><td><div class="cell">Build Pipeline A</div></td><td class="is-hidden"><div class="cell"></div></td><td class="is-hidden"><div class="cell"></div></td></tr>
              <tr><td><div class="cell"></div></td><td><div class="cell">Deploy Pipeline B</div></td><td class="is-hidden"><div class="cell"></div></td><td class="is-hidden"><div class="cell"></div></td></tr>
            </tbody></table>
          </div>
        </div>
      </div>
    </main>`)
  })
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve))
  const appOrigin = 'http://127.0.0.1:' + app.address().port
  const managed = createSessionSite(appOrigin + '/list')
  const sessionCtx = await browser.newContext()
  const sessionPage = await sessionCtx.newPage()
  const sessionAdapter = new AgentBrowser(
    { read: async () => {}, sessionState: () => ({ page: sessionPage }), closePage: async () => sessionPage.close() },
    'split-table-session', managed.site, undefined, { sessionMode: true, entryUrl: appOrigin + '/list' },
  )
  const signal = new AbortController().signal
  try {
    await sessionAdapter.act({ action: 'open', url: appOrigin + '/login' }, signal)
    const handoff = await sessionAdapter.inspectLoginPage()
    expect(handoff?.actions.map(a => a.label)).toEqual(['快速登录'])

    const observed = await sessionAdapter.act({ action: 'open', url: appOrigin + '/list' }, signal)
    expect(observed.recordSource).toBe('table')
    expect(observed.columns).toEqual(['流水线名称', '状态', '创建人'])
    expect(observed.records.map(r => r.name)).toEqual(['Build Pipeline A', 'Deploy Pipeline B'])
    const tableBlocks = observed.document.blocks.filter(b => b.kind === 'table')
    expect(tableBlocks).toHaveLength(1)
    expect(tableBlocks[0].columns).toEqual(['流水线名称', '状态', '创建人'])
  } finally {
    await sessionAdapter.close()
    await sessionCtx.close()
    const closed = once(app, 'close'); app.close(); app.closeAllConnections(); await closed
  }
}, 20_000)

it('supports hash-route SPAs, compact textarea search bars, pointer launcher tiles, and client-side JS login redirects', async () => {
  const app = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    if (path === '/js-redirect') {
      res.end(`<main><p>Redirecting...</p><script>setTimeout(() => { location.href = '/login'; }, 80)</script></main>`)
      return
    }
    if (path === '/login') {
      res.end(`<main><h1>Sign In</h1><button type="button" onclick="location.href='/spa?biz=1#/home'">快速登录</button></main>`)
      return
    }
    res.end(`<main>
      <header><a href="#/home">首页</a><a href="#/events">告警事件</a></header>
      <div class="search-input-box"><textarea placeholder="搜索 IP、告警ID、策略名" rows="1"></textarea></div>
      <div class="launcher">
        <li class="appbtn" style="cursor:pointer" onclick="document.getElementById('out').textContent='opened-app-1'"><span>监控中心</span></li>
        <li class="appbtn" style="cursor:pointer"><span>日志检索</span></li>
        <li class="appbtn" style="cursor:pointer"><span>配置平台</span></li>
      </div>
      <p id="out">home</p>
      <script>window.addEventListener('hashchange', () => { document.getElementById('out').textContent = 'route:' + location.hash; });</script>
    </main>`)
  })
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve))
  const appOrigin = 'http://127.0.0.1:' + app.address().port
  const managed = createSessionSite(appOrigin + '/spa?biz=1#/home')
  expect(managed.entryUrl).toBe(appOrigin + '/spa?biz=1#/home')
  const sessionCtx = await browser.newContext()
  const sessionPage = await sessionCtx.newPage()
  const sessionAdapter = new AgentBrowser(
    { read: async () => {}, sessionState: () => ({ page: sessionPage }), closePage: async () => sessionPage.close() },
    'spa-hash-session', managed.site, undefined, { sessionMode: true, entryUrl: managed.entryUrl },
  )
  const signal = new AbortController().signal
  try {
    // 1. Client-side JS redirect to /login is caught cleanly as login handoff (no leaked text).
    const redirected = await sessionAdapter.act({ action: 'open', url: appOrigin + '/js-redirect' }, signal)
    expect(redirected).toBeUndefined()
    expect(sessionAdapter.login).toBe(true)

    // 2. Hash-route SPA loads directly, recognizes compact textarea search, hash nav links, and pointer tiles.
    let observed = await sessionAdapter.clickLoginAction((await sessionAdapter.inspectLoginPage()).actions[0].ref, signal)
    expect(observed.recordSource).toBe('collection')
    expect(observed.records.map(r => r.name)).toEqual(['监控中心', '日志检索', '配置平台'])
    const searchCtrl = observed.controls.find(c => c.purpose === 'search')
    expect(searchCtrl).toMatchObject({ canFill: true, label: '搜索 IP、告警ID、策略名' })
    const hashLink = observed.controls.find(c => c.label === '告警事件')
    expect(hashLink).toMatchObject({ canClick: true, purpose: 'navigation' })
    observed = await sessionAdapter.act({ action: 'click', observation_id: observed.id, ref: hashLink.ref }, signal)
    expect(observed.text).toContain('route:#/events')
  } finally {
    await sessionAdapter.close()
    await sessionCtx.close()
    const closed = once(app, 'close'); app.close(); app.closeAllConnections(); await closed
  }
}, 20_000)

it('refuses same-label clicks after reorder, virtual row reuse and node replacement, including owner actions', async () => {
  await act({ action: 'open' })
  const markup = '<main><table><tr><th>工单号</th><th>操作</th></tr><tbody>' +
    ['A', 'B'].map(id => '<tr data-row-key="' + id + '"><td>' + id + '</td><td><button onclick="document.title=this.closest(\'tr\').dataset.rowKey">查看详情</button></td></tr>').join('') + '</tbody></table></main>'
  for (const change of ['reorder', 'recycle', 'replace']) {
    await page.setContent(markup)
    const current = await act({ action: 'observe' })
    const target = current.controls.find(c => c.label === '查看详情')
    expect(target).toBeDefined()
    expect(target).not.toHaveProperty('identity')
    await page.evaluate(mode => {
      const body = document.querySelector('tbody:last-child'), first = body.firstElementChild
      if (mode === 'reorder') body.prepend(body.lastElementChild)
      if (mode === 'recycle') first.dataset.rowKey = 'C'
      if (mode === 'replace') first.replaceWith(first.cloneNode(true))
    }, change)
    const request = { action: 'click', ref: target.ref, observation_id: current.id }
    await expect(adapter.actDirect(request, new AbortController().signal)).rejects.toThrow('page-changed-observe-again')
    await expect(act(request)).rejects.toThrow('page-changed-observe-again')
    expect(await page.title()).toBe('')
  }
}, 15_000)

it('distinguishes mounted, declared and unknown row counts and stops at the per-page limit', async () => {
  const tab = await context.newPage()
  const reader = new AgentBrowser(
    { read: async () => {}, sessionState: () => ({ page: tab }), closePage: async () => tab.close() },
    'coverage', Site.parse({ name: 'Coverage', url: fixture.origin + '/agents', allowedOrigins: [fixture.origin] }),
  )
  try {
    await reader.act({ action: 'open' }, new AbortController().signal)
    await tab.setContent('<main><table aria-rowcount="301"><thead><tr><th>Name</th><th>Status</th></tr></thead><tbody>' +
      Array.from({ length: 201 }, (_, i) => '<tr><td>Issue ' + i + '</td><td>Open</td></tr>').join('') +
      '</tbody></table></main>')
    let current = await reader.observe()
    for (const count of [50, 100, 150, 200]) {
      if (count > 50) current = await reader.refreshIfChanged(current.id, 'more')
      expect(current.records).toHaveLength(count)
      expect(current.coverage).toEqual({ available: 300, partial: true, more: count < 200 })
    }
    expect(await reader.refreshIfChanged(current.id, 'more')).toBeUndefined()
    await tab.locator('tbody').evaluate(body => { body.innerHTML = '' })
    await tab.locator('table').evaluate(table => { table.setAttribute('aria-rowcount', '-1') })
    current = await reader.refreshIfChanged(current.id)
    expect(current.recordsState).toBe('unavailable')
    expect(current.coverage).toMatchObject({ partial: true, unknownTotal: true, more: false })
    await tab.locator('table').evaluate(table => {
      table.removeAttribute('aria-rowcount')
      table.setAttribute('aria-busy', 'true')
    })
    current = await reader.refreshIfChanged(current.id)
    expect(current.recordsState).toBe('loading')
    await tab.locator('table').evaluate(table => table.removeAttribute('aria-busy'))
    current = await reader.refreshIfChanged(current.id)
    expect(current).toMatchObject({ recordsState: 'empty', records: [], coverage: { available: 0, partial: false } })
  } finally { await reader.close() }
}, 15_000)
