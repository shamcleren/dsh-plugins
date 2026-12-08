/**
 * Browser half of the desktop-pet plugin: contributes its own settings card
 * and subscribes to the host's authenticated activation stream to open the
 * chat window a pet task click requested.
 */

import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { PetSettings } from '../config.js'
import { startActivateListener } from './activation.js'
import { DesktopPetCard } from './Card.js'
import { DesktopPetCardController } from './controller.js'
import { en, zh, type LocaleKey } from './locales.js'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Copy owned by the external desktop-pet settings card. */
    'settings.desktop-pet': LocaleKey
  }
}

const LOCALE_NAMESPACE = 'settings.desktop-pet'
const SETTINGS_NAMESPACE = 'desktop-pet'

export const inject = ['slots', 'locale', 'configForms', 'uiWorkspace']

/** Register the desktop-pet card in the generic plugin-settings slot. */
export function apply(ctx: ClientContext): void {
  const scope = ctx.configForms.get<PetSettings>(SETTINGS_NAMESPACE)
  const card = new DesktopPetCardController(scope)
  ctx.effect(
    () => () => card.dispose(),
    'desktop-pet: browser controller',
  )
  ctx.effect(
    () => ctx.locale.register(LOCALE_NAMESPACE, { zh, en }),
    'desktop-pet: browser dictionaries',
  )
  ctx.effect(
    () => startActivateListener({
      onActivate: sessionId => {
        ctx.uiWorkspace.openSession(sessionId as SessionId)
      },
    }),
    'desktop-pet: browser activation stream',
  )
  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
    name: 'plugins.bundle.config',
    key: '@shamcleren/dsh-pet',
    locale: LOCALE_NAMESPACE,
    inject: () => card.inject(),
  }, DesktopPetCard))
}
