import {
  isHighRiskControlLabel,
  MetricBind, MAX_RECORDS,
  OpenGenuiSpec,
  PresentationBlueprint,
  PresentationSnapshot,
  type AgentRecord,
  type BlueprintLeafSection,
  type BlueprintSection,
  type ExecutionResult,
  type PageBlock,
  type PageObservation,
  type PresentationControl,
  type PresentationView,
} from './agent-contract.js'

const STATUS_COL = /type|status|state|kind|category|priority|severity|类型|状态|分类|级别|优先级/i
const NUMERIC_VAL = /^[+\-−]?[$€£¥]?\s*\d[\d,]*(?:\.\d+)?\s*%?$/
const FOLLOWUP_ACTION = /^followup:[a-z0-9][a-z0-9_-]{0,48}$/

export const ALLOWED_OPEN_GENUI_TYPES = new Set([
  'hero', 'grid', 'row', 'col', 'card', 'tabs', 'accordion', 'carousel', 'divider', 'spacer', 'text', 'icon', 'arrow',
  'stat', 'badge', 'progress', 'chart', 'table', 'keyvalue', 'list', 'timeline', 'steps', 'blocks', 'entity-card', 'callout', 'popover', 'breadcrumb', 'avatar',
  'segmented-control', 'choices', 'input', 'textarea', 'select', 'date-picker', 'checkbox', 'radio', 'switch', 'slider', 'button', 'submit',
])

const ALLOWED_BIND_KINDS = new Set([
  'metric', 'records_table', 'records_cards', 'records_choices', 'records_chart',
  'doc_table', 'doc_fields', 'doc_list', 'doc_text', 'page_search', 'page_actions', 'gaps', 'executions',
])

export interface ActionSanitizeContext {
  recordIds: ReadonlySet<string>
  controls: readonly PresentationControl[]
  pageUrl: string
}

export function sanitizeSessionAction(action: unknown, ctx: ActionSanitizeContext): string | undefined {
  if (typeof action !== 'string') return undefined
  const trimmed = action.trim()
  if (!trimmed || trimmed.length > 200) return undefined
  if (trimmed === 'open-panel' || trimmed === 'open-browser' || trimmed === 'select-records'
    || trimmed === 'execute:debug' || trimmed === 'execute:use') return trimmed
  if (FOLLOWUP_ACTION.test(trimmed)) return trimmed
  if (trimmed.startsWith('select:')) {
    const recordId = trimmed.slice('select:'.length)
    return ctx.recordIds.has(recordId) ? trimmed : undefined
  }
  if (trimmed.startsWith('control:')) {
    const ref = trimmed.slice('control:'.length)
    const ctrl = ctx.controls.find(c => c.ref === ref)
    return ctrl && (ctrl.canClick || ctrl.approval?.includes('click')) ? trimmed : undefined
  }
  if (trimmed.startsWith('search:')) {
    const ref = trimmed.slice('search:'.length)
    const ctrl = ctx.controls.find(c => c.ref === ref)
    return ctrl && ctrl.purpose === 'search' && ctrl.canFill ? trimmed : undefined
  }
  if (trimmed.startsWith('fill:')) {
    const ref = trimmed.slice('fill:'.length)
    const ctrl = ctx.controls.find(c => c.ref === ref)
    return ctrl && (ctrl.canFill || ctrl.approval?.includes('fill')) ? trimmed : undefined
  }
  if (trimmed.startsWith('select-option:')) {
    const ref = trimmed.slice('select-option:'.length)
    const ctrl = ctx.controls.find(c => c.ref === ref)
    return ctrl && ctrl.approval?.includes('select') ? trimmed : undefined
  }
  if (trimmed.startsWith('navigate:')) {
    const target = trimmed.slice('navigate:'.length)
    try {
      const base = new URL(ctx.pageUrl)
      const dest = new URL(target)
      if (dest.origin === base.origin && ['https:', 'http:'].includes(dest.protocol) && !dest.username && !dest.password) return trimmed
    } catch { /* invalid navigate url */ }
    return undefined
  }
  return undefined
}

function sameOriginHref(raw: unknown, pageUrl: string): string | undefined {
  if (typeof raw !== 'string' || !raw.trim() || !pageUrl) return undefined
  try {
    const base = new URL(pageUrl)
    const dest = new URL(raw, base)
    if (dest.origin === base.origin && ['https:', 'http:'].includes(dest.protocol) && !dest.username && !dest.password) return dest.href
  } catch { /* invalid */ }
  return undefined
}

function asNonEmptyString(val: unknown, max = 4000): string | undefined {
  if (typeof val === 'string') {
    const trimmed = val.trim()
    return trimmed ? trimmed.slice(0, max) : undefined
  }
  if (typeof val === 'number' && Number.isFinite(val)) return String(val)
  if (typeof val === 'boolean') return String(val)
  return undefined
}

function asStringOptions(raw: unknown, max = 40): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (out.length >= max) break
    if (typeof item === 'string' && item.trim()) out.push(item.trim().slice(0, 120))
    else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>
      const s = asNonEmptyString(rec.label ?? rec.title ?? rec.name ?? rec.value, 120)
      if (s) out.push(s)
    }
  }
  return out
}

function isMetricBindValue(val: unknown): boolean {
  return !!val && typeof val === 'object' && !Array.isArray(val) && (val as Record<string, unknown>).$bind === 'metric'
}

function isComputedRefValue(val: unknown): boolean {
  return !!val && typeof val === 'object' && !Array.isArray(val) && typeof (val as Record<string, unknown>).$computed === 'string'
}

/**
 * Normalizes common LLM prop aliases and strictly validates required props for every
 * allowed `@changfenhuang/dsh-genui/embed` primitive so malformed model specs never trip ErrorBoundary.
 */
function finalizeGenuiNode(out: Record<string, unknown>): Record<string, unknown> | undefined {
  const type = out.type as string
  switch (type) {
    case 'text': {
      const content = asNonEmptyString(out.content ?? out.text ?? out.value, 4000)
      if (!content) return undefined
      out.content = content; delete out.text
      return out
    }
    case 'callout': {
      const content = asNonEmptyString(out.content ?? out.text ?? out.body ?? out.message, 2000)
      if (!content) return undefined
      out.content = content; delete out.text; delete out.body; delete out.message
      return out
    }
    case 'hero': {
      const title = asNonEmptyString(out.title ?? out.name, 200)
      if (!title) return undefined
      out.title = title
      if (out.value !== undefined && !isMetricBindValue(out.value)) {
        const val = asNonEmptyString(out.value, 120)
        if (val) out.value = val
        else delete out.value
      }
      return out
    }
    case 'stat': {
      const label = asNonEmptyString(out.label ?? out.title ?? out.name, 120)
      if (!label) return undefined
      out.label = label
      if (!isMetricBindValue(out.value) && !isComputedRefValue(out.value)) {
        const val = asNonEmptyString(out.value, 120)
        if (!val) return undefined
        out.value = val
      }
      if (out.spark !== undefined) {
        const pts = Array.isArray(out.spark) ? out.spark.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).slice(0, 60) : []
        if (pts.length >= 2) out.spark = pts
        else delete out.spark
      }
      return out
    }
    case 'badge': {
      const label = asNonEmptyString(out.label ?? out.text ?? out.value, 80)
      if (!label) return undefined
      out.label = label; delete out.text
      return out
    }
    case 'progress': {
      const rawVal = typeof out.value === 'number' ? out.value : typeof out.value === 'string' ? Number(out.value) : NaN
      if (!Number.isFinite(rawVal)) return undefined
      out.value = Math.max(0, Math.min(100, rawVal))
      return out
    }
    case 'button':
    case 'submit': {
      const label = asNonEmptyString(out.label ?? out.text ?? out.title, 80)
      if (!label) return undefined
      out.label = label; delete out.text
      return out
    }
    case 'keyvalue': {
      const source = Array.isArray(out.pairs) ? out.pairs
        : Array.isArray(out.items) ? out.items
          : Array.isArray(out.fields) ? out.fields
            : Array.isArray(out.entries) ? out.entries
              : Array.isArray(out.rows) ? out.rows
                : (out.pairs && typeof out.pairs === 'object' ? Object.entries(out.pairs as Record<string, unknown>).map(([key, value]) => ({ key, value })) : undefined)
      if (!source) return undefined
      const pairs = source.flatMap(entry => {
        if (Array.isArray(entry) && entry.length >= 2) {
          const k = asNonEmptyString(entry[0], 120)
          const v = asNonEmptyString(entry[1], 600) ?? '—'
          return k ? [{ key: k, value: v }] : []
        }
        if (!entry || typeof entry !== 'object') return []
        const rec = entry as Record<string, unknown>
        const k = asNonEmptyString(rec.key ?? rec.label ?? rec.name ?? rec.title, 120)
        const v = asNonEmptyString(rec.value ?? rec.val ?? rec.text ?? rec.content, 600) ?? '—'
        return k ? [{ key: k, value: v }] : []
      }).slice(0, 40)
      if (!pairs.length) return undefined
      out.pairs = pairs
      delete out.items; delete out.fields; delete out.entries; delete out.rows
      return out
    }
    case 'table': {
      const rawCols = Array.isArray(out.columns) ? out.columns : Array.isArray(out.headers) ? out.headers : undefined
      const columns = rawCols ? rawCols.map(c => asNonEmptyString(c, 120) ?? '').filter(Boolean).slice(0, 16) : []
      if (!columns.length || !Array.isArray(out.rows)) return undefined
      const rows = out.rows.slice(0, 80).flatMap(row => {
        if (Array.isArray(row)) {
          return [Array.from({ length: columns.length }, (_, i) => {
            const cell = row[i]
            if (typeof cell === 'number' && Number.isFinite(cell)) return cell
            if (isComputedRefValue(cell)) return cell
            return asNonEmptyString(cell, 400) ?? ''
          })]
        }
        if (row && typeof row === 'object') {
          const rec = row as Record<string, unknown>
          return [columns.map(col => asNonEmptyString(rec[col], 400) ?? '')]
        }
        return []
      })
      out.columns = columns
      out.rows = rows
      delete out.headers
      if (Array.isArray(out.details) && out.details.length !== rows.length) delete out.details
      return out
    }
    case 'chart': {
      const normalizeData = (raw: unknown) => {
        if (!Array.isArray(raw)) return []
        return raw.flatMap(entry => {
          if (!entry || typeof entry !== 'object') return []
          const rec = entry as Record<string, unknown>
          const label = asNonEmptyString(rec.label ?? rec.name ?? rec.x, 80)
          if (!label) return []
          if (isComputedRefValue(rec.value) || rec.value === null) {
            return [{ label, value: rec.value, ...(typeof rec.color === 'string' ? { color: rec.color } : {}) }]
          }
          const num = typeof rec.value === 'number' ? rec.value : typeof rec.value === 'string' ? Number(rec.value) : NaN
          if (!Number.isFinite(num)) return []
          return [{ label, value: num, ...(typeof rec.color === 'string' ? { color: rec.color } : {}) }]
        }).slice(0, 32)
      }
      const data = normalizeData(out.data ?? out.items)
      const series = Array.isArray(out.series)
        ? out.series.flatMap(s => {
            if (!s || typeof s !== 'object') return []
            const rec = s as Record<string, unknown>
            const label = asNonEmptyString(rec.label ?? rec.name, 80)
            const sData = normalizeData(rec.data)
            return label && sData.length ? [{ label, data: sData, ...(typeof rec.color === 'string' ? { color: rec.color } : {}) }] : []
          }).slice(0, 8)
        : []
      if (!data.length && !series.length) return undefined
      out.data = data.length ? data : series[0]!.data
      if (series.length) out.series = series
      else delete out.series
      delete out.items
      return out
    }
    case 'grid': {
      if (!Array.isArray(out.items) || !out.items.length) return undefined
      const cols = typeof out.cols === 'number' && Number.isFinite(out.cols) ? Math.max(1, Math.min(Math.round(out.cols), 4)) : Math.min(out.items.length, 3)
      out.cols = cols
      return out
    }
    case 'row':
    case 'col':
    case 'card':
    case 'carousel':
    case 'accordion':
    case 'list': {
      if (!Array.isArray(out.items) || !out.items.length) return undefined
      return out
    }
    case 'tabs': {
      if (!Array.isArray(out.tabs) || !out.tabs.length) return undefined
      return out
    }
    case 'steps': {
      const source = Array.isArray(out.steps) ? out.steps : Array.isArray(out.items) ? out.items : undefined
      if (!source) return undefined
      const steps = source.flatMap(entry => {
        if (typeof entry === 'string' && entry.trim()) return [{ title: entry.trim().slice(0, 120) }]
        if (!entry || typeof entry !== 'object') return []
        const rec = entry as Record<string, unknown>
        const title = asNonEmptyString(rec.title ?? rec.label ?? rec.name, 120)
        if (!title) return []
        const desc = asNonEmptyString(rec.desc ?? rec.description, 300)
        return [{ title, ...(desc ? { desc } : {}) }]
      }).slice(0, 16)
      if (!steps.length) return undefined
      out.steps = steps; delete out.items
      return out
    }
    case 'timeline': {
      const source = Array.isArray(out.items) ? out.items : Array.isArray(out.events) ? out.events : undefined
      if (!source) return undefined
      const items = source.flatMap(entry => {
        if (typeof entry === 'string' && entry.trim()) return [{ title: entry.trim().slice(0, 120) }]
        if (!entry || typeof entry !== 'object') return []
        const rec = entry as Record<string, unknown>
        const title = asNonEmptyString(rec.title ?? rec.label ?? rec.name, 120)
        if (!title) return []
        const desc = asNonEmptyString(rec.desc ?? rec.description, 300)
        const time = asNonEmptyString(rec.time ?? rec.date ?? rec.timestamp, 80)
        return [{ title, ...(desc ? { desc } : {}), ...(time ? { time } : {}) }]
      }).slice(0, 24)
      if (!items.length) return undefined
      out.items = items; delete out.events
      return out
    }
    case 'blocks': {
      const source = Array.isArray(out.rows) ? out.rows : Array.isArray(out.items) ? out.items : undefined
      if (!source) return undefined
      const rows = source.flatMap(entry => {
        if (!entry || typeof entry !== 'object') return []
        const rec = entry as Record<string, unknown>
        if (!Array.isArray(rec.cells) || !rec.cells.length) return []
        const cells = rec.cells.slice(0, 24).map(cell => {
          if (cell === null) return null
          if (typeof cell === 'string') return cell.slice(0, 80)
          if (cell && typeof cell === 'object') {
            const c = cell as Record<string, unknown>
            const t = asNonEmptyString(c.text ?? c.label, 80)
            return t ? { ...c, text: t } : null
          }
          return asNonEmptyString(cell, 80) ?? null
        })
        const label = asNonEmptyString(rec.label, 80)
        return [{ ...(label ? { label } : {}), cells, ...(typeof rec.color === 'string' ? { color: rec.color } : {}), ...(typeof rec.variant === 'string' ? { variant: rec.variant } : {}) }]
      }).slice(0, 16)
      if (!rows.length) return undefined
      out.rows = rows; delete out.items
      return out
    }
    case 'choices': {
      const source = Array.isArray(out.items) ? out.items : Array.isArray(out.options) ? out.options : undefined
      if (!source) return undefined
      const items = source.flatMap(entry => {
        if (typeof entry === 'string' && entry.trim()) return [{ label: entry.trim().slice(0, 120) }]
        if (!entry || typeof entry !== 'object') return []
        const rec = entry as Record<string, unknown>
        const label = asNonEmptyString(rec.label ?? rec.title ?? rec.name, 120)
        if (!label) return []
        const hint = asNonEmptyString(rec.hint ?? rec.desc ?? rec.description, 200)
        const meta = asNonEmptyString(rec.meta, 80)
        return [{
          label,
          ...(hint ? { hint } : {}),
          ...(meta ? { meta } : {}),
          ...(rec.recommended === true ? { recommended: true } : {}),
          ...(rec.disabled === true ? { disabled: true } : {}),
          ...(typeof rec.reason === 'string' ? { reason: rec.reason.slice(0, 160) } : {}),
        }]
      }).slice(0, 12)
      if (!items.length) return undefined
      out.items = items; delete out.options
      return out
    }
    case 'segmented-control':
    case 'select':
    case 'radio': {
      const options = asStringOptions(out.options ?? out.items)
      if (!options.length) return undefined
      out.options = options; delete out.items
      return out
    }
    case 'entity-card': {
      const name = asNonEmptyString(out.name ?? out.title, 160)
      if (!name) return undefined
      out.name = name
      if (Array.isArray(out.metadata)) {
        const meta = out.metadata.flatMap(entry => {
          if (!entry || typeof entry !== 'object') return []
          const rec = entry as Record<string, unknown>
          const label = asNonEmptyString(rec.label ?? rec.key ?? rec.name, 80)
          const value = asNonEmptyString(rec.value, 160)
          return label && value ? [{ label, value }] : []
        }).slice(0, 8)
        if (meta.length) out.metadata = meta
        else delete out.metadata
      }
      return out
    }
    case 'popover': {
      const label = asNonEmptyString(out.label ?? out.title, 80)
      const content = asNonEmptyString(out.content ?? out.text, 600)
      if (!label || !content) return undefined
      out.label = label; out.content = content
      return out
    }
    case 'breadcrumb': {
      const items = asStringOptions(out.items, 12)
      if (!items.length) return undefined
      out.items = items
      return out
    }
    case 'avatar':
    case 'icon': {
      const name = asNonEmptyString(out.name, 80)
      if (!name) return undefined
      out.name = name
      return out
    }
    case 'checkbox':
    case 'switch': {
      const label = asNonEmptyString(out.label ?? out.text, 120)
      if (!label) return undefined
      out.label = label
      return out
    }
    default:
      return out
  }
}

function sanitizeNode(raw: unknown, ctx: ActionSanitizeContext, budget: { count: number }, depth: number): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || depth > 8 || budget.count >= 180) return undefined
  const node = raw as Record<string, unknown>
  if (typeof node.$bind === 'string') {
    if (!ALLOWED_BIND_KINDS.has(node.$bind)) return undefined
    budget.count++
    const copy: Record<string, unknown> = { $bind: node.$bind }
    for (const [k, v] of Object.entries(node)) {
      if (k === '$bind') continue
      if (k === 'bind' && node.$bind === 'metric') {
        const parsed = MetricBind.safeParse(v)
        if (!parsed.success) return undefined
        copy.bind = parsed.data
      } else if (k === 'refs' && Array.isArray(v)) {
        const validRefs = new Set(ctx.controls.map(c => c.ref))
        copy.refs = v.filter((r): r is string => typeof r === 'string' && validRefs.has(r)).slice(0, 12)
      } else if (k === 'ref' && typeof v === 'string') {
        if (!ctx.controls.some(c => c.ref === v)) return undefined
        copy.ref = v
      } else if (k === 'when' || k === 'enableWhen' || k === 'disabledReason' || k === 'span'
        || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
        || (Array.isArray(v) && v.every(item => typeof item === 'string'))) {
        copy[k] = v
      }
    }
    return copy
  }

  if (typeof node.type !== 'string' || !ALLOWED_OPEN_GENUI_TYPES.has(node.type)) return undefined
  budget.count++
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(node)) {
    if (key === 'export' && node.type === 'table') continue
    if (key === 'action' || key === 'resetAction') {
      const safe = sanitizeSessionAction(val, ctx)
      if (safe) out[key] = safe
      continue
    }
    if (key === 'href') {
      const safeHref = sameOriginHref(val, ctx.pageUrl)
      if (safeHref) out[key] = safeHref
      continue
    }
    if (key === 'image' && node.type === 'entity-card') continue
    if (key === 'actions' && node.type === 'entity-card' && Array.isArray(val)) {
      const acts = val.flatMap(entry => {
        if (!entry || typeof entry !== 'object') return []
        const rec = entry as Record<string, unknown>
        const safe = sanitizeSessionAction(rec.action, ctx)
        if (!safe) return []
        const domControl = safe.startsWith('control:') ? ctx.controls.find(c => c.ref === safe.slice('control:'.length)) : undefined
        const label = domControl ? domControl.label.slice(0, 60) : (typeof rec.label === 'string' && rec.label.trim() ? rec.label.slice(0, 60) : '')
        if (!label) return []
        return [{ label, action: safe, ...(typeof rec.tone === 'string' ? { tone: rec.tone } : {}) }]
      }).slice(0, 4)
      if (acts.length) out.actions = acts
      continue
    }
    if (key === 'value' && val && typeof val === 'object' && !Array.isArray(val) && '$bind' in val && (val as Record<string, unknown>).$bind === 'metric') {
      const parsed = MetricBind.safeParse((val as Record<string, unknown>).bind)
      if (parsed.success) out.value = { $bind: 'metric', bind: parsed.data }
      continue
    }
    if (key === 'items' && Array.isArray(val)) {
      if (node.type === 'accordion') {
        const acc = val.flatMap(entry => {
          if (!entry || typeof entry !== 'object') return []
          const rec = entry as Record<string, unknown>
          const title = asNonEmptyString(rec.title ?? rec.label, 120)
          if (!title) return []
          const rawChildren = Array.isArray(rec.items) ? rec.items : (asNonEmptyString(rec.content, 2000) ? [{ type: 'text', content: rec.content }] : [])
          const children = rawChildren.map(c => sanitizeNode(c, ctx, budget, depth + 1)).filter(Boolean)
          return children.length ? [{ title, items: children }] : []
        }).slice(0, 12)
        if (acc.length) out.items = acc
      } else if (node.type === 'tabs') {
        const tabs = val.flatMap(entry => {
          if (!entry || typeof entry !== 'object') return []
          const rec = entry as Record<string, unknown>
          const label = asNonEmptyString(rec.label ?? rec.title, 60)
          if (!label || !Array.isArray(rec.items)) return []
          const children = rec.items.map(c => sanitizeNode(c, ctx, budget, depth + 1)).filter(Boolean)
          return children.length ? [{ label, items: children }] : []
        }).slice(0, 8)
        if (tabs.length) out.tabs = tabs
      } else if (node.type === 'list') {
        out.items = val.map(entry => {
          if (typeof entry === 'string') return entry
          if (entry && typeof entry === 'object' && ('type' in entry || '$bind' in entry)) return sanitizeNode(entry, ctx, budget, depth + 1)
          if (entry && typeof entry === 'object') {
            const rec = entry as Record<string, unknown>
            const title = asNonEmptyString(rec.title ?? rec.label ?? rec.name, 200)
            const desc = asNonEmptyString(rec.desc ?? rec.description, 400)
            return title ? { title, ...(desc ? { desc } : {}) } : undefined
          }
          return undefined
        }).filter(Boolean).slice(0, 40)
      } else if (['row', 'col', 'grid', 'card', 'carousel'].includes(node.type)) {
        out.items = val.map(c => sanitizeNode(c, ctx, budget, depth + 1)).filter(Boolean)
      } else {
        out.items = val
      }
      continue
    }
    if (key === 'tabs' && node.type === 'tabs' && Array.isArray(val)) {
      const tabs = val.flatMap(entry => {
        if (!entry || typeof entry !== 'object') return []
        const rec = entry as Record<string, unknown>
        const label = asNonEmptyString(rec.label ?? rec.title, 60)
        if (!label || !Array.isArray(rec.items)) return []
        const children = rec.items.map(c => sanitizeNode(c, ctx, budget, depth + 1)).filter(Boolean)
        return children.length ? [{ label, items: children }] : []
      }).slice(0, 8)
      if (tabs.length) out.tabs = tabs
      continue
    }
    if (key === 'details' && node.type === 'table' && Array.isArray(val)) {
      out.details = val.slice(0, 50).map(entry => {
        if (!Array.isArray(entry)) return null
        const children = entry.map(c => sanitizeNode(c, ctx, budget, depth + 1)).filter(Boolean)
        return children.length ? children : null
      })
      continue
    }
    out[key] = val
  }
  // Enforce DOM-truthful labels for direct webpage controls so untrusted text can never spoof a click target.
  if ((node.type === 'button' || node.type === 'submit') && typeof out.action === 'string' && out.action.startsWith('control:')) {
    const domControl = ctx.controls.find(c => c.ref === (out.action as string).slice('control:'.length))
    if (domControl) out.label = domControl.label.slice(0, 60)
  }
  return finalizeGenuiNode(out)
}

export function sanitizeOpenGenuiSpec(raw: unknown, ctx: ActionSanitizeContext): OpenGenuiSpec | undefined {
  const parsed = OpenGenuiSpec.safeParse(raw)
  if (!parsed.success) return undefined
  const budget = { count: 0 }
  const items = parsed.data.items.map(node => sanitizeNode(node, ctx, budget, 0)).filter((n): n is Record<string, unknown> => !!n)
  if (!items.length) return undefined
  return {
    ...(parsed.data.title ? { title: parsed.data.title } : {}),
    ...(parsed.data.gap !== undefined ? { gap: parsed.data.gap } : {}),
    ...(parsed.data.computed?.length ? { computed: parsed.data.computed } : {}),
    items,
  }
}

export interface BuildPresentationInput {
  id: string
  sessionId: string
  generation?: string | undefined
  siteName: string
  siteSource?: 'config' | 'user' | 'session' | undefined
  view: PresentationView
  title?: string | undefined
  subtitle?: string | undefined
  summary?: string | undefined
  blueprint?: PresentationBlueprint | undefined
  spec?: unknown
  observation?: PageObservation | undefined
  listing?: PageObservation | undefined
  details?: PageObservation | undefined
  executions?: ExecutionResult[] | undefined
}

function sanitizeLeafSection(section: BlueprintLeafSection, validRefs: Set<string>): BlueprintLeafSection | undefined {
  if (section.kind !== 'actions') return section
  const refs = section.refs.filter(ref => validRefs.has(ref))
  return refs.length ? { ...section, refs } : undefined
}

function sanitizeBlueprint(blueprint: PresentationBlueprint | undefined, validRefs: Set<string>): PresentationBlueprint | undefined {
  if (!blueprint) return undefined
  const sections: BlueprintSection[] = []
  for (const section of blueprint.sections) {
    if (section.kind === 'tabs') {
      const tabs = section.tabs
        .map(tab => ({ label: tab.label, sections: tab.sections.map(s => sanitizeLeafSection(s, validRefs)).filter((s): s is BlueprintLeafSection => !!s) }))
        .filter(tab => tab.sections.length > 0)
      if (tabs.length) sections.push({ kind: 'tabs', tabs })
    } else {
      const clean = sanitizeLeafSection(section, validRefs)
      if (clean) sections.push(clean)
    }
  }
  if (!sections.length) return undefined
  return { ...(blueprint.summary ? { summary: blueprint.summary } : {}), sections }
}

const UNNAMED_TAG_LABEL = /^(?:a|button|input|textarea|select|div|span|i|svg|li)$/i
function compactControls(observation?: PageObservation): PresentationControl[] {
  if (!observation) return []
  const picked: PresentationControl[] = []
  const seen = new Set<string>()
  for (const control of observation.controls) {
    const trimmed = control.label.trim()
    if (control.sensitive || !trimmed || UNNAMED_TAG_LABEL.test(trimmed)) continue
    const interactive = control.canClick || control.purpose === 'search' || !!control.approval?.length
    if (!interactive) continue
    if (seen.has(control.ref)) continue
    seen.add(control.ref)
    const highRisk = !control.canClick && isHighRiskControlLabel(control.label)
    picked.push({
      ref: control.ref,
      label: control.label.slice(0, 120),
      role: control.role,
      purpose: control.purpose,
      canClick: control.canClick,
      canFill: control.canFill,
      ...(control.approval?.length ? { approval: control.approval } : {}),
      ...(highRisk ? { highRisk: true } : {}),
      ...(control.options?.length ? { options: control.options } : {}),
    })
    if (picked.length >= 32) break
  }
  return picked
}

export function resolvePresentationView(
  requested: PresentationView | 'auto',
  observation?: PageObservation,
  executions: ExecutionResult[] = [],
  blueprint?: PresentationBlueprint,
  hasOpenSpec = false,
): PresentationView {
  if (requested !== 'auto') return requested
  if (hasOpenSpec || blueprint) return 'genui'
  if (observation?.records.length || observation?.recordSource === 'table') return observation.recordSource === 'selector' ? 'table' : 'dashboard'
  if (observation?.document?.blocks.length) return 'details'
  if (executions.length) return 'results'
  return 'details'
}

export function buildPresentationSnapshot(input: BuildPresentationInput): PresentationSnapshot {
  const executions = (input.executions ?? []).slice(0, 20)
  const source = input.observation ?? (input.view === 'details' || input.view === 'results'
    ? input.details ?? input.listing
    : input.listing ?? input.details)
  const controls = compactControls(source)
  const records = (source?.records ?? []).slice(0, MAX_RECORDS)
  const validRefs = new Set(controls.map(c => c.ref))
  const blueprint = sanitizeBlueprint(input.blueprint, validRefs)
  const spec = input.spec !== undefined
    ? sanitizeOpenGenuiSpec(input.spec, {
        recordIds: new Set(records.map(r => r.id)),
        controls,
        pageUrl: source?.url ?? '',
      })
    : undefined
  const title = (input.title?.trim() || spec?.title?.trim() || source?.title?.trim() || input.siteName || 'Web Workspace').slice(0, 120)
  const subtitle = input.subtitle?.trim().slice(0, 240)
  const summary = (input.summary ?? blueprint?.summary)?.trim().slice(0, 400)
  return PresentationSnapshot.parse({
    id: input.id,
    sessionId: input.sessionId,
    ...(input.generation ? { generation: input.generation } : {}),
    ...(source?.id ? { observationId: source.id } : {}),
    siteName: (input.siteName || title).slice(0, 120),
    ...(input.siteSource ? { siteSource: input.siteSource } : {}),
    url: source?.url ?? '',
    pageTitle: source?.title ?? title,
    capturedAt: source?.capturedAt ?? new Date().toISOString(),
    view: input.view,
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(summary ? { summary } : {}),
    ...(source?.coverage ? { coverage: source.coverage } : {}),
    ...(source ? { recordsState: source.recordsState } : {}),
    truncated: !!source?.truncated || !!source?.document?.truncated,
    ...(blueprint ? { blueprint } : {}),
    ...(spec ? { spec } : {}),
    records,
    ...(source?.columns?.length ? { columns: source.columns.slice(0, 12) } : {}),
    ...(source?.recordSource ? { recordSource: source.recordSource } : {}),
    ...(source?.document ? { document: source.document } : {}),
    controls,
    executions,
  })
}

export function documentBlocksOf<K extends PageBlock['kind']>(
  snapshot: PresentationSnapshot,
  kind: K,
): Array<Extract<PageBlock, { kind: K }>> {
  return (snapshot.document?.blocks ?? []).filter((block): block is Extract<PageBlock, { kind: K }> => block.kind === kind)
}

function norm(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase()
}

export function resolveMetric(snapshot: PresentationSnapshot, bind: MetricBind): string {
  if (bind.kind.startsWith('records_') && (snapshot.recordsState === 'loading' || snapshot.recordsState === 'unavailable' && !snapshot.records.length)) return '—'
  switch (bind.kind) {
    case 'records_count':
      return String(snapshot.records.length)
    case 'records_where': {
      const target = norm(bind.equals)
      const count = snapshot.records.filter(row => {
        if (bind.field === 'type') return norm(row.type) === target
        if (bind.field === 'tag') return row.tags.some(tag => norm(tag) === target)
        return bind.key ? norm(row.meta?.[bind.key] ?? '') === target : false
      }).length
      return String(count)
    }
    case 'records_unique': {
      const values = new Set<string>()
      for (const row of snapshot.records) {
        switch (bind.field) {
          case 'type':
            if (row.type.trim()) values.add(norm(row.type))
            break
          case 'tag':
            for (const tag of row.tags) if (tag.trim()) values.add(norm(tag))
            break
          case 'meta': {
            const val = bind.key ? row.meta?.[bind.key]?.trim() : ''
            if (val) values.add(norm(val))
            break
          }
        }
      }
      return String(values.size)
    }
    case 'doc_tables_count':
      return String(documentBlocksOf(snapshot, 'table').length)
    case 'doc_table_rows': {
      const table = documentBlocksOf(snapshot, 'table')[bind.tableIndex ?? 0]
      return String(table?.rows.length ?? 0)
    }
    case 'doc_fields_count':
      return String(documentBlocksOf(snapshot, 'fields').reduce((sum, block) => sum + block.fields.length, 0))
    case 'doc_field_value': {
      const target = norm(bind.label)
      for (const block of documentBlocksOf(snapshot, 'fields')) {
        const field = block.fields.find(item => norm(item.label) === target)
        if (!field) continue
        if (field.state === 'redacted') return '••••'
        if (field.state === 'empty' || field.state === 'unread') return '—'
        return field.checked ? field.checked : (field.value || '—')
      }
      return '—'
    }
    case 'controls_count': {
      const list = snapshot.controls.filter(control => {
        if (!bind.purpose) return true
        if (bind.purpose === 'approval') return !!control.approval?.length
        return control.purpose === bind.purpose
      })
      return String(list.length)
    }
    case 'executions_count': {
      const list = bind.status ? snapshot.executions.filter(run => run.status === bind.status) : snapshot.executions
      return String(list.length)
    }
  }
}

function parseNumericCell(value: string): number | undefined {
  const cleaned = value.trim().replace(/^[$€£¥]\s*/, '').replace(/%$/, '').replace(/,/g, '')
  if (!cleaned) return undefined
  const num = Number(cleaned)
  return Number.isFinite(num) ? num : undefined
}

export function aggregateChartData(
  snapshot: PresentationSnapshot,
  config: {
    source: 'records' | 'doc_table'
    groupBy?: 'type' | 'tag' | 'meta' | undefined
    metaKey?: string | undefined
    tableIndex?: number | undefined
    labelColumn?: number | undefined
    valueColumn?: number | undefined
    limit?: number | undefined
  },
): Array<{ label: string; value: number }> {
  const limit = Math.max(1, Math.min(config.limit ?? 8, 12))
  if (config.source === 'doc_table') {
    const table = documentBlocksOf(snapshot, 'table')[config.tableIndex ?? 0]
    if (!table || !table.rows.length) return []
    const labelCol = config.labelColumn ?? 0
    let valueCol = config.valueColumn
    if (valueCol === undefined) {
      const cols = table.rows[0]?.length ?? 0
      for (let c = 0; c < cols; c++) {
        if (c === labelCol) continue
        if (table.rows.some(row => parseNumericCell(row[c] ?? '') !== undefined)) { valueCol = c; break }
      }
    }
    if (valueCol === undefined) return []
    const out: Array<{ label: string; value: number }> = []
    for (const row of table.rows) {
      const label = (row[labelCol] ?? '').trim()
      const value = parseNumericCell(row[valueCol] ?? '')
      if (label && value !== undefined) out.push({ label: label.slice(0, 60), value })
      if (out.length >= limit) break
    }
    return out
  }

  const counts = new Map<string, number>()
  const bump = (raw: string) => {
    const key = raw.trim()
    if (!key) return
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const groupBy = config.groupBy ?? (snapshot.records.some(r => r.type.trim()) ? 'type' : 'tag')
  for (const row of snapshot.records) {
    if (groupBy === 'type') bump(row.type)
    else if (groupBy === 'tag') for (const tag of new Set(row.tags)) bump(tag)
    else if (groupBy === 'meta' && config.metaKey) bump(row.meta?.[config.metaKey] ?? '')
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([label, value]) => ({ label: label.slice(0, 60), value }))
}

export interface RecordTableModel {
  columns: string[]
  keys: string[]
  types: Array<'text' | 'num' | 'badge'>
  rows: string[][]
}

export function buildRecordTableModel(
  records: readonly AgentRecord[],
  labels: { name: string; type: string; version: string; tags: string; description: string },
  preferredColumns?: readonly string[],
  sourceColumns?: readonly string[],
): RecordTableModel {
  const hasMeta = records.some(row => row.meta && Object.keys(row.meta).length > 0)
  let keys: string[]
  let columns: string[]

  if (preferredColumns?.length) {
    keys = [...preferredColumns.slice(0, 6)]
    columns = keys.map(key => {
      if (key === 'name') return labels.name
      if (key === 'type') return labels.type
      if (key === 'version') return labels.version
      if (key === 'tags') return labels.tags
      if (key === 'description') return labels.description
      return key
    })
  } else if (sourceColumns?.length && hasMeta) {
    keys = sourceColumns.slice(0, 6)
    columns = [...keys]
  } else if (hasMeta) {
    const metaKeys = [...new Set(records.flatMap(row => Object.keys(row.meta ?? {})))].slice(0, 6)
    keys = metaKeys
    columns = [...metaKeys]
  } else {
    keys = ['name']
    columns = [labels.name]
    if (records.some(r => r.type.trim())) { keys.push('type'); columns.push(labels.type) }
    if (records.some(r => r.version.trim())) { keys.push('version'); columns.push(labels.version) }
    if (records.some(r => r.tags.length > 0)) { keys.push('tags'); columns.push(labels.tags) }
    if (records.some(r => r.description.trim())) { keys.push('description'); columns.push(labels.description) }
  }

  const readCell = (row: AgentRecord, key: string): string => {
    if (row.meta && Object.hasOwn(row.meta, key)) return row.meta[key] ?? ''
    if (key === 'name' || key === labels.name) return row.name
    if (key === 'type' || key === labels.type) return row.type
    if (key === 'version' || key === labels.version) return row.version
    if (key === 'tags' || key === labels.tags) return row.tags.slice(0, 4).join(' · ')
    if (key === 'description' || key === labels.description) return row.description.length > 96 ? row.description.slice(0, 95) + '…' : row.description
    return ''
  }

  const rows = records.map(row => keys.map(key => readCell(row, key)))
  const types: Array<'text' | 'num' | 'badge'> = keys.map((key, colIdx) => {
    const colLabel = columns[colIdx] ?? key
    if (key === 'type' || STATUS_COL.test(colLabel)) return 'badge'
    const nonEmpty = rows.map(r => r[colIdx] ?? '').filter(Boolean)
    if (nonEmpty.length >= 2 && nonEmpty.every(v => NUMERIC_VAL.test(v))) return 'num'
    return 'text'
  })

  return { columns, keys, types, rows }
}
