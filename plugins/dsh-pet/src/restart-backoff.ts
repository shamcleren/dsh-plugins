/**
 * Bounded exponential backoff for restarting a crashed native Helper process.
 * Prevents a broken binary from spinning CPU forever while still recovering
 * transparently from transient crashes.
 */

export const INITIAL_RESTART_DELAY_MS = 1_000
export const MAX_RESTART_DELAY_MS = 16_000
export const MAX_CONSECUTIVE_CRASHES = 5
export const CRASH_WINDOW_MS = 120_000
export const HEALTHY_UPTIME_MS = 60_000

export interface RestartBackoffOptions {
  now?: () => number
  initialDelayMs?: number
  maxDelayMs?: number
  maxConsecutiveCrashes?: number
  crashWindowMs?: number
  healthyUptimeMs?: number
}

export class RestartBackoff {
  private readonly now: () => number
  private readonly initialDelayMs: number
  private readonly maxDelayMs: number
  private readonly maxConsecutiveCrashes: number
  private readonly crashWindowMs: number
  private readonly healthyUptimeMs: number
  private startedAtMs: number | undefined
  private crashTimestamps: number[] = []

  constructor(options: RestartBackoffOptions = {}) {
    this.now = options.now ?? Date.now
    this.initialDelayMs = options.initialDelayMs ?? INITIAL_RESTART_DELAY_MS
    this.maxDelayMs = options.maxDelayMs ?? MAX_RESTART_DELAY_MS
    this.maxConsecutiveCrashes = options.maxConsecutiveCrashes ?? MAX_CONSECUTIVE_CRASHES
    this.crashWindowMs = options.crashWindowMs ?? CRASH_WINDOW_MS
    this.healthyUptimeMs = options.healthyUptimeMs ?? HEALTHY_UPTIME_MS
  }

  /** Record the moment a Helper process instance starts running. */
  markStarted(): void {
    this.startedAtMs = this.now()
  }

  /**
   * Record an unexpected Helper exit and return the next restart delay in ms,
   * or `null` once the crash budget within the sliding window is exhausted.
   */
  recordCrash(): number | null {
    const current = this.now()
    const uptime = this.startedAtMs !== undefined ? Math.max(0, current - this.startedAtMs) : 0
    this.startedAtMs = undefined

    if (uptime > this.healthyUptimeMs) {
      this.crashTimestamps = []
    }
    this.crashTimestamps = this.crashTimestamps.filter(ts => current - ts <= this.crashWindowMs)
    this.crashTimestamps.push(current)

    if (this.crashTimestamps.length > this.maxConsecutiveCrashes) {
      return null
    }
    return Math.min(this.maxDelayMs, this.initialDelayMs * (2 ** (this.crashTimestamps.length - 1)))
  }

  /** Number of crashes currently counted in the active sliding window. */
  get consecutiveCrashes(): number {
    return this.crashTimestamps.length
  }

  /** Clear crash history (e.g. when the user explicitly re-enables the pet). */
  reset(): void {
    this.startedAtMs = undefined
    this.crashTimestamps = []
  }
}
