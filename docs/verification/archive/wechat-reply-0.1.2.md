# WeChat reply recovery — IM 0.1.2

Date: 2026-11-12. Target: official DSH `0.2.1-rc.5`, native macOS bundle's Node `v24.19.0`.

## Behavior

The personal WeChat router follows the public Session controller journal from its pre-admission sequence. It backfills a truncated opening snapshot through fixed-cut history pages, then consumes ordered live events. Sequence deduplication prevents overlapping snapshot/live records from producing duplicate replies. Alternate transports without a journal follower retain their existing mux subscription.

Failure, premature stream closure or observation timeout produces a safe notice directing the peer to the DSH conversation. Completion, timeout and disposal cancel and join the follower. This does not cancel the underlying model task.

## Passed

- `pnpm --dir plugins/im test`: 225 tests across 43 files, including snapshot recovery without channel mux events, live journal delivery through a local iLink HTTP fixture, history backfill, duplicate suppression, observation failure/timeout, and caller/plugin cancellation.
- `pnpm --dir plugins/im typecheck` and the release build.
- `node --test scripts/tests/smoke-target.test.mjs scripts/tests/catalog-compatibility.test.mjs`: five checks covering bundle selection and catalog identity, compatibility, contents, size, SHA-256 and source digest.
- `node scripts/smoke-runtime.mjs --desktop-app='dist/DeepSeek Harness.app' --startup-only`: installed the catalog tarball into a temporary profile and returned a completed reply through the real official Session journal with channel mux notifications excluded. Only model execution and the outbound sink were replaced by fixtures. Authenticated Web/RPC startup and both IM adapters also passed.

The smoke test uses an isolated `HOME`/`DSH_HOME`, fixture messages and no live account. It does not automate the native window or establish a real WeChat/model round trip. No existing installation, credentials, bindings or sessions were changed. The package and catalog are prepared locally; publishing Git changes and updating a user's installation are separate actions.
