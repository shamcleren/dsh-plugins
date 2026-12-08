import { describe, expect, it } from 'vitest'
import {
  CRASH_WINDOW_MS,
  HEALTHY_UPTIME_MS,
  INITIAL_RESTART_DELAY_MS,
  MAX_CONSECUTIVE_CRASHES,
  MAX_RESTART_DELAY_MS,
  RestartBackoff,
} from '../src/restart-backoff.js'

describe('RestartBackoff', () => {
  it('backs off exponentially (1s -> 2s -> 4s -> 8s -> 16s) and stops after 5 crashes within 2 minutes', () => {
    let now = 10_000
    const backoff = new RestartBackoff({ now: () => now })

    const delays: Array<number | null> = []
    for (let i = 0; i < MAX_CONSECUTIVE_CRASHES + 2; i++) {
      backoff.markStarted()
      now += 250
      const delay = backoff.recordCrash()
      delays.push(delay)
      if (delay !== null) now += delay
    }

    expect(delays).toEqual([
      INITIAL_RESTART_DELAY_MS,
      2_000,
      4_000,
      8_000,
      MAX_RESTART_DELAY_MS,
      null,
      null,
    ])
  })

  it('resets the backoff counter after healthy uptime exceeding 60s', () => {
    let now = 0
    const backoff = new RestartBackoff({ now: () => now })

    // Three fast crashes push delay up to 4s.
    for (const expected of [1_000, 2_000, 4_000]) {
      backoff.markStarted()
      now += 100
      expect(backoff.recordCrash()).toBe(expected)
      now += expected
    }
    expect(backoff.consecutiveCrashes).toBe(3)

    // Running > 60s counts as healthy and resets the next crash back to 1s.
    backoff.markStarted()
    now += HEALTHY_UPTIME_MS + 1
    expect(backoff.recordCrash()).toBe(1_000)
    expect(backoff.consecutiveCrashes).toBe(1)
  })

  it('does not reset when uptime is at or below 60s', () => {
    let now = 0
    const backoff = new RestartBackoff({ now: () => now })

    backoff.markStarted()
    now += 100
    expect(backoff.recordCrash()).toBe(1_000)

    backoff.markStarted()
    now += HEALTHY_UPTIME_MS
    expect(backoff.recordCrash()).toBe(2_000)
    expect(backoff.consecutiveCrashes).toBe(2)
  })

  it('prunes crashes that age out of the 2-minute sliding window', () => {
    let now = 0
    const backoff = new RestartBackoff({ now: () => now })

    backoff.markStarted()
    now += 100
    expect(backoff.recordCrash()).toBe(1_000)

    backoff.markStarted()
    now += 100
    expect(backoff.recordCrash()).toBe(2_000)

    // Advance past the 2-minute window without triggering the healthy-uptime branch.
    now += CRASH_WINDOW_MS + 1_000
    backoff.markStarted()
    now += 100
    expect(backoff.recordCrash()).toBe(1_000)
    expect(backoff.consecutiveCrashes).toBe(1)
  })

  it('clears crash history on explicit reset', () => {
    let now = 0
    const backoff = new RestartBackoff({ now: () => now })

    for (let i = 0; i <= MAX_CONSECUTIVE_CRASHES; i++) {
      backoff.markStarted()
      now += 100
      backoff.recordCrash()
    }
    expect(backoff.recordCrash()).toBeNull()

    backoff.reset()
    backoff.markStarted()
    now += 100
    expect(backoff.recordCrash()).toBe(1_000)
  })
})
