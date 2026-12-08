import type { Context } from '@deepseek-ai/cordis'
import type { Finding } from './report.js'
import type { NotifyImConfig, Run } from './ui-contract.js'

/** Structural contract for the optional IM notification service (no cross-plugin import). */
export interface OptionalIMNotifyService {
  listTargets(): Array<{ id: string; platform: string; label: string; accountId: string }>
  send(request: { text: string; targetId?: string; platform?: string; idempotencyKey?: string; source?: string }): Promise<{ ok: boolean; error?: string }>
}

/** Structural contract for the optional GitHub Workspace repository discovery service (no cross-plugin import). */
export interface OptionalGitHubWorkspaceService {
  listManagedRepositories(): Promise<Array<{ fullName: string; localPath: string; workspaceId?: string; branch?: string }>>
}

export interface SeverityCounts {
  critical: number
  high: number
  medium: number
  low: number
  info: number
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export function isIMNotifyService(value: unknown): value is OptionalIMNotifyService {
  return isObject(value) && typeof value.listTargets === 'function' && typeof value.send === 'function'
}

export function isGitHubWorkspaceService(value: unknown): value is OptionalGitHubWorkspaceService {
  return isObject(value) && typeof value.listManagedRepositories === 'function'
}

/** Look up an optional Cordis service without requiring a hard dependency or throwing when absent. */
export function lookupOptionalService<T>(ctx: Context, key: string, guard: (value: unknown) => value is T): T | undefined {
  const fromStore = typeof ctx.get === 'function' ? ctx.get(key) : undefined
  if (guard(fromStore)) return fromStore
  try {
    const direct = Reflect.get(ctx as object, key)
    if (guard(direct)) return direct
  } catch {
    // Cordis throws on uninjected context property access when the service is absent.
  }
  return undefined
}

/** Count actionable (non-dismissed) findings by severity for threshold checks and safe summaries. */
export function countFindingSeverities(findings: readonly Pick<Finding, 'severity' | 'status'>[]): SeverityCounts {
  const counts: SeverityCounts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  for (const item of findings) {
    if (item.status === 'dismissed') continue
    counts[item.severity] += 1
  }
  return counts
}

/** Decide whether a terminal scan run triggers an optional IM notification. */
export function shouldNotifyIm(run: Pick<Run, 'status'>, counts: SeverityCounts, policy: NotifyImConfig | undefined): boolean {
  if (!policy?.enabled) return false
  if (run.status === 'failed') return true
  if (run.status !== 'succeeded') return false
  const threshold = policy.minSeverity ?? 'all'
  switch (threshold) {
    case 'all': return true
    case 'medium': return counts.critical + counts.high + counts.medium > 0
    case 'high': return counts.critical + counts.high > 0
    case 'critical': return counts.critical > 0
  }
}

const cleanLabel = (value: string): string => value.replace(/[\x00-\x1f\x7f]+/gu, ' ').trim().slice(0, 120)

/**
 * Format a concise, metadata-only notification summary for IM delivery.
 * Never includes source code snippets, file excerpts, evidence text, or secret values.
 */
export function formatImNotification(run: Pick<Run, 'id' | 'status' | 'reportId' | 'resultSummary' | 'config'>, counts: SeverityCounts | undefined): string {
  const statusLabel = run.status === 'succeeded' ? '已完成 (completed)' : '失败 (failed)'
  const lines = [`[安全扫描] ${cleanLabel(run.config.name)} · ${statusLabel}`]
  if (counts) {
    lines.push(`风险统计: critical ${counts.critical} · high ${counts.high} · medium ${counts.medium} · low ${counts.low} · info ${counts.info}`)
  }
  if (run.resultSummary?.added !== undefined) lines.push(`新增问题: ${run.resultSummary.added}`)
  if (run.reportId) lines.push(`报告 ID: ${run.reportId}`)
  return lines.join('\n')
}
