# WeChat workspace labels — IM 0.1.8

Verified 2026-11-12 against official DSH `0.2.1-rc.5` and the native macOS bundle's Node `v24.19.0`.

The `/session` list and selection confirmation prefix each title with its current workspace name, for example `1. [项目 Alpha] 【微信】修复登录`. The Host metadata wrapper resolves membership and names through the public Workspace registry; title and workspace changes appear on the next query. Ungrouped sessions show `[未分组]`. Display labels normalize whitespace and bound Unicode code points. Stable selection numbers, account/peer ownership and archived-session filtering continue to apply.

Typing investigation: the inspected turn ran from 14:17:56 to 14:21:21 and completed, below the old five-minute deadline. A read-only `getconfig` request returned HTTP `200`, `ret: 0` and a nonempty typing ticket; no credentials or ticket were printed. The user clarified that the header disappeared after changing chats and returned after waiting. This is consistent with a client display reset followed by the existing five-second renewal. It does not independently establish a WeChat client defect or prove continuous native UI display. No diagnostic chat message was sent.

Passed:

- 265 IM tests across 47 files, type checking and release build.
- Metadata filtering with workspace names, multiple workspaces in one peer list, current-session labels, selection confirmation, workspace rename visibility after reopening, and ungrouped fallback.
- Catalog package identity, compatibility, source digest, public assets, size and SHA-256 checks.
- Packaged native smoke with two real official Workspaces and their attached Sessions. The packed router reads both labels, observes a public workspace rename, switches back and reopens the durable binding store. The official Session journal, single final reply and actual loopback typing sequence `[1, 1, 2]` also pass. The smoke uses isolated state without a live account or native WeChat UI automation.

Archive SHA-256: `c1e0c5e6807be867e9c19cc65eb8b9dfdae6044b4273ce31d548f641efb8fc88`.

The authorized single-plugin update installed IM `0.1.8` after all known WeChat turns had completed. Installed routing and Host metadata modules match the archive byte for byte. The native Host reported ready at `2026-11-12T06:36:14Z`; unauthenticated local HTTP returned the expected `401`.
