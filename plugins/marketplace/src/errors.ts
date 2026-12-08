/** Stable, browser-safe diagnostics; never include upstream bodies or credentials. */
export type MarketplaceErrorCode =
  | 'source-invalid'
  | 'source-untrusted'
  | 'oauth-unconfigured'
  | 'github-rate-limit'
  | 'github-not-public'
  | 'github-unavailable'

export class MarketplaceError extends Error {
  constructor(readonly code: MarketplaceErrorCode, message: string) {
    super(message)
    this.name = 'MarketplaceError'
  }
}
