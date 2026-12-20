import { AgentState } from './agent-contract.js'

export const UPDATES_PATH = '/api/live-web/updates'
export const UPDATES_TYPE = 'application/x-ndjson'
export const HEARTBEAT_MS = 10_000
export const MAX_UPDATE_LENGTH = 16 * 1024 * 1024

// Replace existing JSON leaves only. Shape changes replace the containing object,
// so a removed field (including a control or approval) can never survive a patch.
type Change = [string[], unknown]
type Tree = Record<string, unknown>
const isTree = (value: unknown): value is Tree => !!value && typeof value === 'object'
const allowed = (key: string) => !['__proto__', 'prototype', 'constructor'].includes(key)
const MAX_CHANGES = 128
function diff(before: unknown, after: unknown, path: string[], changes: Change[]): void {
  if (before === after || changes.length > MAX_CHANGES) return
  if (path.length < 10 && isTree(before) && isTree(after) && Array.isArray(before) === Array.isArray(after)) {
    const keys = Object.keys(after)
    if (Object.keys(before).length === keys.length && keys.every(key => allowed(key) && Object.hasOwn(before, key))) {
      for (const key of keys) diff(before[key], after[key], [...path, key], changes)
      return
    }
  }
  changes.push([path, after])
}

export function encodeUpdate(previous: AgentState | undefined, state: AgentState): string {
  if (previous && previous.generation === state.generation && ['ready', 'working'].includes(previous.phase) && ['ready', 'working'].includes(state.phase)
    && previous.presentation && previous.presentation.id === state.presentation?.id) {
    const changes: Change[] = []
    diff(previous, state, [], changes)
    if (changes.length && changes.length <= MAX_CHANGES && changes[0]![0].length) {
      const patch = JSON.stringify({ base: previous.revision, generation: state.generation, changes })
      if (patch.length < 32_768) {
        const full = JSON.stringify({ state })
        return patch.length < full.length ? patch : full
      }
    }
  }
  return JSON.stringify({ state })
}

export function decodeUpdate(previous: AgentState, message: unknown): AgentState {
  if (!isTree(message)) throw new Error('invalid-update')
  let value = message.state
  let presentationUnchanged = false
  if ('changes' in message) {
    if (message.generation !== previous.generation || message.base !== previous.revision ||
      !Array.isArray(message.changes) || !message.changes.length || message.changes.length > MAX_CHANGES) throw new Error('stale-update')
    value = structuredClone(previous)
    presentationUnchanged = true
    for (const change of message.changes) {
      if (!Array.isArray(change) || change.length !== 2 || !Array.isArray(change[0]) || !change[0].length || change[0].length > 10) throw new Error('invalid-update')
      const [path, next] = change
      if (path[0] === 'presentation') presentationUnchanged = false
      let target: unknown = value
      for (const [i, key] of path.entries()) {
        if (!isTree(target) || typeof key !== 'string' || !allowed(key) || !Object.prototype.propertyIsEnumerable.call(target, key)) throw new Error('invalid-update')
        if (i === path.length - 1) target[key] = next
        else target = target[key]
      }
    }
  }
  const state = AgentState.parse(value)
  if (state.sessionId !== previous.sessionId || state.generation !== previous.generation || state.revision <= previous.revision) throw new Error('stale-update')
  // Keep the compiled card for status-only updates. Its data has already been validated.
  if (presentationUnchanged && previous.presentation) state.presentation = previous.presentation
  return state
}
