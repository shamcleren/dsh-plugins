import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { createSessionRequestPolicy, createSessionSite } from '../src/site.ts'
import { aggregateChartData, buildPresentationSnapshot, buildRecordTableModel, resolveMetric, resolvePresentationView, sanitizeOpenGenuiSpec, sanitizeSessionAction } from '../src/presentation.ts'

const sampleObservation = {
  id: randomUUID(),
  url: 'https://issues.example.test/list?state=open',
  title: 'Issues',
  text: 'Issues list',
  capturedAt: '2026-12-19T12:00:00.000Z',
  truncated: false,
  recordsState: 'ready',
  recordSource: 'table',
  columns: ['Title', 'Status', 'Priority', 'Owner'],
  controls: [
    { ref: 'e1', label: 'Next', role: 'link', value: '', canFill: false, canClick: true, sensitive: false, purpose: 'navigation' },
    { ref: 'e2', label: 'Close Issue', role: 'button', value: '', canFill: false, canClick: false, sensitive: false, purpose: 'readonly', approval: ['click'] },
    { ref: 'e3', label: '[hidden field]', role: 'input', value: '[hidden]', canFill: false, canClick: false, sensitive: true, purpose: 'readonly' },
  ],
  records: [
    { id: 'r0', name: 'Payment timeout', type: 'Bug', version: 'P1', description: 'Callback retries', tags: ['Pay', 'Urgent'], actions: [], meta: { Title: 'Payment timeout', Status: 'Bug', Priority: 'P1', Owner: 'Alice' } },
    { id: 'r1', name: 'Refund export', type: 'Feature', version: 'P2', description: 'CSV export', tags: ['Order'], actions: [], meta: { Title: 'Refund export', Status: 'Feature', Priority: 'P2', Owner: 'Bob' } },
    { id: 'r2', name: 'Coupon price bug', type: 'Bug', version: 'P1', description: 'Mobile discount', tags: ['Pay'], actions: [], meta: { Title: 'Coupon price bug', Status: 'Bug', Priority: 'P1', Owner: 'Alice' } },
  ],
  document: {
    blocks: [
      {
        kind: 'fields',
        title: 'Filter',
        fields: [
          { label: 'Workspace', kind: 'text', state: 'value', value: 'Core Payments' },
          { label: 'Token', kind: 'text', state: 'redacted', value: '' },
          { label: 'Auto-refresh', kind: 'toggle', state: 'value', value: '', checked: 'on' },
        ],
      },
      {
        kind: 'table',
        title: 'Regional Latency',
        columns: ['Region', 'P95 (ms)'],
        rows: [['ap-east', '1,240'], ['us-west', '420']],
      },
    ],
    gaps: [{ kind: 'graphic', label: 'Trend chart' }],
    truncated: false,
  },
}

it('creates validated session sites for any HTTPS URL and rejects unsafe targets', () => {
  const session = createSessionSite('https://github.com/org/repo/issues?q=is%3Aopen#top')
  expect(session.source).toBe('session')
  expect(session.site.url).toBe('https://github.com/org/repo/issues')
  expect(session.entryUrl).toBe('https://github.com/org/repo/issues?q=is%3Aopen')
  expect(session.site.allowedOrigins).toEqual(['https://github.com'])

  const local = createSessionSite('http://127.0.0.1:4321/app?tab=1')
  expect(local.entryUrl).toBe('http://127.0.0.1:4321/app?tab=1')

  for (const unsafe of [
    'http://remote.example.test/app',
    'https://user:secret@example.test/app',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://169.254.169.254/latest/meta-data/',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://100.100.100.200/latest/meta-data/',
  ]) {
    expect(() => createSessionSite(unsafe)).toThrow()
  }
})

it('enforces session request policy with HTTPS CDN allowance, HTTP upgrade, and metadata blocking', () => {
  const policy = createSessionRequestPolicy({ allowedOrigins: ['https://app.example.test'], blockedHosts: ['evil.example.test'] })
  expect(policy.permitsDocument('https://app.example.test/issues')).toBe(true)
  expect(policy.permitsSubresource('https://cdn.example.net/bundle.js')).toBe(true)
  expect(policy.upgrade('http://sso.example.test/login?next=%2F')).toBe('https://sso.example.test/login?next=%2F')
  expect(policy.permitsDocument('https://evil.example.test/a')).toBe(false)
  expect(policy.permitsSubresource('https://sub.evil.example.test/a.js')).toBe(false)
  expect(policy.permitsDocument('https://169.254.169.254/latest')).toBe(false)
  expect(policy.permitsSubresource('http://insecure.example.net/a.js')).toBe(false)
  expect(policy.permitsDocument('https://user:pass@app.example.test/')).toBe(false)
})

it('computes strict data-bound metrics, chart aggregations, and strips fabricated control refs', () => {
  const snapshot = buildPresentationSnapshot({
    id: randomUUID(),
    sessionId: 's1',
    generation: randomUUID(),
    siteName: 'issues.example.test',
    siteSource: 'session',
    view: resolvePresentationView('auto', sampleObservation),
    observation: sampleObservation,
    listing: sampleObservation,
    blueprint: {
      summary: 'Active issues overview',
      sections: [
        { kind: 'stats', items: [{ label: 'Total', bind: { kind: 'records_count' } }] },
        { kind: 'actions', title: 'Actions', refs: ['e1', 'e2', 'e3', 'fabricated-ref'] },
      ],
    },
  })

  expect(snapshot.view).toBe('dashboard')
  // Sensitive control e3 and fabricated ref must be excluded from snapshot controls and blueprint actions.
  expect(snapshot.controls.map(c => c.ref)).toEqual(['e1', 'e2'])
  expect(snapshot.blueprint?.sections[1]).toEqual({ kind: 'actions', title: 'Actions', refs: ['e1', 'e2'] })

  expect(resolveMetric(snapshot, { kind: 'records_count' })).toBe('3')
  expect(resolveMetric(snapshot, { kind: 'records_where', field: 'type', equals: 'bug' })).toBe('2')
  expect(resolveMetric(snapshot, { kind: 'records_where', field: 'meta', key: 'Owner', equals: 'Alice' })).toBe('2')
  expect(resolveMetric(snapshot, { kind: 'records_unique', field: 'meta', key: 'Owner' })).toBe('2')
  expect(resolveMetric(snapshot, { kind: 'doc_fields_count' })).toBe('3')
  expect(resolveMetric(snapshot, { kind: 'doc_field_value', label: 'Workspace' })).toBe('Core Payments')
  expect(resolveMetric(snapshot, { kind: 'doc_field_value', label: 'Token' })).toBe('••••')
  expect(resolveMetric(snapshot, { kind: 'doc_field_value', label: 'Auto-refresh' })).toBe('on')
  expect(resolveMetric(snapshot, { kind: 'doc_table_rows', tableIndex: 0 })).toBe('2')
  expect(resolveMetric(snapshot, { kind: 'controls_count', purpose: 'approval' })).toBe('1')

  expect(aggregateChartData(snapshot, { source: 'records', groupBy: 'type' })).toEqual([
    { label: 'Bug', value: 2 },
    { label: 'Feature', value: 1 },
  ])
  expect(aggregateChartData(snapshot, { source: 'records', groupBy: 'meta', metaKey: 'Owner' })).toEqual([
    { label: 'Alice', value: 2 },
    { label: 'Bob', value: 1 },
  ])
  expect(aggregateChartData(snapshot, { source: 'doc_table', tableIndex: 0 })).toEqual([
    { label: 'ap-east', value: 1240 },
    { label: 'us-west', value: 420 },
  ])

  const tableModel = buildRecordTableModel(
    snapshot.records,
    { name: 'Name', type: 'Type', version: 'Version', tags: 'Tags', description: 'Description' },
    undefined,
    snapshot.columns,
  )
  expect(tableModel.columns).toEqual(['Title', 'Status', 'Priority', 'Owner'])
  expect(tableModel.types).toEqual(['text', 'badge', 'badge', 'text'])
  expect(tableModel.rows[0]).toEqual(['Payment timeout', 'Bug', 'P1', 'Alice'])
})

it('sanitizes open GenUI specs: allows rich interactive components and $bind directives while stripping unsafe nodes and fabricated actions', () => {
  const ctx = {
    recordIds: new Set(['r0', 'r1']),
    controls: [
      { ref: 'e1', label: 'Search', role: 'searchbox', purpose: 'search', canClick: false, canFill: true },
      { ref: 'e2', label: 'Apply', role: 'button', purpose: 'readonly', canClick: false, canFill: false, approval: ['click'] },
      { ref: 'e3', label: 'Nodes', role: 'input', purpose: 'readonly', canClick: false, canFill: false, approval: ['fill'] },
    ],
    pageUrl: 'https://cloud.example.test/clusters/prod',
  }

  expect(sanitizeSessionAction('select:r0', ctx)).toBe('select:r0')
  expect(sanitizeSessionAction('select:r99', ctx)).toBeUndefined()
  expect(sanitizeSessionAction('search:e1', ctx)).toBe('search:e1')
  expect(sanitizeSessionAction('control:e2', ctx)).toBe('control:e2')
  expect(sanitizeSessionAction('fill:e3', ctx)).toBe('fill:e3')
  expect(sanitizeSessionAction('followup:scale-plan', ctx)).toBe('followup:scale-plan')
  expect(sanitizeSessionAction('navigate:https://cloud.example.test/billing', ctx)).toBe('navigate:https://cloud.example.test/billing')
  expect(sanitizeSessionAction('navigate:https://evil.example.net/steal', ctx)).toBeUndefined()
  expect(sanitizeSessionAction('javascript:alert(1)', ctx)).toBeUndefined()

  const clean = sanitizeOpenGenuiSpec({
    gap: 14,
    computed: [{ id: 'total', expr: 'nodes * 240' }],
    items: [
      { type: 'hero', title: 'Scale simulator', value: { $bind: 'metric', bind: { kind: 'records_count' } } },
      { type: 'slider', id: 'nodes', min: 4, max: 32, value: 8 },
      { type: 'segmented-control', id: 'mode', options: ['Overview', 'Table'], value: 'Overview' },
      { $bind: 'records_cards', layout: 'carousel', when: { field: 'mode', op: 'eq', value: 'Overview' } },
      { $bind: 'page_actions', refs: ['e2', 'fabricated-ref'] },
      { type: 'table', columns: ['A'], rows: [['1']], export: true },
      { type: 'button', label: 'Safe', action: 'followup:apply-plan' },
      { type: 'button', label: 'Bad action', action: 'arbitrary-unsafe-cmd' },
      { type: 'entity-card', name: 'Cluster', href: 'https://evil.example.net/', image: 'https://evil.example.net/x.png', actions: [{ label: 'Fill', action: 'fill:e3' }, { label: 'Fake', action: 'control:fake' }] },
      { type: 'code', lang: 'js', code: 'alert(1)' },
      { type: 'svg', code: '<svg></svg>' },
      { $bind: 'unknown_bind' },
    ],
  }, ctx)

  expect(clean).toBeDefined()
  expect(clean.computed).toEqual([{ id: 'total', expr: 'nodes * 240' }])
  expect(clean.items.map(item => item.type ?? item.$bind)).toEqual([
    'hero', 'slider', 'segmented-control', 'records_cards', 'page_actions', 'table', 'button', 'button', 'entity-card',
  ])
  expect(clean.items[4]).toEqual({ $bind: 'page_actions', refs: ['e2'] })
  expect(clean.items[5]).toEqual({ type: 'table', columns: ['A'], rows: [['1']] })
  expect(clean.items[6].action).toBe('followup:apply-plan')
  expect(clean.items[7].action).toBeUndefined()
  expect(clean.items[8]).toEqual({ type: 'entity-card', name: 'Cluster', actions: [{ label: 'Fill', action: 'fill:e3' }] })
})
