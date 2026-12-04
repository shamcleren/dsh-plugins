# WeChat typing feedback — IM 0.1.4

Verified 2026-11-12 against official DSH `0.2.1-rc.5` and the native macOS bundle's Node `v24.19.0`.

The personal WeChat router sends no preliminary thinking message. While a reply is pending, one account-and-peer indicator starts immediately and renews five seconds after each completed update. Concurrent turns share ownership; only the last owner cancels. Incoming messages refresh the peer's context, and a retiring owner's cancel finishes before a new owner starts another indicator.

Completion, error, timeout and unload abort and join refresh work, then attempt a bounded terminal cancel. Typing cancellation remains available while account shutdown aborts polling. Indicator failures do not stop final reply delivery. `sendTyping: false` suppresses the indicator; old `thinkingText` settings are retained for configuration compatibility and no longer produce chat messages. The WeCom stream behavior is unchanged.

Passed:

- 251 IM tests across 44 files, Host/Client type checks and the release build.
- Regression coverage for a long turn with no filler message, periodic renewal, shared ownership, non-overlapping requests, cancel/start ordering, disposal, disabled indicators, and cancellation during ticket retrieval or account shutdown.
- Catalog package identity, compatibility, contents, source digest, size and SHA-256 checks.
- Native-bundle startup smoke using the packed sender and real official Session journal. A loopback iLink fixture withheld model completion until it received the second typing update. The observed sequence was `[1, 1, 2]` and exactly one final message; its receipt contained only `message_id`. The test uses state synchronization rather than a fixed sleep.

No live WeChat message was sent during this verification, and the native client display was not automated. Display continuity depends on successful iLink requests and the WeChat client; the plugin renews the indicator for the lifetime of its reply observation and delivery.

## Existing installation

The previously authorized stop/update/start workflow installed IM `0.1.4`; marketplace remains `0.4.14`. The latest bound WeChat turn had completed before the stop. The installed typing module matches the catalog archive byte for byte; archive SHA-256 is `484031f5c9883dee1c2aaf0e5431c51213499b610d9a964e4d2f0260fc80d881`. The native launcher reported Host ready at `2026-11-12T03:18:43Z`, and unauthenticated local HTTP returned the expected `401`. The updater preserved settings, credentials and profile plugins.
