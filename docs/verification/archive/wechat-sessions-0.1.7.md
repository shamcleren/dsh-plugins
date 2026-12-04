# WeChat session selection — IM 0.1.7

Verified 2026-11-12 with official DSH `0.2.1-rc.5` and the native macOS bundle's Node `v24.19.0`.

`/session` lists this account/peer's remembered sessions with current Host titles, stable numbers, current-session marks and execution state. `/session <number-or-id>` selects an existing owned session without starting a model turn or cancelling another task. `/session list <page>` pages through 20 rows. `/new`, workspace changes and preset changes retain their previous session; ordinary input records its routing identity too.

The existing v1 binding format gains an additive `histories` field. Old files retain their current binding as the initial history. A serialized atomic write commits the active binding and history together before publishing either in memory; failures leave the previous state intact. Stored conversation keys remain hashes and files use mode `0600`. Unrecorded old sessions are not inferred from shared workspaces. Titles remain canonical Host projections rather than duplicate local caches; archived/deleted sessions cannot be selected.

Passed:

- 265 IM tests across 47 files, type checking and release build.
- Restart restoration, title changes, create/switch/continue routing, stable selection numbers, pagination, no model creation for list/switch, admin restrictions, peer isolation, unavailable sessions, concurrent writes, malformed persistence and write-failure recovery.
- Catalog compatibility, package identity, source digest, public assets, size and SHA-256 checks.
- Native bundle smoke: the packed router reads titles from two real official Sessions through `sessionController.list`, switches back and reopens its durable binding store. The fixture uses the public title service and awaited Session flush checkpoints without activating a model Agent. The existing long-turn journal recovery and actual loopback iLink typing sequence `[1, 1, 2]` also pass. No live account or WeChat UI was used.

The public Host roster includes archived sessions. The channel additionally filters `workspaceRegistry.archivedSessionIds` before returning metadata, and the regression fixture includes a requested archived row to exercise that boundary.

The existing installation now runs IM `0.1.7` after the authorized single-plugin update and restart. Current and remembered WeChat tasks were checked before stopping. Installed routing, binding and Host metadata modules match the catalog archive byte for byte; SHA-256 is `e0639915d43352ea9eca5e1eeccf1c5dc9d7ba79fc1dd50ae11aa3b2dfd6bc13`. The native Host reported ready at `2026-11-12T04:15:00Z`, and unauthenticated local HTTP returned the expected `401`.

## Multiple bots on one WeChat account

Research on 2026-11-12: [Tencent Cloud's official channel guide](https://intl.cloud.tencent.com/zh/document/product/1254/81684) says one WeChat account binds one workbench and a new connection invalidates the previous one. [Alibaba Cloud's official iLink integration guide](https://help.aliyun.com/zh/jvs/wechat-access) likewise documents mutually exclusive ClawBot bindings as a channel limitation. [Tencent's plugin documentation](https://github.com/Tencent/openclaw-weixin/blob/main/README.zh_CN.md) supports multiple different WeChat accounts on one Gateway; that does not establish multiple independent bots on one WeChat account. No registration or rebind was attempted.
