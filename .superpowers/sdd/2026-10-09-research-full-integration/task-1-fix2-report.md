# Task 1 focused correction batch — R1/R2/R3

Status: implemented and verified. R4 intentionally retains the existing cross-module KnowledgeRef read contract. No frontend edits, production DB/config writes, deployment, role grants, push, PR, or subagents.

Base: `50b3b5f99ce4e1fca2ffbec8b95b417eaa621a5f`.
API implementation/test commit: `1bb9f4d6d2ce160731bfc734723fffa10a4fa051` — Fix research linked project ownership and atomic professor binding.
This report is committed separately with the message “Record focused research API correction evidence”; its resulting commit is supplied in the handoff.

## Changes and permission rationale

### R1 — human linked-project ownership

Recruitment create/relink validation now requires the same `canEditProject` policy as direct project updates: research administrator, or the creating publisher who still has the publishing role. Merely publishing content or being the recruitment's responsible professor does not grant edit authority over another publisher's project.

Existing linked recruitments are also guarded before update and before all human lifecycle operations, including idempotent lifecycle requests. The linked-project status synchronization helper rechecks human ownership defensively before any direct project SQL mutation. All forbidden cases preserve the recruitment, project, editor, binding, role, and event rows in the regression snapshots. Administrators can repair legacy foreign associations.

Owned publisher/admin links retain publication (planned → active), ending (active → completed), withdrawal (active → cancelled), and events. Automatic expiry remains a distinct system operation with a null actor; it can finish elapsed recruitment/project records without pretending to possess a human publisher identity.

### R2 — authorized professor manager and atomic identity/editor reconciliation

Both `setProfessorUserBinding` (the route's binding operation) and `updateProfessor` enforce the existing professor-manager/research-admin capability at service level before writes. Binding changes preflight their current document inside the transaction before updating the professor row. Preflight checks the exact configured research Space and the existing strict Page contract: shared/non-personal public Space, public non-deleted universal Page, block editor, normal collaboration, no allow-all editing. Missing or invalid bound Pages fail before persisted identity changes.

Professor identity changes, version/updated metadata, editor reconciliation, and rename events now share one SQLite transaction. Reconciliation itself uses a nested transaction/savepoint, so its real SQL failure rolls back partial stale-editor removal and all outer changes. Page metadata broadcasts occur only after the outer transaction commits.

The adapter's reconciliation capability now accepts professor managers as the binding route already does. Its permission scope is only the professor's validated current document. Managers do not become eligible editors; only the current professor identity, research admins, and configured sync actor are materialized. Explicit grant/revoke endpoints remain admin-only. No Page-wide management privilege, outside-Space editor grants, or research-admin role expansion was added.

Regression coverage imports `db/init.ts` only after setting a temporary `IWIKI_DATA_DIR`, then invokes the real services using their default database argument. This exercises `database === db`, unlike an unrelated injected in-memory database. Zero bindings and existing bindings are both covered for manager bind/update; the real middleware is also checked for manager authorization. Existing bindings verify old-editor removal/new-editor grant, normal edit decisions, unchanged unrelated Page grants, and no manager edit/admin role. A real SQLite insertion trigger forces rollback after stale-editor deletion.

### R3 — one shared timeline binding predicate

The timeline now looks up the activity's Page ID and delegates document URL resolution to `researchPageHref`. It no longer duplicates the configured scope query and cannot link legacy non-universal, outside-scope, private, deleted, personal-Space, or private-Space Pages. The valid public scoped universal Page control retains its URL.

### R4 — deliberate cross-module read ACL retained

`knowledge-refs.ts` is unchanged. Cross-module course/technology/lab/other references remain read references governed by the target's normal `canViewPage` ACL, rather than scoped research authoring bindings. Existing forbidden/deleted-target controls ran in the full research suite. This change grants no editors or target Page management.

## Failure-first evidence

Before production edits:

```sh
./node_modules/.bin/tsx --test apps/iwiki-api/src/services/research-space/ownership-binding-regressions.test.ts apps/iwiki-api/src/services/research-space/timeline-links.test.ts > /tmp/task-1-fix2-red.log 2>&1
```

TAP: 30 tests, 2 passed, 28 failed. Foreign-link create/relink and all three human lifecycle cases failed with missing expected FORBIDDEN exceptions. Manager bind/update with zero/existing bindings failed with “需要科研空间管理员权限”. Unauthorized identity operations and injected editor failures exposed persisted mutations in whole-table snapshots. Private/legacy/deleted/missing document cases failed validation/atomicity expectations. The timeline legacy document case returned the forbidden URL instead of null. The owned/admin/system-expiry control and existing timeline scope control passed.

First post-fix targeted run: 28 passed, 2 failed. The two missing-Page fixtures used ordinary deletion, whose foreign-key cascade removes the binding; there was consequently no dangling document to reject. The fixture was corrected to model legacy corrupt data with foreign keys disabled only around deletion in its isolated temporary DB, immediately restored afterward. No production behavior was relaxed. Final targeted result: 30/30 passed, 0 failed (`/tmp/task-1-fix2-targeted.log`).

## Required verification

All commands ran in the worktree. Test files isolate their DBs. No broad suite/build was repeated after green.

Research:

```sh
node --import tsx --test apps/iwiki-api/src/db/research-space-schema.test.ts apps/iwiki-api/src/services/research-space/*.test.ts apps/iwiki-api/src/services/research-meetings.test.ts apps/iwiki-api/src/routes/research-space*.test.ts apps/iwiki-api/src/routes/research-space/*.test.ts > /tmp/task-1-fix2-research.log 2>&1
```

TAP: 117 tests, 117 passed, 0 failed, 0 skipped.

Existing baseline:

```sh
node --import tsx --test apps/iwiki-api/src/services/course-resources/schema.test.ts apps/iwiki-api/src/services/organization-work/schema.test.ts apps/iwiki-api/src/services/military-resources/schema.test.ts apps/iwiki-api/src/services/permission.test.ts > /tmp/task-1-fix2-baseline.log 2>&1
```

TAP: 52 tests, 52 passed, 0 failed, 0 skipped.

API build:

```sh
npm run build -w iwiki-api > /tmp/task-1-fix2-build.log 2>&1
```

Completed `tsc && node scripts/copy-research-data.mjs` without TypeScript/copy errors. The initial SSH verification wrappers attempted to save completed subprocess statuses in zsh's read-only `status` variable and exited at that wrapper line. This was a runner fault after the test/build commands, not a test/build failure. Green test TAP and build output were inspected; the package check was run separately with a task-specific exit variable. The already-green tests/build were not rerun.

Dist-only package:

```sh
node apps/iwiki-api/scripts/verify-research-package.mjs > /tmp/task-1-fix2-package.log 2>&1
```

Exit 0. Exact output:

```json
{"package":"dist only; data directories excluded","assets":30,"assetHashes":"all match","workbookRows":32,"timelineRows":34,"showcasePapers":254,"technologyGroups":25,"nonTechnologyGroups":7}
```

`git diff --check` passed before the API commit. That commit owns exactly six API files (four production files, the focused regression test, and timeline link tests).

## Remaining concerns and handoff

No known unresolved R1/R2/R3 regression remains in this scoped correction batch. Legacy foreign-linked recruitments require research-admin repair before human updates/lifecycle actions; no live data repair was authorized or performed. Invalid/missing bound documents now reject binding changes atomically until their binding/document is repaired, by design.

Verification covers isolated default-DB service behavior, existing routes, schemas, and compiled package data; it does not claim a live deployment or browser check. R4's existing generic read ACL is deliberately preserved, not an outstanding implementation defect in this batch.

Review range: base `50b3b5f` to API fix `1bb9f4d`. Serial review is handed back to the coordinator; no additional reviewer subagent was spawned under the task prohibition.
