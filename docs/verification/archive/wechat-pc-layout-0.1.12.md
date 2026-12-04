# WeChat PC layout — IM 0.1.12

Verified 2026-11-12 on macOS arm64, official DSH `0.2.1-rc.5`, native bundle Node `24.19.0`.

The user's real PC WeChat screenshot showed that the previous Unicode bullets, ideographic indentation and Markdown hard-break spaces were folded into one paragraph with large horizontal gaps. `/workspace` still returned soft-line-separated names and full IDs. Prior source/loopback checks established payload delivery, not native client rendering.

The formatter now retains native Markdown list markers and ASCII nesting instead of synthesizing Unicode bullets/indentation. Prose receives no injected trailing spaces. Table rows become compact native list items with labeled fields separated by semicolons. Fenced/indented code, inline links and original Session text remain intact.

`/session` keeps each title, state and workspace in one native list item, with stable bracketed selection numbers. `/workspace` shows friendly names and current/default marks without ordinary UUID clutter. Full IDs remain available for ambiguous or shortened labels; switching by name, exact ID and `reset` retains its existing behavior.

Passed:

```sh
node node_modules/typescript/bin/tsc -p plugins/im/tsconfig.json --noEmit
node node_modules/vitest/vitest.mjs run --root plugins/im
node scripts/release-plugin.mjs im
node --test scripts/tests/catalog-compatibility.test.mjs
node scripts/smoke-runtime.mjs --desktop-app='dist/DeepSeek Harness.app' --startup-only
git diff --check
```

291 tests across 48 files pass. Regression checks cover no injected padding, preserved code whitespace, native list/table structure, compact workspace display, current/default marks, renames, selection by name/reset, and exact-ID selection among duplicate labels. Existing ownership, stable Session numbers, Unicode and reply observation checks pass.

The packaged native smoke queries real isolated official Workspaces and asserts native list entries without UUIDs; it also verifies renamed workspace labels, Session switching, formatted ordinary replies sent through loopback iLink, typing refresh/cancel, and authenticated Host entry points. These are protocol/Host checks; the revised native PC WeChat appearance still requires user inspection.

Archive: `artifacts/shamcleren-dsh-im-0.1.12.tgz`, 340599 bytes. SHA-256: `f8f1132be34e636d497a9a07146fabbfd1b2a678f1ced0f6167a1e44da811157`.

The existing installation was upgraded through the previously authorized stop/catalog-update/start workflow after both remembered WeChat turns were confirmed idle. Installed IM `0.1.12` manifest, formatter and router match the archive byte for byte; the restarted local Web entry returns the expected unauthenticated `401`.

After the user explicitly authorized one further preview, a single message titled `PC 排版预览` was formatted by the installed `0.1.12` formatter and sent to the verified scanning owner. It contains native nested lists, two compact table records and a workspace-list example clearly marked as synthetic; the message is 229 UTF-16 units. Recipient ownership, credential binding, interaction context/window, budget and pending jobs were checked without exposing credentials. The iLink sender confirmed its receipt; no retry was made. Actual PC appearance remains for the user to inspect.

The user subsequently supplied PC screenshots confirming the nested lists and workspace/session layout, while identifying excessive paragraph spacing. The follow-up [0.1.13 spacing adjustment](wechat-spacing-0.1.13.md) reduces those paragraphs.
