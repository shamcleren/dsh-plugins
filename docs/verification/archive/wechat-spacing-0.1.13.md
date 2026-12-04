# WeChat paragraph spacing — IM 0.1.13

Verified 2026-11-12 on macOS arm64, official DSH `0.2.1-rc.5`, native bundle Node `24.19.0`.

The user's latest PC screenshots confirm that native nested lists and compact workspace/session entries display correctly, while titles, prose and list boundaries still occupy too many separate paragraphs.

The formatter now joins a section label to its first prose line, removes redundant blanks before compatible native lists and between list items, and keeps distinct prose paragraphs separate. Literal code, its internal whitespace, and the separation required for non-1 ordered-list starts are retained. Whitespace-only assistant text uses the existing image/file/fallback response rather than becoming an empty outgoing reply.

`/workspace` and `/session` combine status and navigation in the summary before the existing list. They do not add separate label/footer paragraphs. Workspace name/ID/reset selection, Session numbering and ownership are unchanged.

This reduces message paragraphs; it does not control the native WeChat client's font size or base line height.

Passed:

- Type checking and release build.
- 294 tests across 48 files, including section/prose compaction, tight lists, code whitespace, non-1 ordered lists, compact management summaries, whitespace-only image replies, and all prior routing/ownership/Unicode checks.
- Catalog identity, source digest, dependencies/exports, compatibility, archive size and SHA-256 checks.
- Packaged native startup: compact ordinary output travels through actual loopback iLink sends, official journal following and typing refresh/cancel still work, and real isolated Workspace/Session listing/switching passes. Authenticated Host entry points and origin guards pass.

Archive: `artifacts/shamcleren-dsh-im-0.1.13.tgz`, 341209 bytes. SHA-256: `2a6bf2426af1aa5677362c49d1fb7fe460b9519589d1dd1277a0522b3a1507e2`.

Native PC appearance remains for user confirmation.

The existing installation was upgraded from IM `0.1.12` to `0.1.13` through the previously authorized stop/catalog-update/start workflow after both remembered WeChat turns were confirmed idle. The installed manifest, formatter and router match the archive byte for byte, and the restarted local Web entry returns the expected unauthenticated `401`.

The user then explicitly requested another real preview. One message titled `新版间距预览` was formatted with the installed `0.1.13` formatter and sent to the verified scanning owner. It includes the merged title/description, nested lists, compact table rows and a synthetic workspace summary; the single message is 242 UTF-16 units. Ownership, credential binding, current interaction context/window, budget and absence of queued notifications were checked without exposing secrets. The installed iLink sender confirmed the receipt; no retry was made.
