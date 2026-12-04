# WeChat presented images · 0.1.14

## Scope

- `deliverables/presented` and file attachments containing JPEG, PNG, GIF or WebP bytes use the native image path instead of generic file messages. Signature detection avoids trusting the file extension.
- Preserve existing video and other-file delivery paths.
- Media failures carry sanitized `read`, `upload` or `send` stages and allowlisted categories. No raw error bodies, local paths, tokens or CDN URLs are logged by this path.
- Image upload uses account cancellation and the configured size limit.

## Verification · 2026-11-14

- IM suite: 49 files / 307 tests passed; TypeScript check passed.
- Regression coverage: presented JPEG routes to `sendImage`, read errors are sanitized and reported, common raster signatures, upload/send failure stages, no retry after failed media sends.
- Local catalog tarball: `artifacts/shamcleren-dsh-im-0.1.14.tgz`.
- SHA-256: `ca04016797e666435bdae590c2bec4f18ded5941fd94def8ae338cfd0d6f795e`.
- Official native bundle smoke passed in an isolated temporary profile: Node v24.19.0, DSH 0.2.1-rc.5; packaged IM journal/reply/session switching and catalog peer checks passed.
- Installed using `dhp --dir dist plugin update im`, not a source installation. Installed router/account/media-delivery code hashes matched the build.
- After the previous WeChat turn ended, requested restart through the native controller. Host became ready with a new PID; unauthenticated local HTTP correctly returned 401.
- After explicit user authorization, sent the requested itinerary JPEG once using the installed image delivery implementation to the original bound WeChat peer. Upload URL, CDN upload and message send each returned HTTP 200. iLink returned a message ID. No automatic retry or duplicate send occurred.

## Limits

- iLink acceptance is not proof that the user's WeChat client displayed the image; awaiting user confirmation.
- The live send exercised the installed media transport. The presented-file routing itself was verified by regression tests, not by injecting a new user turn into the production session.
- Previous generic file-card invisibility cannot be conclusively reconstructed from the old logs.
- No public package publication, Git commit or push. Preexisting unrelated working-tree changes preserved.

## Build note

pnpm 11 attempted an automatic workspace dependency reinstall when invoked by the packaging script. The noninteractive attempt aborted before purging dependencies. Built using the existing tested dependencies with `pnpm_config_verify_deps_before_run=false` scoped only to that command; no persistent pnpm setting was changed.
