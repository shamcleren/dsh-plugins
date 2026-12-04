# WeChat reply formatting — IM 0.1.9

Verified 2026-11-12 on macOS arm64 against official DSH `0.2.1-rc.5` and the native bundle's Node `v24.19.0`.

`/help` now groups commands with actual list markers, keeping commands distinct when a client folds ordinary paragraph newlines. The shared command guide also retains the correct platform-specific capabilities. `/session` shows a separate block for each title and its workspace, with explicit hard breaks, current/running marks, and stable bracketed numbers that cannot be renumbered as Markdown lists. A pagination hint appears only when there are multiple pages. Titles omit the redundant `【微信】` prefix only in these replies; canonical Host metadata, ownership and selection semantics remain intact. Long display labels end with an ellipsis at a whole Unicode code point.

Passed:

- IM type checking and release build.
- 266 tests in 47 files, including session ownership, stable numbers, pagination, metadata renames after restart, concurrent current/running marks, Unicode labels, and command access when model-session creation is unavailable. Both adapter router suites pass.
- Catalog source digest, package identity, compatibility, dependencies, exports, archive size and SHA-256 verification.
- Packaged native startup smoke: the actual catalog router reads the official Session journal, delivers a single final reply, refreshes/cancels typing, and lists/switches real isolated Workspace Sessions. It asserts the new help grouping, title/workspace line breaks, hidden display prefix and live workspace rename. Authentication and origin guards pass.

The loopback protocol and isolated official Host checks do not use a live WeChat account or automate native WeChat rendering. No diagnostic chat message was sent.

Archive: `artifacts/shamcleren-dsh-im-0.1.9.tgz`, 336882 bytes. SHA-256: `298b3a99b6396f608b4515e6d2ffdb2cf255d6127edb2997989330df1c0fee1c`.

After checking that both remembered WeChat Sessions had ended their turns, the previously authorized catalog stop/update/start workflow upgraded the existing installation from IM `0.1.8` to `0.1.9`.
