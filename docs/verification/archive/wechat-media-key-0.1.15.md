# WeChat outbound media key · 0.1.15

## Evidence and correction

The image routing correction in 0.1.14 was insufficient: the user reported that the delivered image still did not display. Successful iLink acceptance had not established client visibility.

Tencent's pinned reference (`874637a0dbc24050f72d1385add4fc6170a2d726`, `src/cdn/upload.ts` and `src/messaging/send.ts`) carries a 32-character hexadecimal AES key between upload and send, then base64-encodes that **text** for image, video and file messages. This plugin instead base64-encoded the 16 raw bytes. Its earlier tests mirrored that incorrect outbound assumption. Tolerant inbound decoding of both representations does not establish the outbound client contract.

Changed the shared outbound `uploadMedia` encoding to `base64(utf8(hex(key)))`, retaining the actual AES-128-ECB key and encryption. Image `mid_size` and video `video_size` remain ciphertext lengths; file `len` remains plaintext length.

## Verification

- Changed protocol assertions first: old implementation failed two tests.
- After correction: full IM test suite and typecheck passed.
- Added fixed-input, mocked end-to-end account tests for image/video/file key encoding, decryptability, correct length fields and exact request count.
- Repeated these checks against the installed JavaScript for all three media types.
- Built and installed local catalog version 0.1.15, then restarted using the native controller; Host ready and local unauthenticated HTTP 401 as expected.
- Tarball SHA-256: `d961601db5a884a4b041aa3c2397b0668eba46ded0e059ae78dae694c3c49177`.
- Attempted extra pre-send CDN readback. Upload succeeded, but the CDN GET returned 400; the diagnostic wrapper stopped before sending a message. This does not establish a new plugin defect, since its URL construction matches the reference and pre-send readback is not the normal sender flow.
- Subsequently followed the normal Tencent send flow with the authorized itinerary image once: upload reservation, CDN upload and send all returned HTTP 200; iLink returned a message ID. No uncertain-send retry occurred.

## Remaining acceptance check

The user confirmed the latest image works ("搞定了") on 2026-11-14. The platform receipt proves acceptance, not display. Client visibility is established by that user confirmation, not solely by the receipt. No public publication or Git commit/push performed.
