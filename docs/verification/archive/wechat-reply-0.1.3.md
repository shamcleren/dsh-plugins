# WeChat send acknowledgement — IM 0.1.3

Date: 2026-11-12. Target: official DSH `0.2.1-rc.5`, native macOS bundle's Node `v24.19.0`.

## Confirmed cause

The reported conversation completed in DSH, but the thinking notice was its only outbound send attempt. With the user's explicit authorization, one diagnostic message was sent to the scanning owner using the existing account and peer context. iLink returned HTTP 200 with a JSON object containing only `message_id`; neither `ret` nor `errcode` was present. Version 0.1.2 classified that receipt as `uncertain` despite its server-assigned identity.

The router awaited the thinking notice before observing completion. Its rejected acknowledgement therefore ended the reply task and prevented a final send. Management commands also rejected after sending their acknowledgements, allowing the inbound retry loop to repeat them. The prior journal-only regression did not cover this response shape.

## Change

- Accept a positive, losslessly parsed `message_id` when zero-valued status fields are omitted. Explicit nonzero `ret` or `errcode` still fails, even when a message identity is present. Empty or malformed receipts remain uncertain.
- Continue observing and sending the final reply when the thinking notice fails. Do not retry an uncertain notice.
- Exercise both the thinking notice and final reply through the packed HTTP sender with the observed acknowledgement shape in the isolated Host smoke.

The [Tencent reference sender](https://github.com/Tencent/openclaw-weixin/blob/main/src/api/api.ts) likewise treats `ret` as optional and rejects nonzero values. The fix retains stricter confirmation for empty response objects.

## Verification

- IM tests: 243 passed across 43 files; type checking and the release build passed.
- Catalog integrity, identity, contents, compatibility, source digest, size and SHA-256 passed for 0.1.3.
- Tests cover numeric/string uint64 acknowledgements, explicit errors overriding identities, uncertain malformed receipts, thinking-send failure, and complete two-message delivery through a local HTTP server.
- `node scripts/smoke-runtime.mjs --desktop-app='dist/DeepSeek Harness.app' --startup-only` passed using the packed 0.1.3 sender and real official Session journal. Both outgoing fixture messages received a `message_id`-only HTTP acknowledgement. Native window and external model inference were not automated.

Account identifiers, message identities, credentials, context tokens and response bodies were not saved in this record. The real diagnostic sent exactly one authorized message; fixture sends use only loopback and fake credentials.

After explicit update/restart authorization, the installed IM was upgraded to 0.1.3 using `dhp update` and the macOS App restarted. A fresh inbound message at 10:47:57 completed at 10:48:01 with two outbound attempts. The user subsequently confirmed that WeChat replies were working. This confirms the installed-plugin round trip; it does not claim every media or proactive-notification path was exercised.
