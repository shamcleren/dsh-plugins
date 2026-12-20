import type { ServerResponse } from 'node:http'
import type { AgentState } from './agent-contract.js'
import { encodeUpdate, HEARTBEAT_MS, UPDATES_TYPE } from './workspace-protocol.js'

/** One coalescing refresh loop per workspace, owned by its visible subscribers. */
export class WorkspaceFeed {
  private viewers = new Map<ServerResponse, number>()
  private last?: AgentState
  private timer: ReturnType<typeof setTimeout> | undefined
  private heartbeat: ReturnType<typeof setInterval> | undefined
  private reading = false
  private dirty = false
  private closed = false

  constructor(private state: AgentState, private refresh: () => Promise<void>) {}

  connect(response: ServerResponse, revision: number) {
    if (this.closed || this.viewers.size >= 4) { response.writeHead(this.closed ? 410 : 429).end(); return }
    response.writeHead(200, {
      'content-type': UPDATES_TYPE, 'cache-control': 'no-store, no-transform',
      'x-content-type-options': 'nosniff', 'x-accel-buffering': 'no',
    })
    response.flushHeaders()
    this.viewers.set(response, revision)
    response.once('close', () => {
      this.viewers.delete(response)
      if (!this.viewers.size) this.stop()
    })
    response.on('drain', () => this.publish())
    response.write('\n')
    this.heartbeat ??= setInterval(() => {
      for (const viewer of this.viewers.keys()) if (!viewer.writableNeedDrain) viewer.write('\n')
      this.invalidate()
    }, HEARTBEAT_MS)
    this.invalidate()
  }

  // A status change is already authoritative. Do not make it wait for a DOM read.
  publish() {
    if (this.closed || !this.viewers.size) return
    const before = this.last
    if (before?.revision !== this.state.revision) this.last = JSON.parse(JSON.stringify(this.state)) as AgentState
    const next = this.last!
    let full: string | undefined, patch: string | undefined
    for (const [viewer, revision] of this.viewers) {
      if (revision === next.revision || viewer.destroyed || viewer.writableEnded || viewer.writableNeedDrain) continue
      const data = before && revision === before.revision
        ? (patch ??= encodeUpdate(before, next)) : (full ??= encodeUpdate(undefined, next))
      viewer.write(data + '\n')
      this.viewers.set(viewer, next.revision)
    }
  }

  invalidate = () => {
    if (this.closed || !this.viewers.size) return
    this.dirty = true
    if (this.timer || this.reading) return
    // Leading deadline, not a sliding debounce: a constantly changing page still makes progress.
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (!this.viewers.size || this.closed) return
      this.reading = true
      this.dirty = false
      void this.refresh().then(() => this.publish(), () => {
        // Force a fresh, authenticated snapshot after a failed read.
        for (const viewer of this.viewers.keys()) viewer.end()
      }).finally(() => {
        this.reading = false
        if (this.dirty) this.invalidate()
      })
    }, 24)
  }

  private stop() {
    clearTimeout(this.timer); this.timer = undefined
    clearInterval(this.heartbeat); this.heartbeat = undefined
    delete this.last
    this.dirty = false
  }

  close() {
    this.closed = true
    this.stop()
    for (const viewer of this.viewers.keys()) viewer.end()
    this.viewers.clear()
  }
}
