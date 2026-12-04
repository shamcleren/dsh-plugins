# WeChat long-turn observation — IM 0.1.5

Verified 2026-11-12 with official DSH `0.2.1-rc.5` and the native macOS bundle's Node `v24.19.0`.

The bound WeChat task started at 11:29:38 and completed at 11:48:26. Its installed IM `0.1.4` configuration used `turnTimeoutMs: 300000`. The observer imposed that deadline on the whole turn: after five minutes it abandoned the journal, attempted a recovery notice, and released the typing indicator even while the Host continued executing. This also discarded the path for delivering the eventual final reply. Inspection read event metadata without sending a diagnostic message or interrupting the task.

IM `0.1.5` applies that existing deadline only until the journal associates the prompt with an executing turn. The observer then follows the owned turn until its terminal event, journal failure or plugin disposal. Long model calls, tools and approval waits retain the same renewable typing lease. Other prompts' turns cannot cancel the admission deadline.

Passed:

- All 253 IM tests in 44 files, type checking and release build.
- A simulated 15-minute turn with no intermediate events kept all 181 periodic typing starts and delivered one final reply before cancelling typing.
- A running journal turn survived its admission budget and released its follower, typing loop and timers during unload. Missing admission and unrelated turns still hit the bounded recovery path.
- Catalog identity, compatibility, public assets and archive integrity checks.
- Native bundle smoke with the real official Session journal and packed plugin. Its admission budget is one second; the loopback model gate waits for a second typing start after five seconds. The packed HTTP path observed `[1, 1, 2]` and exactly one final reply, confirming that executing turns survive the old deadline. This smoke does not automate the native WeChat display or use a live account.

Catalog archive SHA-256: `8c319f4764b68bdbbdf8d967c4630e7925e8f70d3b55aab14eebf4b635f387de`.

After confirming the bound task had ended, the previously authorized stop/update/start workflow installed only IM using `dhp --dir dist plugin update im`. The installed observation and projection modules match the catalog archive byte for byte. The native Host reported ready at `2026-11-12T03:53:05Z`; unauthenticated local HTTP returned the expected `401`. This does not reattach the old timed-out observer or resend the completed task's output; that result remains in the DSH session.
