# WeChat Markdown replies — IM 0.1.11

Verified 2026-11-12 on macOS arm64 with official DSH `0.2.1-rc.5`; development Node `26.7.0`, native bundle Node `24.19.0`.

Ordinary assistant replies now adapt common Markdown blocks for narrow WeChat conversations:

- ATX/Setext headings become separate `【标题】` sections.
- Unordered, numbered and task lists use visible markers, explicit numbers and ideographic nesting indentation. This was intended to preserve nesting; the subsequent PC screenshot below showed that this approach was insufficient.
- Tables become separate records containing every column label/value; empty, escaped and extra cells retain their information. Code spans and link destinations are protected when splitting columns.
- Prose gets explicit hard breaks and bounded blank gaps. Fenced/indented code and inline Markdown/links remain literal. Only outgoing assistant presentation changes; original Session text and management command responses remain intact.
- Outbound account text prefers paragraph/line boundaries within 4,000 UTF-16 units and keeps a fenced block together when it fits in one message. Oversized blocks or unbroken lines still split, retaining every character and surrogate pair. Existing durable notification chunk numbering is unchanged.

Passed:

```sh
node node_modules/typescript/bin/tsc -p plugins/im/tsconfig.json --noEmit
node node_modules/vitest/vitest.mjs run --root plugins/im
node scripts/release-plugin.mjs im
node --test scripts/tests/catalog-compatibility.test.mjs
node scripts/smoke-runtime.mjs --desktop-app='dist/DeepSeek Harness.app' --startup-only
git diff --check
```

288 tests across 48 files pass. New cases cover block formatting, table field preservation, escaped pipes, links/code, nested/task lists, fenced/indented/unfinished code, Unicode and message boundaries. Four loopback HTTP cases verify that both snapshot and live journal replies send the adapted text while the underlying event still contains its original Markdown.

The native packaged smoke uses real isolated official Sessions and Workspaces. The packed router converts a heading/list/table reply before the actual loopback iLink send; a single final delivery, typing refresh/cancel, management formatting, workspace labels and session switching still pass. Catalog identity, source digest, dependencies, exports, compatibility, size and SHA-256 checks pass.

Archive: `artifacts/shamcleren-dsh-im-0.1.11.tgz`, 340324 bytes. SHA-256: `b9afd44ad2942055a5ae3a46c4b9a3d8b6b5c82f3ad6cb380c552728c26dfddc`.

Implementation verification used isolated/loopback resources; native WeChat rendering was not automated. Unrecognized syntax stays text; this adapter is not a complete Markdown-to-HTML renderer.

The previously authorized stop/catalog-update/start workflow upgraded the existing installation from IM `0.1.9` to `0.1.11`, after metadata confirmed that both remembered WeChat turns had ended. The installed manifest, formatter, account and router match the archive byte for byte. The restarted launcher log updated at `2026-11-12T09:27:27Z`; unauthenticated local HTTP returned the expected `401`.

The user subsequently explicitly requested a real preview on their own WeChat. One message titled `微信排版测试` was formatted with the installed formatter and sent to the verified scanning owner through the installed iLink sender, using the current interaction context. It includes three list levels, numbered/checked items and three example table records; the resulting message is 289 UTF-16 units. Owner identity, credential binding, interaction window, send budget and absence of queued notifications were checked without exposing secrets. The sender confirmed the receipt; no retry was made. Actual client appearance remains for the user to inspect.

The user then supplied a PC WeChat screenshot: soft/hard line breaks were folded within paragraphs and ideographic indentation produced horizontal gaps. This disproved the intended layout despite the passing payload tests. See [the 0.1.12 correction](wechat-pc-layout-0.1.12.md).
