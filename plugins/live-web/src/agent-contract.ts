import { z } from 'zod'
import type { LiveFrame, LiveSurface } from './live-protocol.js'

export const AGENT_CHANNEL = '/live-web'
export const BROWSER_TOOL = 'web_browse'
export const VIEW_TOOL = 'web_present'
export const ASK_TOOL = 'web_ask'
export const LEGACY_VIEW_TOOLS = ['saas_present'] as const
export const LEGACY_TOOL_NAMES = ['saas_browser', 'saas_present', 'saas_ask'] as const
export const HIGH_RISK_CONTROL_LABEL = /删除|移除|销毁|注销|退出登录|支付|付款|购买|下单|转账|发布|上线|审批|批准|拒绝|重置|清空|授权|解绑|\b(?:delete|remove|destroy|sign\s*out|logout|pay\s*now|checkout|purchase|buy\s*now|place\s*order|transfer|publish|deploy|approve|reject|reset|clear|revoke|authorize)\b/i
export function isHighRiskControlLabel(text: string): boolean {
  return HIGH_RISK_CONTROL_LABEL.test(text)
}
export const AgentSession = z.string().min(1).max(200)
export const Control = z.object({ ref: z.string(), label: z.string(), role: z.string(), value: z.string(), canFill: z.boolean(), canClick: z.boolean(), sensitive: z.boolean(), purpose: z.enum(['search', 'message', 'submit', 'navigation', 'disclosure', 'readonly']).default('readonly'), approval: z.array(z.enum(['click', 'fill', 'select'])).optional(), options: z.array(z.object({ label: z.string(), value: z.string() })).optional() })
export type Control = z.infer<typeof Control>
export const AgentRecord = z.object({
  id: z.string(), name: z.string(), type: z.string(), version: z.string(), description: z.string(),
  tags: z.array(z.string()), actions: z.array(z.object({ ref: z.string(), label: z.string() })),
  meta: z.record(z.string(), z.string()).optional(),
  href: z.string().optional(),
})
export type AgentRecord = z.infer<typeof AgentRecord>
export const PageField = z.object({
  label: z.string(), kind: z.enum(['text', 'multiline', 'choice', 'toggle', 'number']),
  state: z.enum(['value', 'empty', 'unread', 'redacted']), value: z.string(),
  checked: z.enum(['on', 'off', 'mixed']).optional(),
})
export type PageField = z.infer<typeof PageField>
export const TableRowAction = z.object({ row: z.number().int().min(0), ref: z.string(), label: z.string() })
export type TableRowAction = z.infer<typeof TableRowAction>
export const PageBlock = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fields'), title: z.string(), fields: z.array(PageField) }),
  z.object({ kind: z.literal('table'), title: z.string(), columns: z.array(z.string()), rows: z.array(z.array(z.string())), rowActions: z.array(TableRowAction).optional() }),
  z.object({ kind: z.literal('list'), title: z.string(), items: z.array(z.string()) }),
  z.object({ kind: z.literal('text'), title: z.string(), text: z.string() }),
])
export type PageBlock = z.infer<typeof PageBlock>
export const PageDocument = z.object({
  blocks: z.array(PageBlock),
  gaps: z.array(z.object({ kind: z.enum(['collapsed', 'graphic', 'embedded', 'editor', 'unread', 'unstructured', 'limit']), label: z.string() })),
  truncated: z.boolean(),
})
export type PageDocument = z.infer<typeof PageDocument>
export const RECORD_BATCH = 50
export const MAX_RECORDS = 200
export const RecordCoverage = z.object({
  more: z.boolean().default(false),
  available: z.number().int().nonnegative(),
  unknownTotal: z.boolean().optional(),
  partial: z.boolean(),
})
export type RecordCoverage = z.infer<typeof RecordCoverage>
export const PageObservation = z.object({
  id: z.string().uuid(), url: z.string(), title: z.string(), text: z.string(), controls: z.array(Control),
  records: z.array(AgentRecord), columns: z.array(z.string()).optional(),
  coverage: RecordCoverage.optional(),
  recordSource: z.enum(['selector', 'table', 'collection']).optional(),
  document: PageDocument.optional(), capturedAt: z.string(), truncated: z.boolean(),
  recordsState: z.enum(['unavailable', 'loading', 'ready', 'empty']).default('unavailable'),
})
export type PageObservation = z.infer<typeof PageObservation>
export const Question = z.object({ id: z.string().uuid(), title: z.string().min(1).max(300), fields: z.array(z.object({ name: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), label: z.string().min(1).max(100), required: z.boolean().default(true), type: z.enum(['text', 'textarea']).default('text') })).min(1).max(6) }).refine(question => new Set(question.fields.map(field => field.name)).size === question.fields.length, 'Field names must be unique')
export type Question = z.infer<typeof Question>
export const ExecutionResult = z.object({
  id: z.string(), mode: z.enum(['debug', 'use']), status: z.enum(['running', 'completed', 'failed', 'uncertain']),
  input: z.string(), output: z.string(), error: z.string().optional(), url: z.string(), startedAt: z.string(), updatedAt: z.string(),
})
export type ExecutionResult = z.infer<typeof ExecutionResult>
export const ActionReview = z.object({
  id: z.string().uuid(),
  action: z.enum(['click', 'fill', 'select']),
  label: z.string(),
  url: z.string(),
  pageTitle: z.string(),
  expiresAt: z.string(),
  before: z.string().optional(),
  after: z.string().optional(),
  fields: z.array(PageField).max(24),
  fieldsLimited: z.boolean(),
  target: z.object({ left: z.number(), top: z.number(), width: z.number(), height: z.number() }),
})
export type ActionReview = z.infer<typeof ActionReview>
export const SiteSummary = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  source: z.enum(['config', 'user', 'session']),
  executionModes: z.array(z.enum(['debug', 'use'])).default([]),
  approvalEnabled: z.boolean().default(false),
})
export type SiteSummary = z.infer<typeof SiteSummary>
export const PresentationView = z.enum(['table', 'list', 'summary', 'details', 'results', 'dashboard', 'genui'])
export type PresentationView = z.infer<typeof PresentationView>
export const MetricBind = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('records_count') }).strict(),
  z.object({ kind: z.literal('records_where'), field: z.enum(['type', 'tag', 'meta']), key: z.string().max(100).optional(), equals: z.string().min(1).max(200) }).strict(),
  z.object({ kind: z.literal('records_unique'), field: z.enum(['type', 'tag', 'meta']), key: z.string().max(100).optional() }).strict(),
  z.object({ kind: z.literal('doc_tables_count') }).strict(),
  z.object({ kind: z.literal('doc_table_rows'), tableIndex: z.number().int().min(0).max(20).optional() }).strict(),
  z.object({ kind: z.literal('doc_fields_count') }).strict(),
  z.object({ kind: z.literal('doc_field_value'), label: z.string().min(1).max(200) }).strict(),
  z.object({ kind: z.literal('controls_count'), purpose: z.enum(['navigation', 'search', 'approval']).optional() }).strict(),
  z.object({ kind: z.literal('executions_count'), status: z.enum(['running', 'completed', 'failed', 'uncertain']).optional() }).strict(),
])
export type MetricBind = z.infer<typeof MetricBind>
export const BlueprintLeafSection = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('hero'), title: z.string().max(120).optional(), subtitle: z.string().max(240).optional(), label: z.string().max(80).optional(), bind: MetricBind.optional(), tone: z.enum(['accent', 'success', 'warning', 'danger']).optional() }).strict(),
  z.object({ kind: z.literal('stats'), items: z.array(z.object({ label: z.string().min(1).max(80), bind: MetricBind }).strict()).min(1).max(6) }).strict(),
  z.object({ kind: z.literal('chart'), chartKind: z.enum(['bars', 'donut', 'line']).default('bars'), title: z.string().max(120).optional(), source: z.enum(['records', 'doc_table']).default('records'), groupBy: z.enum(['type', 'tag', 'meta']).optional(), metaKey: z.string().max(100).optional(), tableIndex: z.number().int().min(0).max(20).optional(), labelColumn: z.number().int().min(0).max(11).optional(), valueColumn: z.number().int().min(0).max(11).optional(), horizontal: z.boolean().optional(), limit: z.number().int().min(1).max(12).optional() }).strict(),
  z.object({ kind: z.literal('table'), title: z.string().max(120).optional(), source: z.enum(['records', 'doc_table']).default('records'), tableIndex: z.number().int().min(0).max(20).optional(), columns: z.array(z.string().min(1).max(80)).min(1).max(8).optional(), filterable: z.boolean().optional(), expandable: z.boolean().optional(), wrap: z.boolean().optional() }).strict(),
  z.object({ kind: z.literal('records'), title: z.string().max(120).optional() }).strict(),
  z.object({ kind: z.literal('fields'), title: z.string().max(120).optional(), blockIndex: z.number().int().min(0).max(60).optional() }).strict(),
  z.object({ kind: z.literal('list'), title: z.string().max(120).optional(), blockIndex: z.number().int().min(0).max(60).optional() }).strict(),
  z.object({ kind: z.literal('text'), title: z.string().max(120).optional(), blockIndex: z.number().int().min(0).max(60).optional() }).strict(),
  z.object({ kind: z.literal('callout'), tone: z.enum(['info', 'success', 'warning', 'error']).default('info'), title: z.string().max(120).optional(), text: z.string().min(1).max(600) }).strict(),
  z.object({ kind: z.literal('gaps') }).strict(),
  z.object({ kind: z.literal('actions'), title: z.string().max(120).optional(), refs: z.array(z.string().min(1).max(30)).min(1).max(8) }).strict(),
  z.object({ kind: z.literal('executions'), title: z.string().max(120).optional() }).strict(),
])
export type BlueprintLeafSection = z.infer<typeof BlueprintLeafSection>
export const BlueprintSection = z.union([
  BlueprintLeafSection,
  z.object({
    kind: z.literal('tabs'),
    tabs: z.array(z.object({ label: z.string().min(1).max(60), sections: z.array(BlueprintLeafSection).min(1).max(6) }).strict()).min(1).max(6),
  }).strict(),
])
export type BlueprintSection = z.infer<typeof BlueprintSection>
export const PresentationBlueprint = z.object({
  summary: z.string().max(400).optional(),
  sections: z.array(BlueprintSection).min(1).max(12),
}).strict()
export type PresentationBlueprint = z.infer<typeof PresentationBlueprint>
export const PresentationControl = z.object({
  ref: z.string(), label: z.string(), role: z.string(), purpose: Control.shape.purpose,
  canClick: z.boolean(), canFill: z.boolean(), approval: Control.shape.approval,
  highRisk: z.boolean().optional(),
  options: Control.shape.options,
})
export type PresentationControl = z.infer<typeof PresentationControl>
export const LoginAction = z.object({
  ref: z.string().min(1).max(30),
  label: z.string().min(1).max(120),
  primary: z.boolean().optional(),
})
export type LoginAction = z.infer<typeof LoginAction>
export const LoginHandoff = z.object({
  url: z.string().max(2000),
  title: z.string().max(200),
  hasPassword: z.boolean(),
  actions: z.array(LoginAction).max(8).default([]),
})
export type LoginHandoff = z.infer<typeof LoginHandoff>
export const OpenGenuiComputed = z.object({
  id: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/),
  expr: z.string().min(1).max(240),
  format: z.object({
    locale: z.string().max(20).optional(),
    style: z.enum(['decimal', 'currency', 'percent']).optional(),
    currency: z.string().max(8).optional(),
    minimumFractionDigits: z.number().int().min(0).max(6).optional(),
    maximumFractionDigits: z.number().int().min(0).max(6).optional(),
  }).strict().optional(),
}).strict()
export type OpenGenuiComputed = z.infer<typeof OpenGenuiComputed>

export const OpenGenuiSpec = z.object({
  title: z.string().max(120).optional(),
  gap: z.number().int().min(4).max(32).optional(),
  computed: z.array(OpenGenuiComputed).max(16).optional(),
  items: z.array(z.unknown()).min(1).max(64),
}).strict()
export type OpenGenuiSpec = z.infer<typeof OpenGenuiSpec>

export const PresentationSnapshot = z.object({
  id: z.string().uuid(),
  sessionId: AgentSession,
  generation: z.string().uuid().optional(),
  observationId: z.string().uuid().optional(),
  siteName: z.string().max(120),
  siteSource: z.enum(['config', 'user', 'session']).optional(),
  url: z.string().max(2000),
  pageTitle: z.string().max(300),
  capturedAt: z.string(),
  view: PresentationView,
  title: z.string().max(120),
  subtitle: z.string().max(240).optional(),
  summary: z.string().max(400).optional(),
  truncated: z.boolean().default(false),
  recordsState: PageObservation.shape.recordsState.optional(),
  blueprint: PresentationBlueprint.optional(),
  spec: OpenGenuiSpec.optional(),
  records: z.array(AgentRecord).max(MAX_RECORDS).default([]),
  columns: z.array(z.string().max(120)).max(12).optional(),
  coverage: RecordCoverage.optional(),
  recordSource: z.enum(['selector', 'table', 'collection']).optional(),
  document: PageDocument.optional(),
  controls: z.array(PresentationControl).max(32).default([]),
  executions: z.array(ExecutionResult).max(20).default([]),
})
export type PresentationSnapshot = z.infer<typeof PresentationSnapshot>
export interface SiteConfigData {
  id?: string
  name: string
  url: string
  allowedOrigins: string[]
  blockedHosts?: string[]
  loginPaths?: string[]
  navigationPaths?: string[]
  navigationQueryKeys?: string[]
  approvalPaths?: string[]
  readOnlyLabels?: string[]
  promptHint?: string
  execution?: Array<{
    mode: 'debug' | 'use'
    origin: string
    paths: string[]
    scope: string
    input: string
    submit: string
    output: string
    busy: string
    error: string
    labels?: string[]
  }>
  selectors?: {
    search: string; results: string; card: string; name: string; type: string
    version: string; tags: string; description: string
  }
  emptyText?: string
  screenshotMasks?: string[]
}
export interface ManagedSiteInfo {
  id: string
  source: 'config' | 'user' | 'session'
  site: SiteConfigData
}
export interface SiteListResponse {
  sites: ManagedSiteInfo[]
  defaultSiteId?: string
}
export const AgentState = z.object({
  sessionId: AgentSession, configured: z.boolean(), siteId: z.string().optional(), siteName: z.string(), siteSource: z.enum(['config', 'user', 'session']).optional(), currentUrl: z.string().optional(), defaultSiteId: z.string().optional(), sites: z.array(SiteSummary).default([]), phase: z.enum(['ready', 'queued', 'working', 'awaiting_input', 'awaiting_approval', 'human', 'failed']),
  operation: z.string(), view: PresentationView.default('table'), title: z.string(),
  executionEnabled: z.boolean().default(false), executions: z.array(ExecutionResult).default([]),
  observation: PageObservation.optional(), listing: PageObservation.optional(), details: PageObservation.optional(), selected: AgentRecord.optional(), executionModes: z.array(z.enum(['debug', 'use'])).default([]), question: Question.optional(), selectedId: z.string().optional(),
  presentation: PresentationSnapshot.optional(),
  review: ActionReview.optional(), approvalEnabled: z.boolean().optional(),
  nativeAvailable: z.boolean().optional(),
  humanReason: z.enum(['login', 'requested']).optional(), loginHandoff: LoginHandoff.optional(), blockedOrigin: z.string().optional(), error: z.string().optional(),
  agentRunning: z.boolean().default(false), browserReady: z.boolean(), revision: z.number().int(),
  generation: z.string().uuid().optional(),
})
export type AgentState = z.infer<typeof AgentState>
export function latestAgentState(previous: AgentState | undefined, next: AgentState): AgentState {
  return previous && previous.sessionId === next.sessionId && previous.generation === next.generation && previous.revision >= next.revision ? previous : next
}
export const BrowserArgs = z.object({ action: z.enum(['open', 'observe', 'fill', 'select', 'press', 'click', 'submit', 'wait', 'back', 'scroll']), site: z.string().min(1).max(100).optional(), url: z.string().url().max(2000).optional(), observation_id: z.string().uuid().optional(), ref: z.string().max(30).optional(), text: z.string().max(2000).optional(), request_id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(), delta: z.number().int().min(-1200).max(1200).optional() }).strict()
export type BrowserArgs = z.infer<typeof BrowserArgs>
export const HumanInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('click'), x: z.number().min(0).max(1600), y: z.number().min(0).max(1200) }).strict(),
  z.object({ kind: z.literal('text'), text: z.string().max(1000) }).strict(),
  z.object({ kind: z.literal('key'), key: z.enum(['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'ControlOrMeta+A']) }).strict(),
  z.object({ kind: z.literal('scroll'), delta: z.number().int().min(-1200).max(1200), deltaX: z.number().int().min(-1200).max(1200).optional(),
    x: z.number().min(0).max(1600).optional(), y: z.number().min(0).max(1200).optional() }).strict(),
])
export type HumanInput = z.infer<typeof HumanInput>
export interface AgentRemote {
  updates?(base: AgentState, signal: AbortSignal, receive: (state: AgentState) => void): Promise<void>
  state(sessionId: string, signal?: AbortSignal, previous?: AgentState): Promise<AgentState>
  call(method: string, payload: unknown, signal?: AbortSignal): Promise<unknown>
  frame(sessionId: string, signal: AbortSignal, approvalId?: string): Promise<Blob>
  live(sessionId: string, signal: AbortSignal, receive: (packet: LiveSurface | LiveFrame) => void): Promise<void>
}
