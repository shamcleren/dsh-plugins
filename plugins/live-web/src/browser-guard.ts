import { ChildProcess, spawn } from 'node:child_process'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { Duplex } from 'node:stream'

// Chromium on macOS can outlive a broken debugging pipe. Keep only the
// command end of this launch's CDP pipe, never a PID or a browser name.
// The guard blocks on stdin. Normal browser exit disarms it with a line.
// Host death closes stdin, so it sends one NUL-delimited Browser.close.
const onDisconnect = `read -r finished || printf '%s\\0' '{"id":-1,"method":"Browser.close"}' >&3`

export function watchBrowserLaunch(marker: string, warn: () => void): () => Promise<void> {
  const guards = new Map<ChildProcess, Promise<void>>()
  let stopped = false
  function observe(message: unknown): void {
    if (!message || typeof message !== 'object' || !('process' in message)) return
    const child = message.process
    if (!(child instanceof ChildProcess)) return
    // At diagnostic publication time spawnargs and stdio aren't populated yet.
    child.once('spawn', () => {
      if (stopped || !child.spawnargs.includes(marker) || !child.spawnargs.includes('--remote-debugging-pipe')) return
      const commands = child.stdio[3]
      if (!(commands instanceof Duplex)) { warn(); return }
      try {
        const guard = spawn('/bin/sh', ['-c', onDisconnect], {
          detached: true, env: {}, stdio: ['pipe', 'ignore', 'ignore', commands],
        })
        // Node stops automatically draining streams passed as another child's
        // stdio. Drain the unused read side so Playwright still gets 'close'.
        commands.resume()
        guard.stdin?.on('error', () => {}) // The browser and guard can exit together.
        const disarm = () => guard.stdin?.end('done\n')
        child.once('exit', disarm)
        guards.set(guard, new Promise<void>(resolve => {
          guard.once('close', () => {
            child.off('exit', disarm)
            guards.delete(guard)
            if (!stopped && child.exitCode === null && child.signalCode === null) warn()
            resolve()
          })
        }))
        guard.once('error', () => {}) // spawn errors also emit close.
      } catch { warn() }
    })
  }
  subscribe('child_process', observe)
  return async () => {
    stopped = true
    unsubscribe('child_process', observe)
    for (const guard of guards.keys()) guard.stdin?.end()
    await Promise.all(guards.values())
  }
}
