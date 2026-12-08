import { describe, expect, it, vi } from 'vitest'
import { AcceptedBatches, MAX_ACCEPTED_BATCHES } from '../src/client/accepted.js'
import type { ShareTransport } from '../src/client/transport.js'

describe('AcceptedBatches', () => {
  it('bounds accepted batch IDs at 200 entries by evicting oldest entries first', () => {
    expect(MAX_ACCEPTED_BATCHES).toBe(200)
    const accepted = new AcceptedBatches()
    for (let i = 0; i < 205; i++) {
      accepted.markAcknowledged(`batch-${i}`)
    }
    expect(accepted.size).toBe(200)
    for (let i = 0; i < 5; i++) {
      expect(accepted.has(`batch-${i}`)).toBe(false)
    }
    for (let i = 5; i < 205; i++) {
      expect(accepted.has(`batch-${i}`)).toBe(true)
    }
  })

  it('evicts stale pending-ack state together with evicted oldest accepted entries', () => {
    const accepted = new AcceptedBatches(3)
    accepted.markAccepted('batch-1')
    accepted.markAccepted('batch-2')
    accepted.markAccepted('batch-3')
    expect(accepted.needsAck('batch-1')).toBe(true)
    accepted.markAcknowledged('batch-4')
    expect(accepted.size).toBe(3)
    expect(accepted.has('batch-1')).toBe(false)
    expect(accepted.needsAck('batch-1')).toBe(false)
    expect(accepted.pendingAckSize).toBe(2)
  })

  it('retries failed ack calls safely without unmarking accepted batches', async () => {
    const accepted = new AcceptedBatches()
    const batchId = 'AC16B89F-3F3D-413C-B9E9-4C87554A0551'
    let attempts = 0
    const transport: ShareTransport = {
      postMessage: vi.fn(async body => {
        expect(body).toEqual({ action: 'ack', batch: batchId })
        attempts++
        if (attempts < 3) throw new Error('ipc-temporary-failure')
        return { ok: true }
      }),
    }

    accepted.markAccepted(batchId)
    expect(accepted.has(batchId)).toBe(true)
    expect(accepted.needsAck(batchId)).toBe(true)

    // Initial ack after draft admission fails: batch stays accepted (no duplicate draft) and queued for retry.
    expect(await accepted.acknowledge(transport, batchId)).toBe(false)
    expect(accepted.has(batchId)).toBe(true)
    expect(accepted.needsAck(batchId)).toBe(true)

    // First poll retry still fails: batch remains hidden from pending inbox.
    const firstRetry = await accepted.reconcilePendingAcks(transport, new Set([batchId]))
    expect(firstRetry).toEqual({ retried: 1, succeeded: 0, remaining: 1 })
    expect(accepted.has(batchId)).toBe(true)
    expect(accepted.needsAck(batchId)).toBe(true)

    // Second poll retry succeeds: pending ack clears while batch remains accepted.
    const secondRetry = await accepted.reconcilePendingAcks(transport, new Set([batchId]))
    expect(secondRetry).toEqual({ retried: 1, succeeded: 1, remaining: 0 })
    expect(accepted.has(batchId)).toBe(true)
    expect(accepted.needsAck(batchId)).toBe(false)
    expect(transport.postMessage).toHaveBeenCalledTimes(3)
  })

  it('clears pending ack without extra IPC once native inbox no longer lists the batch', async () => {
    const accepted = new AcceptedBatches()
    const transport: ShareTransport = { postMessage: vi.fn() }
    accepted.markAccepted('batch-already-archived')

    const result = await accepted.reconcilePendingAcks(transport, new Set(['other-batch']))
    expect(result).toEqual({ retried: 0, succeeded: 0, remaining: 0 })
    expect(accepted.has('batch-already-archived')).toBe(true)
    expect(accepted.needsAck('batch-already-archived')).toBe(false)
    expect(transport.postMessage).not.toHaveBeenCalled()
  })

  it('prevents concurrent duplicate ack requests and stops retrying once disposed', async () => {
    const accepted = new AcceptedBatches()
    let releaseAck!: () => void
    const pendingAck = new Promise<void>(resolve => { releaseAck = resolve })
    const transport: ShareTransport = {
      postMessage: vi.fn(async () => { await pendingAck; return { ok: true } }),
    }
    accepted.markAccepted('batch-1')
    accepted.markAccepted('batch-2')

    const first = accepted.acknowledge(transport, 'batch-1')
    const duplicate = accepted.acknowledge(transport, 'batch-1')
    expect(await duplicate).toBe(false)
    expect(transport.postMessage).toHaveBeenCalledTimes(1)

    // Stopped reconciliation does not trigger ack for batch-2.
    const stoppedResult = await accepted.reconcilePendingAcks(transport, new Set(['batch-1', 'batch-2']), () => true)
    expect(stoppedResult).toEqual({ retried: 0, succeeded: 0, remaining: 2 })
    expect(transport.postMessage).toHaveBeenCalledTimes(1)

    releaseAck()
    expect(await first).toBe(true)
    expect(accepted.needsAck('batch-1')).toBe(false)
    expect(accepted.needsAck('batch-2')).toBe(true)
  })
})
