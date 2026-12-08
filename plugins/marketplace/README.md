# DSH Plugin Marketplace

`@shamcleren/dsh-plugin-marketplace` is an external bundle for a trusted single-source DeepSeek Harness Marketplace. It adds its own Host service and bundle configuration page using upstream profile and UI extension points. It does not modify the DSH checkout or require private Marketplace packages in the Host.

## Install

For a new installation, use the [repository bootstrap](../../README.md) with `make init MARKETPLACE=1`. For an existing installation, add the Marketplace tarball from this same repository; see the [plugin management guide](../../docs/plugin-management.md). The default bootstrap does not add this bundle. Other plugins can be installed through **Remote Market** or directly from local tarballs/built source directories without installing or authorizing this market. The canonical source is `plugins/marketplace`; no separate GitHub checkout is required.

The tested runtime is the official DeepSeek Harness `0.2.1-rc.5` npm distribution. Newer upstream releases require compatibility testing before updating this pin. Catalog compatibility uses the installed DSH version, not this plugin's version.

## Behavior

The Host accepts one configured public GitHub repository (default: `https://github.com/shamcleren/dsh-plugins`) or an optional explicitly configured self-hosted GitLab / enterprise Git origin and ref, validates the catalog, verifies artifact byte length and SHA-256, rejects packages outside the catalog, serializes its operations, and uses the official current-profile plugin manager for installation, activation and removal. The Host retains package-script approval, compatibility checks, file locking and rollback ownership; the market never grants script or version exemptions.

The active `profileContext` supplies the actual directory and installation anchor. Web and official Desktop use their own Host package manager, including the Desktop-bundled Electron/pnpm invocation. The legacy `profile` setting is accepted for importing old configuration but never selects another profile. Missing Host services leave the plugin unactivated; no directory or executable is guessed. Update counts include newer compatible releases, never an older remote release than the locally installed version. The local catalog cache is scoped to the trusted source, running DSH version, and installed profile package versions. A runtime or plugin update automatically refetches the catalog on its next use; unchanged installations reuse the cache until Refresh catalog is selected.

The browser UI is rendered on **Plugins → this installed bundle** through the public `plugins.bundle.config` slot without replacing the upstream plugin UI or relying on legacy Settings plugin tabs. Source configuration and OAuth authorization are optional: new installations default to the public `shamcleren/dsh-plugins` GitHub source with no authorization required, and switching to a self-hosted GitLab source requires explicit Host configuration.

The browser UI provides source status, a single repository URL and optional OAuth sign-in, catalog refresh, search, compatibility and update filters, installed and update counts, per-plugin progress, inline two-step uninstall confirmation (compatible with Web, Electron Desktop, and macOS WKWebView), upgrade instructions for installed packages, and a restart prompt when a change requires it.

The bundle inserts `trusted-marketplace`. Its `./client` export renders via `plugins.bundle.config` and calls `/trusted-marketplace` RPC with validated, allowlisted operations protected by `ctx.connection.admit(request)` and `owner` principal enforcement. No private `remote.marketplace` or generated Typert descriptor is required. Configuration is stored under `trusted-marketplace`. Public catalogs such as `dshmarket` remain independent plugins.

Installed packages are upgraded outside the running Host: exit DSH, run `dhp update` for a repository-managed installation, then reopen. Custom installation directories require the same `--dir`. Other installations follow their own upgrade instructions. DSH 0.2.1 refuses `installBundle` replacement with HMR and exposes no general update method; the market returns `update-offline` without downloading or replacing an installed package. It does not uninstall packages as an update workaround.

## Source connection

Enter one repository home URL. The default is `https://github.com/shamcleren/dsh-plugins`.

### Public GitHub (default)

`https://github.com/owner/repo` is read as a public repository without OAuth or any credentials. If unauthenticated REST requests are rate limited, the plugin verifies the catalog through GitHub's raw `HEAD` content and reads files from the same public host. `HEAD` follows the default branch. Downloads retain byte caps and catalog artifact size/SHA-256 verification. A `.git` suffix is accepted. Unconfigured origins, file paths, and private GitHub repositories are rejected. Redirects may stay only on `api.github.com`, `raw.githubusercontent.com`, and `objects.githubusercontent.com` (plus `github.com` and `release-assets.githubusercontent.com` for same-repository release assets).

### Optional Self-Hosted GitLab / Enterprise Git OAuth

Connecting to a self-hosted GitLab-compatible server requires explicitly configuring **both** settings in this plugin's Host configuration:

- `gitlabBaseUrl` (or legacy `gongfengBaseUrl`): the trusted HTTPS origin of your self-hosted GitLab server (no default origin is built in). Existing non-GitHub `baseUrl` settings supply that trusted origin on upgrade; switching to GitHub retains it for later reconnection.
- `oauthClientId`: the public OAuth application ID registered on that server for PKCE with the loopback callback `http://127.0.0.1:3080/oauth/gongfeng/callback` (no default client ID is built in).

If either the trusted HTTPS origin or `oauthClientId` is missing, connecting returns a localized `source-untrusted` or `oauth-unconfigured` error without contacting any external server.

When DSH runs on another port or bind address, a temporary loopback listener binds strictly to `127.0.0.1:3080` only during authorization, then releases it on completion, timeout, or unload. If another process owns port 3080, login fails with an actionable message; it never terminates or redirects through that process. When the Host itself serves port 3080, `/oauth/gongfeng/callback` remains restricted to `127.0.0.1` loopback requests.

There is no Private Token login, client-supplied application-ID field, or branch field in the browser form. Existing OAuth credentials are reused; installations previously using Private Token must authorize through OAuth. Saving another repository reuses the authorization and resolves that repository's default branch. Failed project access does not replace the previous source. Use **Authorize again** if authorization expires. If the browser blocks the popup, use **Open authorization page** while the connection is pending.

## Security

- This package does not aggregate public registries and does not install arbitrary npm packages.
- Every `/trusted-marketplace/*` HTTP RPC request must pass `ctx.connection.admit(request)` and carry an `owner` principal; non-owner peers receive HTTP `403 { "error": "forbidden" }`, and unexpected server errors return a generic HTTP `500` without leaking internals. This works across loopback (`127.0.0.1`, `localhost`, `::1`) and authenticated remote deployments alike.
- OAuth callbacks remain strictly restricted to `127.0.0.1`.
- A configured GitHub repository must be public; its catalog artifacts are still checked by size and SHA-256. Self-hosted GitLab OAuth credentials remain in the Harness credential service, are never returned to the browser, and are never sent to GitHub. Installation scripts stay disabled. A catalog entry is not a general trust assertion: the configured repository owner remains responsible for reviewing every published artifact.

## Model Experience

The plugin adds no model-facing prompt sections or tools. It changes the Host composition through human-operated settings, and installed plugins own any later model-visible behavior.

## Known Limitations and Deferred Work

- This repository owns the trusted-source implementation and its security updates; it is not an upstream built-in Marketplace package.
- Only one trusted repository is active at a time. Public catalog aggregation belongs in a separate plugin such as `dshmarket`.
- The official manager reports whether a change is applied live or needs a restart. The UI only requests restart when required. The native restart button is available only with the existing custom-shell bridge; official Desktop users can quit and reopen the App when required.

## Verification

`pnpm check` runs Host and browser type checks, tests for catalog validation, repository responses, OAuth state and refresh behavior, command bounds, cache integrity, view filters, owner-only HTTP RPC security, inline uninstall confirmation, and RPC validation, then builds both artifacts without shipping `.map` source maps. Integration verification installs the tarball into an isolated official Web profile and checks that the bundle page reads its installed package list. Live self-hosted GitLab authorization and private artifact installation require an authorized account and configured `gitlabBaseUrl` + `oauthClientId`.

Invalid RPC requests return `bad-request` with structured validation issues, including an empty issue list for unknown operations. Unsupported sources (`source-untrusted`), unconfigured self-hosted OAuth (`oauth-unconfigured`), inaccessible public files, network failures and GitHub rate limits have stable codes and localized repair instructions; unrecognized internal failures retain a generic message without exposing credential values.

The release smoke accepts `--desktop-app=/path/to/DeepSeek Harness.app`. For the native macOS shell it runs the App's bundled Node and official DSH runtime in an isolated Web profile; for the official Electron Desktop it uses the Desktop Host entry and profile. This does not automate the native window. Its marketplace check verifies the active installed list and performs real package operations from a local verified artifact. No real repository credentials or user profiles are used.

Host RPC checks and TypeScript compilation alone do not establish that a browser contribution is visible; verify the rendered `plugins.bundle.config` bundle page after runtime upgrades. Removing a direct dependency uses the active Host profile inventory and the native Plugin Manager; it does not require a working catalog or the package to remain listed. The installed tab also exposes removal for packages absent from the current source.
