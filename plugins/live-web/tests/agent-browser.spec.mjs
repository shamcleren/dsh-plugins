import { createServer } from 'node:http'
import { once } from 'node:events'
import { readLivePackets } from '../src/client/live-stream.ts'
import { chromium } from 'playwright'
import { beforeAll, afterAll, expect, it } from 'vitest'
import { AgentBrowser, DEFAULT_READ_LABELS } from '../src/agent-browser.ts'
import { Site } from '../src/site.ts'
import { startFixture } from '../scripts/fixture.mjs'

let browser, context, page, fixture, adapter
beforeAll(async () => {
  fixture = await startFixture()
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) })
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
