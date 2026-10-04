# C07 M0 Final Review

## Status
REVIEWED / MERGED

## Review Scope
- Reviewer runtime: GPT-5.6 Sol High（用户确认）。
- Reviewed commits: `b06a384` and `a823e93` against baseline `5073400`.
- Read: C07 handoff, Domain Contract, Master Orchestration Plan, execution status, and the real source/test diff.
- Re-ran C07 focused tests under Node 18.20.2: 7/7 passed.

## Blocking Findings

### 1. Existing-document binding can violate the required student-read policy

`apps/iwiki-api/src/services/research-space/universal-document-adapter.ts:158`

`validateProfessorPage()` validates the containing Space as public/non-personal and validates page type/editor/collab/allowAllEdit, but it never requires the Page itself to have `visibility='public'`. `bindProfessorDocument()` calls this validator and can therefore bind a private or restricted universal Page. Existing `canViewPage()` correctly denies an ordinary student access to such a Page, so `getProfessorDocument()` returns `forbidden` rather than the required readable professor document.

Required change:
- Fail closed when binding/resolving a professor document whose Page visibility is not public, or perform an explicitly reviewed ACL transition that guarantees every logged-in student can view it.
- Add a focused test proving a private/restricted existing Page cannot become an apparently valid active professor binding, and that an accepted binding is readable by an ordinary student.

### 2. C07 document target route returns an envelope that conflicts with the frozen frontend client shape

`apps/iwiki-api/src/routes/research-space.ts:39`

The route returns `{ document: ProfessorDocumentTargetDto }`, while the frozen C09 client consumes `GET /professors/:id/document` directly as `ProfessorDocumentTargetDto`. C04 independently implements the same path with the direct DTO. If C07 is merged as-is, its currently mounted router exposes the incompatible envelope and creates duplicate route ownership for later integration.

Required change:
- Return the direct `ProfessorDocumentTargetDto` from the C07 route, matching the Contract/C09 client/C04 behavior.
- Add a route-level test for response shape and authentication/authorization behavior.
- Keep C07 document/admin endpoints composable so M0 can merge them with C04 routes without duplicate behavior.

## Verified Correct Areas
- Binding persists stable `pageId` only; URL is resolved dynamically from current `spaceId/pageId`.
- Existing compatible universal Pages can be bound and new universal+block+normal Pages can be created transactionally.
- One-to-one DB constraints and immediate transaction behavior provide an idempotent get-or-create foundation.
- Backend `canEditPage()` applies a fail-closed identity gate for bound professor documents while still requiring owner/page-editor ACL; ambient team/space admin rights and stale editors do not bypass it.
- Research admins, corresponding professor, other professor/student, platform admin, and sync actor paths are represented consistently with the Contract, subject to the student-read visibility defect above.
- Soft-deleted bindings remain bound, report `soft_deleted`, and prevent creation of a second document until restore or explicit unbind.
- `replaceManagedSection()` accepts only managed blocks, locates unique reserved H2 boundaries, validates safe standard nodes/links, preserves nodes outside the section, and saves through `savePageWithMerge()` rather than direct Page table updates.
- Stable `sourceType + sourceId`, source version/ranges, canonical render hash, source watermark, and metadata rows provide the required C14 idempotency foundation.
- Duplicate/missing managed boundaries fail closed; no implementation directly overwrites `pages.content` or `page_config` from research service SQL.
- C07 does not consume C06 events, query business projections, write SyncLog/outbox results, or implement retry workers. Those remain C14 scope.

## Test Evidence
- `node --import tsx --test apps/iwiki-api/src/services/research-space/universal-document-adapter.test.ts` -> 7/7 passed.
- The existing tests do not cover private/restricted Page binding or the Express route response envelope, which is why both defects remain despite the green suite.

## Merge Decision
- Both focused blockers were fixed by `f1fa2d0` and independently re-reviewed by M0.
- M0 reran the focused suite on Node 18.20.2: 8/8 passed.
- C07 was merged locally into `master` at `2b262aa`; no remote operation was performed.
- C14 remains a separate task and is not considered complete.
