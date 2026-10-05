# Course resources acceptance

## Scope and evidence boundaries

The requirement matrix below summarizes the **historical pre-integration synthetic acceptance** supplied with the implementation. Local raw logs, browser traces and screenshots are not published in this repository. References such as `final-mount` identify those historical runs, not downloadable repository artifacts.

The earlier complete suite passed **279/279 across 28 test files** under Node 18.20.2, with zero failures, skips, cancellations or todos. Earlier API and web builds exited 0. A whole-branch review found 3 Important and 1 Minor issues; the subsequent scoped review marked all four addressed. These are supplied historical records and must not be represented as fresh cloud, shared-test or production evidence.

The final fixes cover duplicate-confirmation retry after a known noncommitted 409, actual platform-admin-only removal, guarded actorless host relocation, and ignoring stale removal responses after navigation. Previously recorded native 26-case, focused browser and memory-pressure evidence retain their separate source boundaries. This integration does not repeat that broad review or claim those historical browser results apply exhaustively to the new base.

Fresh cloud integration results and repeatable commands are maintained in [handoff](./handoff.md). The existing iwiki app remains the host, including its routes, sidebar/header, native editor/drafts/history/Yjs, renderer, export and permissions.

## 2026-10-05 course-private integration

The new production adapter and dedicated upload route supersede the historical shared-platform attachment blocker for **new registered course originals and replacements**. Actual production-composition HTTP/SQLite/filesystem tests now cover upload provenance, course binding, private original/ZIP delivery, revoked access, overflow/failure cleanup and restart persistence. The reusable two-file demo also verifies one managed index's document links and every ZIP entry hash. See [private-upload acceptance](./private-upload-acceptance.md) for the executable flow.

This does not rewrite the historical results below, certify legacy public attachments, establish all-platform upload rate limiting, or replace final merged-tree/deployed/browser acceptance.

## Historical requirement matrix

| Requirement | Local result | Evidence / limit |
| --- | --- | --- |
| R01 unified browse/contribute/maintain flow | PASS controlled synthetic | `final-mount` 10/10, `final-workflow` 5/5, `final-states1` 6/6; actual HTTP receipts and DB counts in frozen evidence. |
| R02 three entrances and contribution/search | PASS controlled synthetic | `task-8-screens/final-mount`: actual labels exactly 大一/大二/大三 at 1672/1440/768/390. Exact 1672×941/DPR1 root in `task-8-screens/handoff`. |
| R03 native grade/course navigation | PASS controlled synthetic | Real anchor keyboard Enter reaches the registered native page route. |
| R04 course card fields | PASS controlled synthetic | Actual card visible text is the course name alone; optional image omitted for the synthetic no-cover course. |
| R05 course title and three-line introduction | PASS controlled synthetic | One H1, computed line-clamp=3, keyboard expansion/collapse; responsive screenshots. |
| R06 metadata filters | PASS controlled synthetic | Actual selected count 20; the rejected 21st checkbox is unchecked; year filter clears all selections and disables zero-count download. |
| R07 three groups | PASS controlled synthetic | Actual H2 任教老师/学习资料 and groups 课件/真题/其他 in one native course document. |
| R08 details, preview and original download | PASS software / BLOCKED real preview | Real unknown-format native document and byte-identical authenticated download; compatible real preview is D01. |
| R09 grouped course search and course return | PASS controlled synthetic; fix1/fix2 focused | Existing `/search` query mode and historical 大四 route retained. Fix1 pending search→blank is idle/empty after old200 responses, without blank API; failed query→blank clears error; unavailable context retains explanation. Fix2 holds actual context beyond300ms debounce: loader remains, results empty/no search request; released context/search200 produces1 course/24 resources and idle. |
| R10 native contribution dialog | PASS controlled synthetic | Actual modal upload/register and close/reopen receipt; keyboard boundary focus and responsive screenshots. |
| R11 normalized course name uniqueness | PASS software | Frozen T1/T3/T6 tests; actual new course through native contribution form. |
| R12 teachers | PASS controlled synthetic | Actual teacher creation, selection and two authorized teacher chips; full authorized teacher DTO list used for maintenance. |
| R13 fields/enums/file bound | PASS software / controlled synthetic | Frozen field tests, actual four-digit year/semester/kind/file submission; existing 50 MiB boundary below. |
| R14 duplicate explanation | PASS software / controlled synthetic | Original actual precheck stops upload until override/reason. Final I1 known-noncommit409 allows only override/reason amendment with the same upload/key/frozen metadata/context, including zero authorized duplicate DTOs; uncertain transport retries stay exact. Final24 unit checks and Chrome1 injected component case are separate from backend end-to-end evidence. |
| R15 actor/time/original name | PASS registration software / BLOCKED uploader proof | Original name retained, real actor-derived registration; D02 uploader proof remains blocked. |
| R16 generated naming | PASS controlled synthetic | Actual Chinese generated download name and unchanged original bytes. |
| R17 metadata ordering | PASS software | Frozen business ordering tests; actual ordered DTO rendered without another client comparator. |
| R18 field-based duplicate detection | PASS controlled synthetic | Actual duplicate precheck/register flow; no content-hash matching. |
| R19 native login/ACL boundaries | PASS software / controlled synthetic | Original Bearer actor resolver and API Token create/revoke evidence; denied search/detail/file HTTP404/no title/no save. Disabled readable registered index stays readonly; ordinary editor remains available. Real attachments remain D01/D02. |
| R20 report/remove/frequency | PASS module software / BLOCKED all-platform frequency | Final I2 uses actual native platform administration in the removal transaction and UI. Nonadmin maintainer still maintains metadata, but actual DELETE404/FORBIDDEN preserves state. Service17/17 plus native focused controls prove denial/admin CAS and removal; originals remain. D02 global upload limit remains blocked. |
| R21 stable structured references | PASS software | Existing course/teacher/resource/page IDs and native links; no additional relationship platform. |
| R22 native document/export/route reuse | PASS controlled synthetic | One course H1/two H2 and real native Markdown export. Exact-index synthetic write failure leaves metadata pending, exports no revoked source title/ID, and recovers after trigger removal. No new app route. |
| R23 batch originals ZIP | PASS software / controlled synthetic; BLOCKED real platform | 100 MiB UI rejection causes zero ZIP requests. Actual ZIP contains two complete originals with generated Chinese names, CRC and exact bytes. Missing one synthetic original returns HTTP404 and zero save events; original restored in finally. |
| R24 unchanged native upload | PASS controlled synthetic / source preservation | `native3/results.json`: byte-identical upload, 50 MiB accepted, +1 byte HTTP413, blocked extension/wrong image HTTP400. Native upload route/store/client are byte-identical to the T8 baseline. |
| R25 scope/project/push control | Historical local scope verified; delivery in progress | The delivered increment contains 93 files: 27 modifications and 66 additions. No changes to shared upload interfaces or limits. Current integration and delivery state are in [handoff](./handoff.md). |

## Known limits

- New course-private D01 binding/access and D02 uploader/own-entry-point frequency are implemented and locally testable. Legacy public attachments and platform-wide upload frequency remain outside this increment. Invalid private storage still fails closed. Final-release acceptance remains required; see [platform dependencies](./platform-dependencies.md).
- Historical controlled HTTP/ZIP sampling reached 872,529,920 bytes RSS (about 832 MiB). The 256 MiB worker V8 old-generation limit is not an RSS or external-buffer ceiling. Deployment budget acceptance remains **UNRESOLVED**.
- The earlier native browser drivers did not collect every console event. No blanket zero-console-error assertion is made. The managed-index edit-info 409 and denied-reader host errors remain documented existing behavior.
- Earlier invalid empty `{}` page snapshots were superseded by a corrected 20-field authorized page comparison. Read counters were excluded. Read-only presence did not establish live body synchronization.
- Historical responsive checks used 1672/1440/768/390 widths with grid columns 2/2/2/1. They did not establish pixel-identical reconstruction or testing on real devices.
- Shared test-site acceptance, post-merge master acceptance and production release remain unperformed. A successful local or cloud check cannot substitute for those stages.

## Shared-test acceptance checklist

After coordinating the shared test slot and deploying the exact feature commit, record the release ID and verify:

1. Grade/course browse, course-scoped search and ordinary native search
2. Module disabled behavior, native ACL enforcement, managed-index read-only behavior and ordinary document editing
3. Contribution, duplicate confirmation/retry, metadata maintenance, report and admin-only removal using approved synthetic material only
4. Run the course-private real-upload fixture first; then verify original/ZIP behavior on the approved test release, including two registered files, one managed index, byte hashes, ownership and revoked access. Never use a synthetic adapter or legacy public URL to claim private readiness
5. Mobile outline/content layout, existing AI model visibility, console/API errors and ordinary host regressions
6. Any deployment resource-budget observations and outstanding platform blockers

Submit the PR only after shared-test acceptance according to the team's workflow. Maintainers then merge, test latest master as a whole and release that same accepted release.
