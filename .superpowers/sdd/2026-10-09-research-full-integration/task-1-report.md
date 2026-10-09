# Task 1 — research API integration

Status: complete for backend implementation and isolated verification. API commit: `a91187417e26683a27ab9e4b4d0a67d9b6f910b8`.

Baseline: `513a29ca79a74b8c115d506c3c68eba7bfc72772`. Research source: `39e9ea0c9965a63a4ca57b4d9076e81ebc4e003b`. Worktree: `/root/SSE_Market/iWiki/code/iwiki/worktrees/research-meetings-minimal-20261009`. All remote calls used `ssh -oControlPath=none -oConnectTimeout=10 SSE_Market`.

## Changes

- Selectively imported research schema, middleware, domain services and REST routes. Existing course, organization, military, discussion, collaboration, assignment reminder, attachment and current permission implementation were retained. `db/init.ts` adds research schema initialization/reset tables; `index.ts` adds the router and sync worker.
- REST modules cover professors/directions/relations, groups, public/admin meetings, projects/recruitments, activities and withdrawal/restore, competition catalog/timeline, team posts, research role administration, imports, knowledge references and professor Page bindings.
- Source `page-create.ts` is used by the research adapter. Current `POST /api/pages` code is unchanged. No generic Space/Page viewing or creation bypass was added.
- Professor binding/provisioning/reconciliation requires exactly `RESEARCH_PROFESSOR_SPACE_ID`. Missing config fails closed; unrelated public spaces receive no editor grants. The bound-document edit gate additionally requires existing Page owner/editor ACL and eligible research identity. Existing platform admin authority remains unchanged.
- Showcase requests require authentication, the configured research Space, and ordinary Page visibility. Private/unrelated Pages return 404; missing Space configuration returns the documented configuration error. No arbitrary Page data is exposed through this projection.
- Public meetings expire at the end of `validUntil` in each row's IANA timezone; future notices remain visible in both public list and detail. Invalid timezone input is rejected. Public count/pagination use the same timezone predicate. Legacy topic meetings project canonical schedules once imported, so inactive/expired canonical rows cannot resurrect legacy seeds.
- New minimal seed values preserve the source October 9/October 12 expiries. Guarded startup repair changes only the two known seed IDs still holding the exact erroneous 2027 expiry; other curated dates survive repeated initialization.
- Fixed two demonstrated original-source lifecycle defects: content publishers can complete the authorized one-step project recruitment flow, and published activities can transition to ended. Existing ownership checks still prevent editing another publisher's cards.
- Updated source regression fixtures for the implemented linked-project completion/version behavior and additive projection repair events. Authored manual content remains unchanged; production manual-body initializer was preserved from source. The old fixture assumed a contact heading its authored text did not contain. Snapshot helpers now compare manual content while excluding dynamic managed sections.
- Supplemental timeline links now resolve imported published/ended activity Pages in configured research scope, rather than retaining hardcoded original Space/Page IDs. Missing/private/out-of-scope targets yield null links.
- Showcase DTOs suppress exactly the two requested stock disclaimer sentences: “教学例子只能帮助理解，不能替代实验。” and “教学示例不是论文实验数值。” Actual teaching-event facts are retained.
- Bundled audited runtime assets under `src/research-assets`; API build copies them to `dist/research-assets`. This survives the deployed Dockerfile's dist-only copy and iwiki.py's recursive `data` exclusion. Default operation requires no `RESEARCH_DATA_DIR`. No npm dependency additions or lockfile changes were necessary.

## Files and commit scope

The API commit contains 97 explicit task-owned paths, all under `apps/iwiki-api/`, and no frontend files. Exact list:
```sh
git -c core.quotepath=false show --format= --name-only a91187417e26683a27ab9e4b4d0a67d9b6f910b8
```
Grouped scope: `src/db/research-space-schema*`; `src/middleware/research-space.ts`; `src/routes/research-space*`; `src/services/research-space/*`; `src/services/page-create.ts`; `src/services/research-meetings*`; additive changes to `src/db/init.ts`, `src/index.ts`, `src/services/permission.ts`; `src/research-assets/*`; `scripts/copy-research-data.mjs`; `scripts/verify-research-package.mjs`; and the API package build script.

The 30 bundled files include catalog JSON, competition workbook, seven audited demo JS source files, completed faculty/paper JSON, activity/project content JSON, and golden import/manifests/manual-document fixtures. Source assets are copied verbatim; presentation suppression runs in the DTO projection.

## Red → green evidence

Before implementation, the two minimal meeting regressions were written and run:
```sh
node --import tsx --test apps/iwiki-api/src/services/research-meetings.test.ts
```
Original result: `tests 2, pass 0, fail 2`; old code exposed both 2027 seed dates and retained the expired Shanghai meeting after local midnight.

After the full date fixture explicitly set `isPublic:true`, temporarily restoring only `meetings.ts` from source and running:
```sh
node --import tsx --test apps/iwiki-api/src/services/research-space/meeting-dates.test.ts
```
produced `tests 3, pass 0, fail 3`, exit 1. Fixed file was restored in a Python `finally` block. Log: `/tmp/task1-dates-red.log`.

Temporarily restoring source `projects-recruitments-team-posts.ts` and `competitions-activities.ts`, then running:
```sh
node --import tsx --test apps/iwiki-api/src/services/research-space/projects-recruitments-team-posts.test.ts
```
produced `tests 11, pass 9, fail 2`, exit 1: `INVALID_TRANSITION: 活动不能从 published 变为 ended` and `FORBIDDEN: 无权管理该导师的项目或招募`. Both fixed files were restored in `finally`. Log: `/tmp/task1-source-lifecycle-red.log`. Restored production tests plus date tests passed `15/15`.

Additional fail-first checks:
- Exact-space binding and missing-config assertions failed on original adapter with “Missing expected exception,” then passed with no unrelated Page editor mutations.
- `node --import tsx --test apps/iwiki-api/src/services/research-meetings.test.ts apps/iwiki-api/src/routes/research-space-configuration.test.ts`: before guarded seed repair/configuration/showcase boundary, `tests 5, pass 2, fail 3`, exit 1. Log: `/tmp/task1-config-red.log`.
- `node --import tsx --test apps/iwiki-api/src/services/research-space/teaching-copy.test.ts`: identity projection retained prohibited sentences, `tests 1, pass 0, fail 1`; fixed projection passes and preserves teaching facts.
- `node --import tsx --test apps/iwiki-api/src/services/research-space/timeline-links.test.ts`: original link `/space/space-CqdJzB6r/page/page-c5bilUjL` appeared without configuration instead of null, `tests 1, pass 0, fail 1`; fixed scoped live binding passes.

## Final isolated verification

Commands below ran from the worktree root with Node `v20.20.2`. Research and current permission tests use per-file temporary SQLite directories or in-memory SQLite; packaged verification uses a fresh temporary directory and a missing environment-file override.

```sh
node --import tsx --test apps/iwiki-api/src/db/research-space-schema.test.ts apps/iwiki-api/src/routes/research-space*.test.ts apps/iwiki-api/src/routes/research-space/*.test.ts apps/iwiki-api/src/services/research-space/*.test.ts apps/iwiki-api/src/services/research-meetings.test.ts > /tmp/task1-research-tests.log 2>&1
```
Exit 0. Exact summary:
```text
1..82
# tests 82
# suites 0
# pass 82
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 14022.516441
```

```sh
node --import tsx --test apps/iwiki-api/src/services/course-resources/schema.test.ts apps/iwiki-api/src/services/organization-work/schema.test.ts apps/iwiki-api/src/services/military-resources/schema.test.ts apps/iwiki-api/src/services/permission.test.ts > /tmp/task1-baseline-tests.log 2>&1
```
Exit 0:
```text
1..52
# tests 52
# suites 0
# pass 52
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 4009.837736
```

```sh
npm run build:api > /tmp/task1-build.log 2>&1
```
Exit 0:
```text
> build:api
> npm run build -w iwiki-api

> iwiki-api@0.1.0 build
> tsc && node scripts/copy-research-data.mjs
```

```sh
node apps/iwiki-api/scripts/verify-research-package.mjs > /tmp/task1-package.log 2>&1
```
Exit 0; dist-only temporary package excludes directories named data, verifies asset hashes, initializes only its isolated DB, and imports compiled services:
```json
{"package":"dist only; data directories excluded","assets":30,"assetHashes":"all match","workbookRows":32,"timelineRows":34,"showcasePapers":254,"technologyGroups":25,"nonTechnologyGroups":7}
```

```sh
git diff --cached --check
```
Exit 0 after removing whitespace-only fixture artifacts, before the API commit.

## Frontend and runtime handoff

- Existing source REST contract is mounted at `/api/research-space`. `GET /capabilities` remains exactly: `isResearchAdmin`, `canManageProfessors`, `canPublishMeeting`, `canPublishActivity`, `canPublishMentorProject`, `canPublishTeamPost`. Source owned-card DTOs retain `canEdit`/creator/version fields.
- Added authenticated `GET /configuration`: `{state:'unconfigured'|'ready'|'unavailable',missing:string[]}`. Missing bridge env keys are returned clearly. No capability or role assignment is performed by this read.
- Required deployment identifiers: `RESEARCH_PROFESSOR_SPACE_ID` and `RESEARCH_SYNC_ACTOR_USER_ID`. The configured Space must be shared/public and the sync actor must already have ordinary Page creation/edit authority. Optional `RESEARCH_BOOTSTRAP_OAUTH_ID` authorizes one-time, explicit first-admin bootstrap; it does not run automatically. Optional `RESEARCH_SYNC_POLL_MS` controls worker polling.
- `RESEARCH_DATA_DIR` is only an optional complete asset-root override; the former proposed `/app/research-data` mount is obsolete. Leave it unset for bundled compiled defaults.
- Root frontend bridge can retain source methods; add wrappers for already-present group/direction CRUD routes as needed. No backend DTO breaking changes were made.
- Task 3 must import source domain rows/Pages/assets and explicitly configure scope/actor. This API task creates no real research Space, grants no real roles, and imports no live content. Schema/catalog initialization is additive during an authorized runtime startup.
- Root ruling: Task 3 archives the September 17 first plenary notice (`status='inactive'`) while preserving snapshot `validUntil='2026-10-09'`; smart-bed project is imported completed. API date fixes retain October 9/October 12 source metadata and canonical rows take precedence over minimal compatibility seeds.
- Original image/upload references require Task 3's separate 14-asset import. Bundled backend source prose/JSON/workbook availability does not install live upload files.
- Full live deployment, data/role provisioning and browser interaction are outside this task. No live database writes, deployments, pushes, PRs, frontend edits, or subagents were performed.

## Fix round 1

Base: `06598a7`. API fix commit: `1f88ccd` (`Fix research scope and sync validation`).

Changed API paths:

- `apps/iwiki-api/src/services/research-space/page-bindings.ts` (new)
- `apps/iwiki-api/src/services/research-space/competitions-activities.ts`
- `apps/iwiki-api/src/services/research-space/projects-recruitments-team-posts.ts`
- `apps/iwiki-api/src/services/research-space/showcase.ts`
- `apps/iwiki-api/src/services/research-space/imports.ts`
- `apps/iwiki-api/src/services/research-space/meetings.ts`
- `apps/iwiki-api/src/services/research-space/managed-section-sync.ts`
- `apps/iwiki-api/src/routes/research-space-projects.test.ts`
- `apps/iwiki-api/src/services/research-space/imports.test.ts`
- `apps/iwiki-api/src/services/research-space/managed-section-sync.test.ts`
- `apps/iwiki-api/src/services/research-space/meeting-dates.test.ts`
- `apps/iwiki-api/src/services/research-space/projects-recruitments-team-posts.test.ts`
- `apps/iwiki-api/src/services/research-space/showcase-scoping.test.ts` (new)

Implementation summary:

- Added one shared fail-closed helper for configured, public, non-personal, universal research Page lookups, href projection, and assertions; reused it for activities, projects, imports, showcase references, professor bindings, and teaching-course links.
- Required both `RESEARCH_PROFESSOR_SPACE_ID` and `RESEARCH_SYNC_ACTOR_USER_ID` before recovery, recruitment expiry, repair enqueueing, processing, and worker startup recovery. Added failed repair events to open-repair de-duplication.
- Exported the meeting date/timezone validators and reused them for imported meetings. Imported timezone, `validFrom`, and `validUntil` now validate independently; date ordering is checked only when both values parse.
- Replaced the public meeting SQL calendar callback with a fail-closed `research_meeting_is_unexpired(timezone,validUntil)` predicate, so invalid persisted timezones are excluded rather than treated as indefinitely future.
- Gave the invalid persisted-timezone meeting fixture an explicit validity window so it is present for the exclusion assertion without contaminating the later legacy count.
- Set the legacy project/activity service fixture's configured research Space to its existing shared public Space; route and import fixtures retain explicit outside-scope rejection.

Verification:

```sh
cd apps/iwiki-api && node --import tsx --test src/services/research-space/managed-section-sync.test.ts src/routes/research-space-projects.test.ts src/services/research-space/showcase-scoping.test.ts src/services/research-space/meeting-dates.test.ts src/services/research-space/imports.test.ts
```

Exit 0: `tests 27, pass 27, fail 0`.

```sh
cd apps/iwiki-api && node --import tsx --test src/services/research-space/imports.test.ts src/services/research-space/meeting-dates.test.ts
```

Exit 0 after the two targeted fixes: `tests 14, pass 14, fail 0`.

```sh
node --import tsx --test apps/iwiki-api/src/db/research-space-schema.test.ts apps/iwiki-api/src/routes/research-space*.test.ts apps/iwiki-api/src/routes/research-space/*.test.ts apps/iwiki-api/src/services/research-space/*.test.ts apps/iwiki-api/src/services/research-meetings.test.ts > /tmp/fix-round1-research-tests.log 2>&1
```

The first full run exposed four legacy fixtures that had not configured a research Space. After aligning that fixture, the fresh run exited 0: `tests 88, pass 88, fail 0`.

```sh
node --import tsx --test apps/iwiki-api/src/services/course-resources/schema.test.ts apps/iwiki-api/src/services/organization-work/schema.test.ts apps/iwiki-api/src/services/military-resources/schema.test.ts apps/iwiki-api/src/services/permission.test.ts > /tmp/fix-round1-baseline-tests.log 2>&1
```

Exit 0: `tests 52, pass 52, fail 0`.

```sh
npm run build:api > /tmp/fix-round1-build.log 2>&1
```

The first build found the nullable carried-forward activity Page type (`TS2345`). After guarding the new assertion to run only for a non-null Page ID, the fresh build exited 0 through `tsc && node scripts/copy-research-data.mjs`.

`git diff --check` and `git diff --cached --check` exited 0 before commit. Only the explicit task-owned API files above were committed; report files, deployment, live data, and environment files were not committed or changed at runtime.

Correction: this report-only artifact is committed separately in a follow-up report commit.
