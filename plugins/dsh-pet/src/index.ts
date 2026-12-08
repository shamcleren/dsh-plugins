import type {} from '@deepseek-ai/cordis-plugin-loader'
/**
 * desktop-pet — a desktop floating pet for DeepSeek Harness, reusing the
 * Codex/OpenAI pet asset packs. Host-only: reduces session events into a pet
 * state and drives a bundled native Helper (transparent always-on-top window)
 * over a stdio JSON protocol. No DSH app-shell changes are required.
 */

import z from '@deepseek-ai/schemastery'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Volatile, type Context } from '@deepseek-ai/cordis'
import type { SettingsForms } from '@deepseek-ai/dsh-settings'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-user-questions'
import type {} from '@deepseek-ai/dsh-user-approval'
import { Config as ConfigSchema, PetSettings } from './config.js'
import { HelperProcess } from './helper-process.js'
import { resolveSelection, retireBundledAlias, syncPacks, type PetPack } from './packs.js'
import { MessageKind, type CompanionMessage } from './protocol.js'
import { RestartBackoff } from './restart-backoff.js'
import { ActivationChannel, registerPetRoutes } from './server.js'
import { canonicalPetId, PET_ID_ALIASES, RETIRED_PET_IDS } from './shared/picker.js'
import { PanelStateStore, type Position } from './state-store.js'
import { PetStatusTracker, resolveStatusLocale } from './status.js'

type PlainConfig = import('./config.js').Config
type LiveConfig = Omit<PlainConfig, keyof PetSettings> & { [K in keyof PetSettings]: Volatile<PetSettings[K]> }
export const Config = z.object({
  ...ConfigSchema.dict!,
  enabled: PetSettings.dict!.enabled!.volatile(),
  petId: PetSettings.dict!.petId!.volatile(),
  petSize: PetSettings.dict!.petSize!.volatile(),
})
export type { Config as DesktopPetConfig } from './config.js'
export { PetSettings } from './config.js'
export { MessageKind } from './protocol.js'
export { HelperProcess } from './helper-process.js'
export { RestartBackoff } from './restart-backoff.js'
export { ActivationChannel } from './server.js'
export { PetStatusTracker, MAX_SESSION_RECORDS, resolveStatusLocale } from './status.js'

export const name = 'desktop-pet'

const here = dirname(fileURLToPath(import.meta.url))
const HELPER_BINARY = join(here, 'helper', 'darwin', 'desktop-pet-helper.app', 'Contents', 'MacOS', 'desktop-pet-helper')
const BUNDLED_PETS_DIR = join(here, '..', 'assets', 'pets')

/** Validate the Helper's `move` payload as a finite screen position. */
function parsePosition(value: unknown): Position | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (typeof record.x !== 'number' || typeof record.y !== 'number') return null
  if (!Number.isFinite(record.x) || !Number.isFinite(record.y)) return null
  return { x: record.x, y: record.y }
}

export function apply(ctx: Context, config: PlainConfig | LiveConfig): void {
  const logger = ctx.logger(name)

  const packsDir = dshHomePath('desktop-pet', 'packs')
  const stateStore = new PanelStateStore(dshHomePath('desktop-pet', 'state.json'))

  // The runtime-adjustable subset, authoritative once the settings provider
  // attaches; falls back to the composition entry otherwise.
  const entry: PetSettings = {
    enabled: (typeof config.enabled === 'object') ? config.enabled.get() : config.enabled,
    petId: (typeof config.petId === 'object') ? config.petId.get() : config.petId,
    petSize: (typeof config.petSize === 'object') ? config.petSize.get() : config.petSize,
  }
  let fallback: PetSettings = { ...entry }
  const source = (): PetSettings => ({
    enabled: (typeof config.enabled === 'object') ? config.enabled.get() : fallback.enabled,
    petId: (typeof config.petId === 'object') ? config.petId.get() : fallback.petId,
    petSize: (typeof config.petSize === 'object') ? config.petSize.get() : fallback.petSize,
  })
  let settingsProvider: SettingsForms | undefined

  let packs: PetPack[] = []
  let helper: HelperProcess | undefined
  let restartTimer: NodeJS.Timeout | undefined
  let disposed = false
  let ready: Promise<void> | undefined
  // Helper messages are ordered protocol events. In particular, shutdown
  // sends MOVE then CLOSED; serial processing makes the position write a
  // durable happens-before boundary for plugin disposal.
  let messageQueue: Promise<void> = Promise.resolve()

  const activation = new ActivationChannel()
  const restartBackoff = new RestartBackoff()
  const tracker = new PetStatusTracker(ctx, {
    locale: resolveStatusLocale(process.env.LC_ALL ?? process.env.LC_MESSAGES ?? process.env.LANG),
  })

  const clearRestartTimer = (): void => {
    if (restartTimer !== undefined) {
      clearTimeout(restartTimer)
      restartTimer = undefined
    }
  }

  const buildConfigPayload = async () => {
    const state = await stateStore.load()
    const s = source()
    const selected = resolveSelection(packs, canonicalPetId(s.petId))
    return {
      // The machine may have multiple Harness variants running. Passing the
      // actual parent PID lets the native pet focus this exact host instance.
      hostPid: process.ppid,
      packsDir,
      pets: packs.map(pack => ({
        id: pack.id,
        displayName: pack.displayName,
        version: pack.spriteVersionNumber ?? 1,
        spritesheetPath: pack.spritesheetPath,
      })),
      petId: selected?.id ?? s.petId,
      petSize: s.petSize,
      quadrant: config.startQuadrant,
      position: state.position,
      positionMode: state.positionMode,
    }
  }

  const pushConfig = async (): Promise<void> => {
    if (helper === undefined) return
    helper.send('config', await buildConfigPayload())
  }

  const pushDisplay = (): void => {
    if (helper === undefined) return
    const display = tracker.currentDisplay()
    helper.send('state', { state: display.state, bubble: display.bubble, tasks: display.tasks })
  }

  const applySettings = async (): Promise<void> => {
    if (disposed) return
    const s = source()
    if (s.enabled) {
      if (ready !== undefined) await ready
      if (disposed || !source().enabled) return
      startHelper()
      await pushConfig()
    } else {
      clearRestartTimer()
      restartBackoff.reset()
      const currentHelper = helper
      helper = undefined
      if (currentHelper !== undefined) await currentHelper.stop()
    }
  }

  // Runtime writes flow through the settings provider when available so the
  // Web Settings card, the Helper context menu, and persistence all agree.
  const writeSetting = async (patch: Partial<PetSettings>): Promise<void> => {
    if (settingsProvider !== undefined) {
      await settingsProvider.update('desktop-pet', patch)
      return
    }
    fallback = { ...fallback, ...patch }
    await applySettings()
  }

  const processMessage = async (message: CompanionMessage): Promise<void> => {
    switch (message.kind) {
      case MessageKind.READY:
        await pushConfig()
        pushDisplay()
        break
      case MessageKind.SELECT:
        if (typeof message.petId === 'string') {
          if (resolveSelection(packs, message.petId) === undefined) {
            logger.warn(`desktop-pet: unknown pet id "${message.petId}"`)
          }
          await writeSetting({ petId: message.petId })
        }
        break
      case MessageKind.RESIZE:
        if (typeof message.petSize === 'number') {
          await writeSetting({ petSize: message.petSize })
        }
        break
      case MessageKind.HIDE:
        await writeSetting({ enabled: false })
        break
      case MessageKind.MOVE: {
        const position = parsePosition(message.position)
        if (position !== null) {
          const positionMode = message.positionMode === 'pet-anchor' ? 'pet-anchor' : 'panel-origin'
          await stateStore.update({ position, positionMode })
        }
        break
      }
      case MessageKind.ACTIVATE:
        if (typeof message.sessionId === 'string' && message.sessionId !== '') {
          activation.publish(message.sessionId)
          tracker.acknowledge(message.sessionId)
        }
        break
      case MessageKind.CLOSED:
        break
      default:
        break
    }
  }

  const handleMessage = (message: CompanionMessage): void => {
    messageQueue = messageQueue.then(() => processMessage(message)).catch(error => {
      logger.warn(`desktop-pet: failed to process helper message: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  const startHelper = (): void => {
    if (disposed || !source().enabled || helper !== undefined) return
    clearRestartTimer()
    if (!existsSync(HELPER_BINARY)) {
      logger.warn(`desktop-pet: helper binary not found at ${HELPER_BINARY}`)
      return
    }
    restartBackoff.markStarted()
    helper = new HelperProcess({
      binaryPath: HELPER_BINARY,
      onMessage: handleMessage,
      onError: error => logger.warn(`desktop-pet: helper error: ${error.message}`),
      onExit: () => {
        helper = undefined
        if (disposed || !source().enabled) return
        const delay = restartBackoff.recordCrash()
        if (delay === null) {
          logger.error('desktop-pet: helper crashed repeatedly; automatic restart paused until re-enabled')
          return
        }
        logger.warn(`desktop-pet: helper exited unexpectedly; restarting in ${delay}ms`)
        restartTimer = setTimeout(() => {
          restartTimer = undefined
          startHelper()
        }, delay)
        restartTimer.unref()
      },
      onStderr: line => logger.warn(`desktop-pet[helper]: ${line}`),
    })
    helper.start()
  }

  // Install package-owned defaults first, then import any optional local
  // Codex-compatible packs. Existing target packs are preserved by id.
  ready = (async () => {
    await Promise.all(Object.entries(PET_ID_ALIASES).map(([legacyId, replacementId]) => (
      retireBundledAlias(packsDir, legacyId, join(BUNDLED_PETS_DIR, replacementId))
    )))
    const bundled = await syncPacks(BUNDLED_PETS_DIR, packsDir)
    const imported = await syncPacks(config.sourceDir, packsDir, {
      missingSourceIsError: false,
      excludedIds: RETIRED_PET_IDS,
    })
    packs = imported.packs
    if (packs.length === 0) logger.warn('desktop-pet: no valid pet packs found')
    for (const error of bundled.errors) logger.warn(`desktop-pet[bundled]: ${error}`)
    for (const error of imported.errors) logger.warn(`desktop-pet[import]: ${error}`)
    if (source().enabled) startHelper()
  })()

  tracker.start(() => pushDisplay())

  ctx.on('loader/volatile-update', () => { void applySettings() })
  ctx.inject(['settings'], settingsCtx => {
    settingsProvider = settingsCtx.settings
    settingsCtx.effect(() => () => { settingsProvider = undefined })
  })

  // Expose owner-authenticated pet pack routes and the SSE activation stream
  // only when both webServer and DSH connection authentication are available.
  ctx.inject(['webServer', 'connection'], webCtx => {
    registerPetRoutes(webCtx, packsDir, () => packs, activation)
  })

  ctx.effect(() => async () => {
    disposed = true
    clearRestartTimer()
    activation.dispose()
    tracker.dispose()
    const currentHelper = helper
    helper = undefined
    if (ready !== undefined) await ready
    if (currentHelper !== undefined) await currentHelper.stop()
    await messageQueue
  }, 'desktop-pet runtime')
}
