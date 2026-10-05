# Course attachment integration boundary

## Course-private mode (2026-10-05)

The course module now uses its own production attachment adapter and authenticated binary upload endpoint, within the existing iWiki Express service and SQLite database. It does not depend on changes to the shared upload API. This is a bounded replacement for the earlier blocked shared-attachment integration, not a platform-wide attachment migration.

| Concern | Implemented course-private behavior | Evidence / remaining boundary |
| --- | --- | --- |
| D01: original attachment access | Private directory outside both shared uploads and the configured web-static root; trusted resource/document binding; native library/document ACL checked on each original/ZIP request and again before delivery | Real HTTP tests use production `index.ts`, native authentication, actual SQLite and file bytes. Unauthorized, revoked, removed, disabled, traversal/symlink and legacy-static cases are covered. A deployed release still needs acceptance. |
| D02: uploader ownership | Upload provenance records the authenticated uploader, course, original name, content type, actual byte size and SHA-256. Registration/replacement verifies the same uploader and course against that server record | A client's filename, claimed identity, or legacy public URL is insufficient. A maintainer replacing a file uploads their own new private original; original contribution attribution remains unchanged. |
| D02: upload frequency | All course-original uploads and replacements use the one course endpoint. Five admitted uploads/user/60 seconds, durably counted before reading bytes; failed/aborted admitted attempts count too | This does **not** change or certify frequency limits for shared `/uploads/file`, image, HTML, Office conversion, editor uploads or other platform entry points. |
| Upload resource limits | 50 MiB maximum; streamed writes, one upload/user and two simultaneous uploads/process/private root; 120-second transfer deadline | In-process concurrency is not a claim of cross-replica coordination. Existing ZIP resource-budget acceptance remains separate. |

`POST /api/course-resources/courses/:courseId/uploads` receives a binary body and `X-Filename` (URI-encoded original name), with the existing Bearer authentication. It returns `{ filename, name, type, size }`, with no public URL. The course client forwards only `filename`, `originalName` and `mime` into the existing registration/replacement request. The server verifies those values against stored provenance. The shared upload request and response are unchanged.

`course_resources` supplies the server-created resource/document/file binding. `resolveAuthorized` independently checks current native access, the private upload record, course/size/metadata binding, safe file path, regular-file identity and SHA-256. The existing downloader retains its final authorization/version recheck, non-symlink file handles, private/no-store response, original filename generation and whole-batch ZIP failure behavior.

## Storage and configuration

- Default: `course-uploads` next to the active SQLite database, normally `IWIKI_DATA_DIR/course-uploads`
- Optional override: `IWIKI_COURSE_UPLOAD_DIR`; an empty value uses the default
- The private root must be separate from `IWIKI_UPLOAD_DIR` and the Express `STATIC_DIR`. Symlinked/overlapping roots fail closed
- Existing Docker `./data:/app/data` persistence includes the default private directory. No new secret, OAuth application, storage service, or shared-upload API change is required
- Back up SQLite and private originals together. Configuring a different directory does not migrate existing originals
- Invalid/unavailable private storage leaves the host running and course file operations blocked. Library metadata does not create a readiness override
- Schema migration adds `course_uploads` and `course_upload_attempts` to the previous nine course tables; it creates no library, course or space and imports no legacy uploads
- A platform administrator still configures approved existing root/grade spaces via the existing library endpoint. First `expectedVersion=0`; later updates use the current CAS version. `enabled` is off by default. `attachmentMode=verified` is accepted only when the production private adapter initialized successfully

Files interrupted during an ordinary failed, rejected or aborted upload are removed before reporting the outcome. Startup removes only module-shaped `.partial` files older than 15 minutes, preserving active same-process parts, complete originals and unknown files. An unregistered complete original (for example after a crash between file publication and SQLite commit, or an abandoned successful upload) is private and inaccessible through resource routes; it is retained rather than automatically deleting potentially useful bytes. Operators should include disk usage in routine monitoring. Removing resource metadata never deletes originals.

## Shared-platform boundary

Legacy `/api/uploads/files/*` URLs remain governed by the original platform behavior. They are neither imported into the private course store nor accepted as course upload provenance. Native document-body editing and ordinary editor attachments also keep existing behavior; the private guarantee applies to the registered course original and its replacement, not every attachment a user independently inserts into an ordinary body.

Master `bc22d1a` / !72 adds an AI image resolver that reads the shared upload directory. New course originals are outside that directory and do not receive its public path shape. Integration with the final master/visual tree must preserve this isolation and verify it again. This implementation does not claim to remediate historical public URLs or all platform-side readers.

## Verification and outstanding acceptance

`attachment-platform.test.ts` exercises the actual adapter, native authentication, real file bytes, real HTTP routing, SQLite provenance, denied ownership/course/metadata, original and ZIP hashes, revocation, size boundaries including chunked overflow, failed SQLite commit cleanup, concurrent/aborted requests, safe storage roots, same-size corruption, process restart and persistence of upload frequency. It also launches production `index.ts` rather than substituting a synthetic attachment adapter.

`scripts/course-resources-demo.mjs --check` starts a fresh production composition, uploads three actual PDF/PNG/text files through the private endpoint, registers both in one course, verifies the managed document links and compares every ZIP entry's SHA-256. `--web` retains the same fixture for browser acceptance. See [private-upload acceptance](./private-upload-acceptance.md).

Tests use deliberately isolated test accounts and generated documents. They establish software behavior, not a deployed release, real-user acceptance, browser/device coverage or production readiness. The earlier controlled ZIP RSS observation (~832 MiB) is not a deployment memory ceiling; deployed memory-budget acceptance remains unresolved. ZIP limits remain 20 files, 100 MiB input/output, one job/user, two jobs/process, two jobs/user/60 seconds and a 120-second deadline. Cross-replica coordination and production memory capacity still require deployment decisions.
