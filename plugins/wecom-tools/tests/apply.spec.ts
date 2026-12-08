import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { afterEach, describe, expect, it } from 'vitest'
import * as WeComTools from '../src/index.js'

const tempDirs: string[] = []
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-wecom-tools-test-'))
  tempDirs.push(dir)
  return dir
}

describe('WeCom tools bundle', () => {
  it('registers and retracts the pinned WeCom Unified Skill with its fiber', async () => {
    const ctx = new Context()
    const skills = await ctx.plugin(SkillRegistry)
    const fiber = await skills.ctx.plugin(WeComTools)

    const candidates = await fiber.ctx.skills.list()
    expect(candidates).toContainEqual(expect.objectContaining({
      name: 'wecom-unified',
      description: expect.stringMatching(/以授权人身份代发文本.*群聊历史/),
    }))
    const skill = await fiber.ctx.skills.get('wecom-unified')
    expect(skill).toMatchObject({ name: 'wecom-unified', provider: 'wecom-tools', source: 'bundled' })
    const base = skill?.resourceBase
    if (base?.kind !== 'directory') throw new Error('WeCom Skill references must use a local directory')

    const routes = [
      ['wecomcli-message-as-user.md', ['message send']],
      ['wecomcli-message.md', ['message aibot sessions list', 'message aibot send']],
      ['wecomcli-chat.md', ['chat groups list', 'chat messages list', 'message files get']],
    ] as const
    for (const [file, commands] of routes) {
      const reference = `references/${file}`
      expect(skill?.content).toContain(`(${reference})`)
      const guide = await readFile(join(base.path, reference), 'utf8')
      for (const command of commands) expect(guide).toContain(`wecom-cli ${command}`)
    }

    await fiber.dispose()
    expect(await skills.ctx.skills.list()).toEqual([])
    await ctx.fiber.dispose()
  })

  it('keeps inject minimal and attaches optional systemPrompt hint without blocking startup', async () => {
    expect(WeComTools.inject).toEqual(['skills'])

    const ctx = new Context()
    const skills = await ctx.plugin(SkillRegistry)
    const sections: Array<{ name: string; order: number; text: () => string }> = []
    skills.ctx.provide('systemPrompt' as never, {
      section(entry: { name: string; order: number; text: () => string }) {
        sections.push(entry)
      },
    } as never)

    const fiber = await skills.ctx.plugin(WeComTools)
    expect(sections).toHaveLength(1)
    expect(sections[0]!.name).toBe('skill:wecom-tools:cli')
    // Non-blocking startup: text starts silent rather than spamming before/when CLI is present.
    expect(typeof sections[0]!.text()).toBe('string')

    await fiber.dispose()
    await ctx.fiber.dispose()
  })
})

describe('detectWecomCli', () => {
  it('finds an executable wecom-cli in PATH and prefers PATH over fallback directories', async () => {
    const root = await makeTempDir()
    const pathBin = join(root, 'path-bin')
    const homeDir = join(root, 'home')
    const npmBin = join(homeDir, '.npm-global', 'bin')
    await mkdir(pathBin, { recursive: true })
    await mkdir(npmBin, { recursive: true })

    const pathBinary = join(pathBin, 'wecom-cli')
    const npmBinary = join(npmBin, 'wecom-cli')
    await writeFile(pathBinary, '#!/bin/sh\nexit 0\n')
    await writeFile(npmBinary, '#!/bin/sh\nexit 0\n')
    await chmod(pathBinary, 0o755)
    await chmod(npmBinary, 0o755)

    const result = await WeComTools.detectWecomCli({
      env: { PATH: pathBin },
      homeDir,
      platform: 'darwin',
      commonDirs: [npmBin],
    })
    expect(result.found).toBe(true)
    expect(result.path).toBe(pathBinary)
    expect(result.searchedDirs).toEqual([pathBin, npmBin])
  })

  it('finds wecom-cli in ~/.npm-global/bin (including executable symlinks) when PATH is empty', async () => {
    const root = await makeTempDir()
    const homeDir = join(root, 'home')
    const npmBin = join(homeDir, '.npm-global', 'bin')
    const target = join(root, 'wecom-cli.js')
    await mkdir(npmBin, { recursive: true })
    await writeFile(target, '#!/usr/bin/env node\n')
    await chmod(target, 0o755)
    const link = join(npmBin, 'wecom-cli')
    await symlink(target, link)

    const result = await WeComTools.detectWecomCli({
      env: { PATH: '' },
      homeDir,
      platform: 'darwin',
    })
    expect(result.found).toBe(true)
    expect(result.path).toBe(link)
    expect(result.searchedDirs).toEqual([
      npmBin,
      '/opt/homebrew/bin',
      '/usr/local/bin',
    ])
  })

  it('ignores directories and non-executable files and returns not-found without throwing', async () => {
    const root = await makeTempDir()
    const dirWithSubdir = join(root, 'dir-a')
    const dirWithNonExec = join(root, 'dir-b')
    const missingDir = join(root, 'does-not-exist')
    await mkdir(join(dirWithSubdir, 'wecom-cli'), { recursive: true })
    await mkdir(dirWithNonExec, { recursive: true })
    const nonExec = join(dirWithNonExec, 'wecom-cli')
    await writeFile(nonExec, '#!/bin/sh\n')
    await chmod(nonExec, 0o644)

    const result = await WeComTools.detectWecomCli({
      env: { PATH: `${dirWithSubdir}:${dirWithNonExec}:${missingDir}:${dirWithSubdir}` },
      homeDir: root,
      platform: 'linux',
      commonDirs: [join(root, '.npm-global', 'bin')],
    })
    expect(result).toEqual({
      found: false,
      path: null,
      searchedDirs: [
        dirWithSubdir,
        dirWithNonExec,
        missingDir,
        join(root, '.npm-global', 'bin'),
      ],
    })
  })
})
