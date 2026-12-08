import { createHash, randomUUID } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { lstat, open, readFile, rename, rm } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { join } from 'node:path'

export interface PidLock {
  release(): Promise<void>
}

export function repoLockKey(fullName: string): string {
  return createHash('sha256').update(fullName.toLowerCase()).digest('hex')
}

export function repoLockPath(root: string, fullName: string): string {
  return join(root, 'locks', `${repoLockKey(fullName)}.lock`)
}

export function registryLockPath(root: string): string {
  return join(root, 'locks', 'registry.lock')
}

function isVerifiedLockFile(stat: Stats): boolean {
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > 16) return false
  if (process.platform !== 'win32') {
    if ((stat.mode & 0o777) !== 0o600) return false
    if (!process.getuid || stat.uid !== process.getuid()) return false
  }
  return true
}

async function createAndWriteLock(lockPath: string): Promise<PidLock> {
  const handle = await open(lockPath, 'wx', 0o600)
  let stat: Awaited<ReturnType<FileHandle['stat']>>
  try {
    await handle.writeFile(`${process.pid}\n`)
    await handle.sync()
    stat = await handle.stat()
  } catch (error) {
    await handle.close().catch(() => {})
    await rm(lockPath, { force: true }).catch(() => {})
    throw error
  }
  let released = false
  return {
    async release() {
      if (released) return
      released = true
      await handle.close().catch(() => {})
      const current = await lstat(lockPath).catch(() => undefined)
      if (current && !current.isSymbolicLink() && current.dev === stat.dev && current.ino === stat.ino) {
        await rm(lockPath, { force: true })
      }
    },
  }
}

/**
 * Exclusive PID lock file with safe stale-lock recovery.
 * Only replaces a verified regular non-symlink 0600 file owned by this user whose
 * recorded PID is definitively gone (ESRCH), moving it aside as `.stale-<pid>-<uuid>`.
 * Locks held by alive, unverified, or unknown processes are never modified or deleted.
 */
export async function acquirePidLock(lockPath: string, locked: () => Error): Promise<PidLock> {
  try {
    return await createAndWriteLock(lockPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  // Serialize recovery so two stale readers never move a newly acquired lock.
  // A crash during recovery leaves the guard for explicit ownership inspection.
  const guardPath = lockPath + '.recover'
  let guard: FileHandle
  try {
    guard = await open(guardPath, 'wx', 0o600)
  } catch {
    throw locked()
  }
  try {
    await guard.writeFile(`${process.pid}\n`)
    let stale: FileHandle
    try {
      stale = await open(lockPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        try { return await createAndWriteLock(lockPath) }
        catch (retryError) {
          if ((retryError as NodeJS.ErrnoException).code === 'EEXIST') throw locked()
          throw retryError
        }
      }
      throw locked()
    }
    try {
      const stat = await stale.stat()
      if (!isVerifiedLockFile(stat)) throw locked()
      const owner = await stale.readFile('utf8')
      if (!/^[1-9]\d*\n$/u.test(owner)) throw locked()
      const pid = Number(owner.trim())
      if (!Number.isSafeInteger(pid) || pid > 2147483647 || pid === process.pid) throw locked()
      let gone = false
      try {
        process.kill(pid, 0)
      } catch (error) {
        gone = (error as NodeJS.ErrnoException).code === 'ESRCH'
      }
      if (!gone) throw locked()
      const current = await lstat(lockPath)
      if (!isVerifiedLockFile(current) || current.dev !== stat.dev || current.ino !== stat.ino || await readFile(lockPath, 'utf8') !== owner) {
        throw locked()
      }
      await rename(lockPath, `${lockPath}.stale-${pid}-${randomUUID()}`)
    } finally {
      await stale.close()
    }
    try {
      return await createAndWriteLock(lockPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw locked()
      throw error
    }
  } finally {
    await guard.close().catch(() => {})
    await rm(guardPath, { force: true }).catch(() => {})
  }
}

export async function withPidLock<T>(lockPath: string, locked: () => Error, work: () => Promise<T>): Promise<T> {
  const lock = await acquirePidLock(lockPath, locked)
  try {
    return await work()
  } finally {
    await lock.release()
  }
}

export async function withRetryPidLock<T>(
  lockPath: string,
  locked: () => Error,
  work: () => Promise<T>,
  options: { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal; isBusy?: (error: unknown) => boolean } = {},
): Promise<T> {
  const deadline = Date.now() + (options.timeoutMs ?? 2000)
  const intervalMs = options.intervalMs ?? 20
  let lock: PidLock | undefined
  for (;;) {
    try {
      lock = await acquirePidLock(lockPath, locked)
      break
    } catch (error) {
      if ((options.isBusy && !options.isBusy(error)) || Date.now() >= deadline || options.signal?.aborted) throw error
      const delay = Math.min(intervalMs, Math.max(1, deadline - Date.now()))
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => {
          options.signal?.removeEventListener('abort', onAbort)
          resolve()
        }, delay)
        const onAbort = () => { clearTimeout(timer); resolve() }
        options.signal?.addEventListener('abort', onAbort, { once: true })
      })
    }
  }
  try {
    return await work()
  } finally {
    await lock.release()
  }
}
