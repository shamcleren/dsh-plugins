import type { AgentState } from '../agent-contract.js'
import type { AgentTranslate } from '../agent-locales.js'

export function QuickLogin({ state, disabled, pendingRef, onSelect, t }: {
  state: AgentState
  disabled: boolean
  pendingRef: string | undefined
  onSelect: (ref: string) => void
  t: AgentTranslate
}) {
  const handoff = state.loginHandoff
  if (!handoff?.actions.length) return null
  return <div className="lw-login-card" role="region" aria-label={t('quickLoginTitle')}>
    <div className="lw-login-head">
      <strong>{handoff.title || t('quickLoginTitle')}</strong>
      <span className="lw-caption">{t(!pendingRef && state.operation === 'login-verification' ? 'loginVerificationHelp' : 'quickLoginHelp')}</span>
    </div>
    <div className="lw-login-actions">
      {handoff.actions.map(action => <button
        key={action.ref}
        type="button"
        className={action.primary ? 'lw-approve' : ''}
        disabled={disabled}
        onClick={() => onSelect(action.ref)}
      >{pendingRef === action.ref ? t('signingIn') : action.label}</button>)}
    </div>
  </div>
}
