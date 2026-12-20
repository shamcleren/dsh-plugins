import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { expect, it, vi } from 'vitest'
import { watchBrowserLaunch } from '../src/browser-guard.ts'

// A fake debugging pipe exercises the real OS inheritance and EOF semantics
// without giving the guard access to any running application.
it.runIf(process.platform === 'darwin')('closes only the marked browser pipe when its owner disappears', async () => {
  const warn = vi.fn()
  const stop = watchBrowserLaunch('--owned', warn)
  const children = []
  try {
    for (const args of [['--owned', '--remote-debugging-pipe'], ['--other', '--remote-debugging-pipe'], ['--owned']]) {
      const child = spawn(process.execPath, ['-e', `
        const fs = require('node:fs'), bytes = Buffer.alloc(1024)
        const length = fs.readSync(3, bytes, 0, bytes.length)
        process.stdout.write(bytes.subarray(0, length))
      `, '--', ...args], { stdio: ['ignore', 'pipe', 'ignore', 'pipe'] })
      let output = ''
      child.stdout.on('data', data => { output += data })
      const done = once(child, 'close').then(([code]) => ({ code, output }))
      children.push({ child, done })
      await once(child, 'spawn')
    }
    await stop()
    for (const { child } of children.slice(1)) child.stdio[3].end('unaffected')
    const [owned, ...others] = await Promise.all(children.map(item => item.done))
    expect(owned).toEqual({ code: 0, output: '{"id":-1,"method":"Browser.close"}\0' })
    for (const other of others) expect(other).toEqual({ code: 0, output: 'unaffected' })
    expect(warn).not.toHaveBeenCalled()
  } finally {
    await stop()
    for (const { child } of children) child.stdio[3]?.destroy()
    await Promise.allSettled(children.map(item => item.done))
  }
})
