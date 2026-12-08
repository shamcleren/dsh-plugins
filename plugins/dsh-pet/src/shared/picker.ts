/**
 * Shared contract between the host routes (`src/server.ts`) and the browser
 * client (`src/client/`). Kept dependency-free so the client bundle can import
 * it without pulling in node-only host code.
 *
 * All `/desktop-pet/*` routes are owner-authenticated via DSH's host
 * connection admission (`ctx.connection.admit(request)` + `principal.kind ===
 * 'owner'`). Same-origin browser `fetch`, `EventSource`, and CSS image loads
 * automatically send the DSH browser session cookie.
 */

export const PET_PACKS_PATH = '/desktop-pet/packs'
export const PET_SPRITE_PATH = '/desktop-pet/sprite'
export const PET_ID_ALIASES: Readonly<Record<string, string>> = {
  langma: 'xiaobai',
  'langma-no-wave': 'xiaobai-no-wave',
}
export const RETIRED_PET_IDS = Object.freeze(Object.keys(PET_ID_ALIASES))

/** Keep persisted selections working after a bundled pet id is renamed. */
export function canonicalPetId(petId: string): string {
  return PET_ID_ALIASES[petId] ?? petId
}

/**
 * Authenticated Server-Sent Events stream (`GET`) pushing `activate` events
 * immediately to every connected browser tab when a user clicks a task row in
 * the native pet window.
 */
export const PET_EVENTS_PATH = '/desktop-pet/events'

/**
 * Authenticated fallback endpoint (`POST` only) that consumes one pending
 * session activation when SSE is unavailable, returning `200 {"sessionId"}` or
 * `204` when none is pending.
 */
export const PET_ACTIVATE_PATH = '/desktop-pet/activate'

/** One pet row handed to the browser thumbnail picker. */
export interface PetPickerItem {
  id: string
  displayName: string
  version: 1 | 2
  /** Absolute-path URL of the pack's spritesheet, served by the host. */
  spriteUrl: string
  spriteWidth: number
  spriteHeight: number
  cellWidth: number
  cellHeight: number
}
