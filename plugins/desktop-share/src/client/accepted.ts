import type { ShareTransport } from './transport.js'

export const MAX_ACCEPTED_BATCHES = 200

export interface ReconcileAckResult {
  retried: number
  succeeded: number
  remaining: number
}

/**
 * Bounded FIFO tracker for already-accepted share batch IDs plus retry state
 * for failed native `ack` calls so retries never re-admit duplicate drafts.
 */
export class AcceptedBatches {
  readonly #accepted = new Set<string>()
  readonly #pendingAck = new Set<string>()
  readonly #ackInFlight = new Set<string>()
  readonly #maxEntries: number

  constructor(maxEntries = MAX_ACCEPTED_BATCHES) {
    this.#maxEntries = Math.max(1, Math.trunc(maxEntries))
  }

  get size(): number {
    return this.#accepted.size
  }

  get pendingAckSize(): number {
    return this.#pendingAck.size
  }

  has(id: string): boolean {
    return this.#accepted.has(id)
  }

  needsAck(id: string): boolean {
    return this.#pendingAck.has(id)
  }

  markAccepted(id: string, acknowledged = false): void {
    if (!this.#accepted.has(id)) {
      this.#accepted.add(id)
      while (this.#accepted.size > this.#maxEntries) {
        const oldest = this.#accepted.values().next().value
        if (oldest === undefined) break
        this.#accepted.delete(oldest)
        this.#pendingAck.delete(oldest)
      }
    }
    if (acknowledged) this.#pendingAck.delete(id)
    else this.#pendingAck.add(id)
  }

  markAcknowledged(id: string): void {
    this.markAccepted(id, true)
  }

  async acknowledge(transport: ShareTransport, id: string): Promise<boolean> {
    if (this.#ackInFlight.has(id)) return false
    this.#ackInFlight.add(id)
    try {
      await transport.postMessage({ action: 'ack', batch: id })
      this.#pendingAck.delete(id)
      return true
    } catch {
      if (this.#accepted.has(id)) this.#pendingAck.add(id)
      return false
    } finally {
      this.#ackInFlight.delete(id)
    }
  }

  /**
   * Retry failed `ack` calls for accepted batches still returned by native `list`,
   * and clear pending ack entries that native already archived.
   */
  async reconcilePendingAcks(
    transport: ShareTransport,
    listedIds: ReadonlySet<string>,
    isStopped: () => boolean = () => false,
  ): Promise<ReconcileAckResult> {
    let retried = 0
    let succeeded = 0
    for (const id of [...this.#pendingAck]) {
      if (isStopped()) break
      if (!listedIds.has(id)) {
        this.#pendingAck.delete(id)
        continue
      }
      if (this.#ackInFlight.has(id)) continue
      retried++
      if (await this.acknowledge(transport, id)) succeeded++
    }
    return { retried, succeeded, remaining: this.#pendingAck.size }
  }
}
