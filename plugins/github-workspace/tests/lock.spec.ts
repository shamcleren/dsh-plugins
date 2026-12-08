import { spawn } from 'node:child_process'
import { chmod, lstat, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { acquirePidLock } from '../src/lock.js'
import { WorkspaceError } from '../src/types.js'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0).reverse()) await rm(dir, { recursive: true, force: true })
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'github-lock-test-'))
  dirs.push(dir)
  return dir
}

async function exitedPid(): Promise<number> {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
  const pid = child.pid!
  await new Promise<void>(resolve => child.once('close', () => resolve()))
  // Confirm the kernel has reaped the PID so ESRCH is deterministic.
  let gone = false
  try { process.kill(pid, 0) } catch (error) { gone = (error as NodeJS.ErrnoException).code === 'ESRCH' }
  expect(gone).toBe(true)
  return pid
}

it('recovers a verified 0600 stale lock from an exited PID by moving it aside before acquiring', async () => {
  const dir = await tempDir(), lockPath = join(dir, 'repo.lock')
  const deadPid = await exitedPid()
  await writeFile(lockPath, `${deadPid}\n`, { mode: 0o600 })
  await chmod(lockPath, 0o600)

  const lock = await acquirePidLock(lockPath, () => new WorkspaceError('busy'))
  try {
    expect(await readFile(lockPath, 'utf8')).toBe(`${process.pid}\n`)
    const entries = await readdir(dir)
    const backups = entries.filter(name => name.startsWith(`repo.lock.stale-${deadPid}-`))
    expect(backups).toHaveLength(1)
    expect(await readFile(join(dir, backups[0]!), 'utf8')).toBe(`${deadPid}\n`)
    // A second concurrent caller sees the alive current PID and gets busy without touching the lock.
    await expect(acquirePidLock(lockPath, () => new WorkspaceError('busy'))).rejects.toMatchObject({ code: 'busy' })
    expect(await readFile(lockPath, 'utf8')).toBe(`${process.pid}\n`)
  } finally {
    await lock.release()
  }
  await expect(lstat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('never deletes or modifies alive, unknown, non-0600, incomplete, or symlink locks', async () => {
  const dir = await tempDir()
  const deadPid = await exitedPid()

  const aliveLock = join(dir, 'alive.lock')
  await writeFile(aliveLock, `${process.pid}\n`, { mode: 0o600 })
  await chmod(aliveLock, 0o600)
  await expect(acquirePidLock(aliveLock, () => new WorkspaceError('busy'))).rejects.toMatchObject({ code: 'busy' })
  expect(await readFile(aliveLock, 'utf8')).toBe(`${process.pid}\n`)

  const unknownLock = join(dir, 'unknown.lock')
  await writeFile(unknownLock, 'foreign-owner\n', { mode: 0o600 })
  await chmod(unknownLock, 0o600)
  await expect(acquirePidLock(unknownLock, () => new WorkspaceError('busy'))).rejects.toMatchObject({ code: 'busy' })
  expect(await readFile(unknownLock, 'utf8')).toBe('foreign-owner\n')

  const partialLock = join(dir, 'partial.lock')
  await writeFile(partialLock, `${deadPid}`, { mode: 0o600 })
  await chmod(partialLock, 0o600)
  await expect(acquirePidLock(partialLock, () => new WorkspaceError('busy'))).rejects.toMatchObject({ code: 'busy' })
  expect(await readFile(partialLock, 'utf8')).toBe(`${deadPid}`)

  const looseModeLock = join(dir, 'loose.lock')
  await writeFile(looseModeLock, `${deadPid}\n`, { mode: 0o644 })
  await chmod(looseModeLock, 0o644)
  await expect(acquirePidLock(looseModeLock, () => new WorkspaceError('busy'))).rejects.toMatchObject({ code: 'busy' })
  expect(await readFile(looseModeLock, 'utf8')).toBe(`${deadPid}\n`)

  const target = join(dir, 'target.txt'), linkLock = join(dir, 'symlink.lock')
  await writeFile(target, `${deadPid}\n`, { mode: 0o600 })
  await chmod(target, 0o600)
  await symlink(target, linkLock)
  await expect(acquirePidLock(linkLock, () => new WorkspaceError('busy'))).rejects.toMatchObject({ code: 'busy' })
  expect((await lstat(linkLock)).isSymbolicLink()).toBe(true)
  expect(await readFile(target, 'utf8')).toBe(`${deadPid}\n`)

  expect((await readdir(dir)).some(name => name.includes('.stale-'))).toBe(false)
})
