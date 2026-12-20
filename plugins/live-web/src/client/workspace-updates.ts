import type { AgentState } from '../agent-contract.js'
import { decodeUpdate, HEARTBEAT_MS, MAX_UPDATE_LENGTH, UPDATES_PATH, UPDATES_TYPE } from '../workspace-protocol.js'

export async function readWorkspaceUpdates(base: AgentState, signal: AbortSignal, receive: (state: AgentState) => void): Promise<void> {
  if (!base.generation) throw new Error('missing-generation')
  const query = new URLSearchParams({ sessionId: base.sessionId, generation: base.generation, revision: String(base.revision) })
  const connection = new AbortController()
  let timeout: ReturnType<typeof setTimeout> | undefined
  const arm = () => {
    clearTimeout(timeout)
    timeout = setTimeout(() => connection.abort(), HEARTBEAT_MS * 2)
  }
  arm()
  try {
    const response = await fetch(UPDATES_PATH + '?' + query, {
      credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([signal, connection.signal]),
    })
    if (!response.ok || response.headers.get('content-type') !== UPDATES_TYPE || !response.body) {
      await response.body?.cancel()
      throw new Error('updates-unavailable')
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = '', previous = base
    try {
      while (!signal.aborted) {
        const { value, done } = await reader.read()
        if (done) return
        arm()
        buffer += value
        let end: number
        while ((end = buffer.indexOf('\n')) >= 0) {
          if (end > MAX_UPDATE_LENGTH) throw new Error('oversized-update')
          const line = buffer.slice(0, end)
          buffer = buffer.slice(end + 1)
          if (!line) continue
          previous = decodeUpdate(previous, JSON.parse(line))
          if (!signal.aborted) receive(previous)
        }
        if (buffer.length > MAX_UPDATE_LENGTH) throw new Error('oversized-update')
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
  } finally { clearTimeout(timeout) }
}
