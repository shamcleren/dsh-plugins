import { constants as fsConstants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import * as SkillFilesystem from '@deepseek-ai/dsh-skill-filesystem'

export const name = 'wecom-tools'
export const inject = ['skills']

export interface DetectWecomCliOptions {
  env?: NodeJS.ProcessEnv | undefined
  homeDir?: string | undefined
  platform?: NodeJS.Platform | undefined
  commonDirs?: readonly string[] | undefined
  extraDirs?: readonly string[] | undefined
}

export interface WecomCliDetection {
  found: boolean
  path: string | null
  searchedDirs: string[]
}

const POSIX_COMMON_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'] as const

function defaultHomeDir(): string {
  try {
    return homedir()
  } catch {
    return ''
  }
}

function collectSearchDirs(options: DetectWecomCliOptions): string[] {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const delimiter = platform === 'win32' ? ';' : ':'
  const rawPath = platform === 'win32' ? (env.PATH ?? env.Path ?? '') : (env.PATH ?? '')
  const home = options.homeDir ?? env.HOME ?? env.USERPROFILE ?? defaultHomeDir()

  const commonDirs = options.commonDirs ?? [
    ...(home ? [join(home, '.npm-global', 'bin')] : []),
    ...(platform === 'win32' ? [] : POSIX_COMMON_DIRS),
  ]

  const seen = new Set<string>()
  const dirs: string[] = []
  const push = (dir: string | undefined) => {
    const trimmed = dir?.trim()
    if (!trimmed || seen.has(trimmed)) return
    seen.add(trimmed)
    dirs.push(trimmed)
  }

  for (const entry of rawPath.split(delimiter)) push(entry)
  for (const entry of commonDirs) push(entry)
  if (options.extraDirs) {
    for (const entry of options.extraDirs) push(entry)
  }
  return dirs
}

async function isExecutableFile(candidate: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    await access(candidate, platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK)
    const info = await stat(candidate)
    return info.isFile()
  } catch {
    return false
  }
}

/**
 * Non-blocking, never-throwing probe for the external `wecom-cli` binary across
 * PATH, `~/.npm-global/bin`, `/opt/homebrew/bin`, and `/usr/local/bin`.
 */
export async function detectWecomCli(options: DetectWecomCliOptions = {}): Promise<WecomCliDetection> {
  try {
    const platform = options.platform ?? process.platform
    const searchedDirs = collectSearchDirs(options)
    const binaryNames = platform === 'win32'
      ? ['wecom-cli.cmd', 'wecom-cli.exe', 'wecom-cli.ps1', 'wecom-cli']
      : ['wecom-cli']

    for (const dir of searchedDirs) {
      for (const binary of binaryNames) {
        const candidate = join(dir, binary)
        if (await isExecutableFile(candidate, platform)) {
          return { found: true, path: candidate, searchedDirs }
        }
      }
    }
    return { found: false, path: null, searchedDirs }
  } catch {
    return { found: false, path: null, searchedDirs: [] }
  }
}

interface OptionalSystemPrompt {
  section(entry: { name: string; order: number; text: () => string; interpolate?: boolean }): unknown
}

function getSystemPrompt(ctx: Context): OptionalSystemPrompt | undefined {
  const candidate = (ctx as unknown as { systemPrompt?: unknown }).systemPrompt
  if (
    candidate
    && typeof candidate === 'object'
    && 'section' in candidate
    && typeof (candidate as OptionalSystemPrompt).section === 'function'
  ) {
    return candidate as OptionalSystemPrompt
  }
  return undefined
}

/** Mount the pinned WeCom Unified Skill as a bundled, read-only provider. */
export function apply(ctx: Context): void {
  SkillFilesystem.apply(ctx, {
    providerName: name,
    includeDefaultRoots: false,
    bundledSkillDir: fileURLToPath(new URL('../skills', import.meta.url)),
    watch: false,
  })

  // Optional non-blocking CLI availability hint when `systemPrompt` is present;
  // keeps top-level `inject = ['skills']` minimal for lightweight Cordis contexts.
  ctx.inject(['systemPrompt'], promptCtx => {
    const systemPrompt = getSystemPrompt(promptCtx)
    if (!systemPrompt) return
    let disposed = false
    let cliMissing = false
    systemPrompt.section({
      name: 'skill:wecom-tools:cli',
      order: 120,
      interpolate: false,
      text: () => cliMissing
        ? 'The bundled wecom-unified Skill is installed, but `wecom-cli` was not detected in common binary paths at startup. If the user asks for WeCom office tools, check whether `wecom-cli` is now available or guide installing `@wecom/cli@1.3.4`.'
        : '',
    })
    const probe = detectWecomCli().then(result => {
      if (!disposed && !result.found) cliMissing = true
    })
    promptCtx.effect(() => () => {
      disposed = true
      return probe
    }, 'wecom-tools: cli probe')
  })
}
