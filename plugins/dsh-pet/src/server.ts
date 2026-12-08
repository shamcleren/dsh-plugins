/**
 * Host HTTP routes exposed by desktop-pet to the browser client:
 * - `GET /desktop-pet/packs`      — scanned pet pack metadata JSON
 * - `GET /desktop-pet/sprite/:id` — spritesheet WebP asset for a scanned pack
 * - `GET /desktop-pet/events`     — authenticated SSE stream pushing task-click activations
 * - `POST /desktop-pet/activate`  — authenticated fallback to consume one pending activation
 *
 * Every route enforces DSH host connection admission (`connection.admit(req)`)
 * and requires an `owner` principal, failing closed if the connection service
 * is absent.
 */

import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { PetPack } from './packs.js'
import { ATLAS_V1 } from './shared/atlas.js'
import {
  PET_ACTIVATE_PATH,
  PET_EVENTS_PATH,
  PET_PACKS_PATH,
  PET_SPRITE_PATH,
  type PetPickerItem,
} from './shared/picker.js'

/** Cell size is identical across atlas versions (192×208). */
const CELL_WIDTH = ATLAS_V1.cellWidth
const CELL_HEIGHT = ATLAS_V1.cellHeight
const DEFAULT_SSE_HEARTBEAT_MS = 30_000
const SSE_RETRY_MS = 3_000

/** Structural match for DSH's `PeerAdmission` without hard-requiring the package at build time. */
export type PetPeerAdmission =
  | { readonly peer: { readonly principal: { readonly kind: string } } }
  | { readonly rejection: 401 | 403 }

/** Structural match for DSH's `ctx.connection` admission surface. */
export interface PetConnectionAdmitter {
  admit(request: IncomingMessage): PetPeerAdmission
}

export interface PetRouteOptions {
  /** Explicit connection admitter override (primarily for tests). */
  connection?: PetConnectionAdmitter
  /** SSE keepalive comment interval in ms; 0 disables heartbeats. */
  heartbeatMs?: number
}

export interface PetActivationAdapter {
  consumeActivation: () => string | null
  subscribeActivation?: (listener: (sessionId: string) => void) => () => void
}

/**
 * Coordinates task-click activations from the native Helper to one or more
 * connected browser tabs. When SSE clients are connected, activations fan out
 * immediately to every tab (eliminating polling and multi-tab steal races);
 * when no SSE client is connected, the latest activation is buffered for the
 * next SSE subscriber or `POST /desktop-pet/activate` fallback.
 */
export class ActivationChannel {
  private pending: string | null = null
  private readonly listeners = new Set<(sessionId: string) => void>()

  publish(sessionId: string): void {
    if (this.listeners.size > 0) {
      this.pending = null
      for (const listener of [...this.listeners]) {
        listener(sessionId)
      }
      return
    }
    this.pending = sessionId
  }

  consume(): string | null {
    const id = this.pending
    this.pending = null
    return id
  }

  subscribe(listener: (sessionId: string) => void): () => void {
    this.listeners.add(listener)
    const queued = this.consume()
    if (queued !== null) {
      listener(queued)
    }
    return () => {
      this.listeners.delete(listener)
    }
  }

  get subscriberCount(): number {
    return this.listeners.size
  }

  dispose(): void {
    this.listeners.clear()
    this.pending = null
  }
}

/** Project one scanned pack into the JSON row the browser picker consumes. */
export function petListItem(pack: PetPack): PetPickerItem {
  return {
    id: pack.id,
    displayName: pack.displayName,
    version: pack.spriteVersionNumber ?? 1,
    spriteUrl: `${PET_SPRITE_PATH}/${encodeURIComponent(pack.id)}`,
    spriteWidth: pack.spriteWidth,
    spriteHeight: pack.spriteHeight,
    cellWidth: CELL_WIDTH,
    cellHeight: CELL_HEIGHT,
  }
}

/**
 * Resolve a sprite request pathname to a known pack id, or null. The id must
 * be a single path segment that names a scanned pack — this rejects traversal
 * segments and unknown ids before any file is read.
 */
export function resolveSpritePetId(pathname: string, packs: PetPack[]): string | null {
  const prefix = `${PET_SPRITE_PATH}/`
  if (!pathname.startsWith(prefix)) return null
  const raw = pathname.slice(prefix.length)
  if (raw === '' || raw.includes('/') || raw.includes('\\')) return null
  let id: string
  try {
    id = decodeURIComponent(raw)
  } catch {
    return null
  }
  if (id === '') return null
  return packs.some(pack => pack.id === id) ? id : null
}

function resolveConnection(ctx: Context, explicit?: PetConnectionAdmitter): PetConnectionAdmitter | undefined {
  if (explicit !== undefined) return explicit
  const fromGet = typeof ctx.get === 'function' ? (ctx.get('connection') as unknown) : undefined
  const candidate = fromGet ?? (ctx as unknown as { connection?: unknown }).connection
  if (
    candidate !== null
    && typeof candidate === 'object'
    && typeof (candidate as PetConnectionAdmitter).admit === 'function'
  ) {
    return candidate as PetConnectionAdmitter
  }
  return undefined
}

function writeText(
  res: ServerResponse,
  status: number,
  body: string,
  contentType: string,
  extraHeaders?: Record<string, string>,
): void {
  res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store', ...extraHeaders })
  res.end(body)
}

function admitOwner(
  req: IncomingMessage,
  res: ServerResponse,
  getConnection: () => PetConnectionAdmitter | undefined,
): boolean {
  const connection = getConnection()
  if (connection === undefined) {
    writeText(res, 401, 'unauthorized\n', 'text/plain; charset=utf-8')
    return false
  }
  const admission = connection.admit(req)
  if ('rejection' in admission) {
    writeText(
      res,
      admission.rejection,
      admission.rejection === 401 ? 'unauthorized\n' : 'forbidden\n',
      'text/plain; charset=utf-8',
    )
    return false
  }
  if (admission.peer.principal.kind !== 'owner') {
    writeText(res, 403, 'forbidden\n', 'text/plain; charset=utf-8')
    return false
  }
  return true
}

async function handlePacks(
  req: IncomingMessage,
  res: ServerResponse,
  getPacks: () => PetPack[],
  getConnection: () => PetConnectionAdmitter | undefined,
): Promise<void> {
  if (!admitOwner(req, res, getConnection)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    writeText(res, 405, 'method not allowed\n', 'text/plain; charset=utf-8', { Allow: 'GET, HEAD' })
    return
  }
  const body = JSON.stringify(getPacks().map(petListItem))
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(req.method === 'HEAD' ? undefined : body)
}

async function handleActivate(
  req: IncomingMessage,
  res: ServerResponse,
  consume: () => string | null,
  getConnection: () => PetConnectionAdmitter | undefined,
): Promise<void> {
  if (!admitOwner(req, res, getConnection)) return
  if (req.method !== 'POST') {
    writeText(res, 405, 'method not allowed\n', 'text/plain; charset=utf-8', { Allow: 'POST' })
    return
  }
  const sessionId = consume()
  if (sessionId === null) {
    res.writeHead(204, { 'Cache-Control': 'no-store' })
    res.end()
    return
  }
  writeText(res, 200, JSON.stringify({ sessionId }), 'application/json; charset=utf-8')
}

function handleEvents(
  req: IncomingMessage,
  res: ServerResponse,
  subscribe: ((listener: (sessionId: string) => void) => () => void) | undefined,
  consume: () => string | null,
  getConnection: () => PetConnectionAdmitter | undefined,
  activeStreams: Set<() => void>,
  heartbeatMs: number,
): void {
  if (!admitOwner(req, res, getConnection)) return
  if (req.method !== 'GET') {
    writeText(res, 405, 'method not allowed\n', 'text/plain; charset=utf-8', { Allow: 'GET' })
    return
  }

  res.socket?.setNoDelay?.(true)
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders?.()

  let closed = false
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let unsubscribe: (() => void) | undefined

  const cleanup = (): void => {
    if (closed) return
    closed = true
    activeStreams.delete(cleanup)
    if (heartbeat !== undefined) {
      clearInterval(heartbeat)
      heartbeat = undefined
    }
    unsubscribe?.()
    unsubscribe = undefined
    req.off('close', cleanup)
    res.off('close', cleanup)
    res.off('error', cleanup)
    if (!res.writableEnded && !res.destroyed) {
      res.end()
    }
  }

  const writeChunk = (chunk: string): boolean => {
    if (closed || res.writableEnded || res.destroyed) {
      cleanup()
      return false
    }
    try {
      res.write(chunk)
      return true
    } catch {
      cleanup()
      return false
    }
  }

  activeStreams.add(cleanup)
  req.once('close', cleanup)
  res.once('close', cleanup)
  res.once('error', cleanup)

  if (!writeChunk(`retry: ${SSE_RETRY_MS}\n: connected\n\n`)) return

  const pushActivation = (sessionId: string): void => {
    writeChunk(`event: activate\ndata: ${JSON.stringify({ sessionId })}\n\n`)
  }

  if (subscribe !== undefined) {
    unsubscribe = subscribe(pushActivation)
  } else {
    const queued = consume()
    if (queued !== null) pushActivation(queued)
  }

  if (closed) return
  if (heartbeatMs > 0) {
    heartbeat = setInterval(() => {
      writeChunk(': keepalive\n\n')
    }, heartbeatMs)
    heartbeat.unref?.()
  }
}

async function handleSprite(
  req: IncomingMessage,
  res: ServerResponse,
  packsDir: string,
  getPacks: () => PetPack[],
  getConnection: () => PetConnectionAdmitter | undefined,
): Promise<void> {
  if (!admitOwner(req, res, getConnection)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    writeText(res, 405, 'method not allowed\n', 'text/plain; charset=utf-8', { Allow: 'GET, HEAD' })
    return
  }
  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
  const id = resolveSpritePetId(pathname, getPacks())
  if (id === null) {
    writeText(res, 404, 'not found\n', 'text/plain; charset=utf-8')
    return
  }
  const pack = getPacks().find(candidate => candidate.id === id)
  if (pack === undefined) {
    writeText(res, 404, 'not found\n', 'text/plain; charset=utf-8')
    return
  }
  const rootDir = resolve(packsDir)
  const file = resolve(rootDir, id, pack.spritesheetPath)
  if (!file.startsWith(rootDir + sep)) {
    writeText(res, 403, 'forbidden\n', 'text/plain; charset=utf-8')
    return
  }
  let bytes: Buffer
  try {
    bytes = await readFile(file)
  } catch {
    writeText(res, 404, 'not found\n', 'text/plain; charset=utf-8')
    return
  }
  res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'no-store' })
  res.end(req.method === 'HEAD' ? undefined : bytes)
}

/**
 * Register the owner-authenticated picker JSON route, spritesheet route, SSE
 * activation stream, and POST activation fallback on the host WebServer. Each
 * registration and open SSE stream is owned by `ctx` so disposal tears down
 * everything cleanly.
 */
export function registerPetRoutes(
  ctx: Context,
  packsDir: string,
  getPacks: () => PetPack[],
  activation: ActivationChannel | PetActivationAdapter,
  options: PetRouteOptions = {},
): void {
  const getConnection = (): PetConnectionAdmitter | undefined => resolveConnection(ctx, options.connection)
  const consumeActivation = activation instanceof ActivationChannel
    ? () => activation.consume()
    : activation.consumeActivation
  const subscribeActivation = activation instanceof ActivationChannel
    ? (listener: (sessionId: string) => void) => activation.subscribe(listener)
    : activation.subscribeActivation
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_SSE_HEARTBEAT_MS
  const activeStreams = new Set<() => void>()

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PET_PACKS_PATH,
    handler: (req, res) => handlePacks(req, res, getPacks, getConnection),
  }), 'desktop-pet: packs route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: PET_SPRITE_PATH,
    handler: (req, res) => handleSprite(req, res, packsDir, getPacks, getConnection),
  }), 'desktop-pet: sprite route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PET_ACTIVATE_PATH,
    handler: (req, res) => handleActivate(req, res, consumeActivation, getConnection),
  }), 'desktop-pet: activate route')

  ctx.effect(() => {
    const unregister = ctx.webServer.register({
      kind: 'exact',
      path: PET_EVENTS_PATH,
      handler: (req, res) => handleEvents(
        req,
        res,
        subscribeActivation,
        consumeActivation,
        getConnection,
        activeStreams,
        heartbeatMs,
      ),
    })
    return () => {
      unregister()
      for (const closeStream of [...activeStreams]) {
        closeStream()
      }
    }
  }, 'desktop-pet: events route')
}
