# Task 2 — research frontend integration

Status: completed frontend implementation and isolated verification. Base: `9ebe1d280d506514b8f33f608205a5ebb73a8bfe`. Implementation commit: `87767f3bd7862a936cc4a85b62c897a5f101d1f8` (15 explicit web-owned files).

Worktree: `/root/SSE_Market/iWiki/code/iwiki/worktrees/research-meetings-minimal-20261009`. All remote operations used `ssh SSE_Market -oControlPath=none`. Continued and retained the pre-existing uncommitted frontend implementation; no restart, wholesale replacement, API/source edits, live database writes, role grants, deployment, pushes, PRs, or subagents.

## Delivered behavior

- Preserved the existing visual shell, document assets, four legacy professor documents and QA. Sidebar adds groups, meetings, projects/recruitments, competition catalog/timeline/activities, team posts and management.
- Meetings support group/professor/weekday filters, complete validity/timezone/mode/location/both notes, code copy, publish/edit/deactivate with optimistic versions. Research administrators can explicitly choose the existing `/admin/meetings` inspection route; ordinary/default views use public visibility. Inactive rows cannot export or deactivate again.
- Calendar export uses locale date parts, rejects invalid timezones/dates/times, skips elapsed starts, and emits one future occurrence inside the exact valid range. No recurrence rule or semester extension. Activity/team datetime-local inputs convert to explicit ISO timestamps before host requests, and existing timestamps are displayed in the browser's local timezone.
- Project/recruitment list/detail/publish/edit/end/withdraw, activities list/detail/publish/edit/withdraw, catalog and both competition categories, timeline and team publish/edit/end are connected to named source clients. Project roles remain the backend's string array; team roles retain the required key/label object array. Project forms load professor choices before interaction.
- Management connects professor/direction/group create/update, group deactivate, document bind/create and role query/grant/revoke. Admin DTOs use `userId/name`, rather than assuming user-search roles. Professor managers can maintain professors/directions without research-admin privileges; group/role buttons require research-admin capability. Backend authorization remains authoritative.
- Failure feedback retains form values and re-enables submit. Duplicate submits are blocked. Dialog generations and route request generations prevent canceled/stale saves or detail responses from changing a newer dialog/page.
- Host-only typed API keeps authentication in the host. Classic deferred scripts retain the opaque-origin iframe/Safari-compatible shell. Host checks remain exact frame source + `event.origin === 'null'`; host replies use `'*'` as required for opaque frames. Research RPC dispatch occurs only in a research frame; existing shared growth/discussion RPC remains intact.
- Embedded and host bridges now share the concrete named whitelist and `iwiki-research-request/response` protocol. Positional `args` survive; bounded JSON accepts nested DTO arrays and rejects prototype keys, functions, non-finite numbers, oversized/deep input. Recognized rejected requests always receive an error response. No arbitrary URL/method execution.
- Authenticated configuration readiness errors identify missing keys rather than displaying a fake empty module. Static document reading remains available when services are unavailable.
- Native directory/document supplementation uses exact audited professor/direction IDs and aliases, with escaped showcase text and safe source links. Existing aliases retain old documents; additional entries open native showcase documents in the same shell. Source audit has 10 native professors/32 native directions, giving 10 professors/34 combined directions after import (four legacy professors, 24 legacy directions, ten additional native direction aliases). Tests exercise new entries, exact legacy overlap, safe markup, native Chinese paper titles and provenance. Actual live counts await Task 3 import; no live import is claimed here.

## Dependency and scope

`npm ls happy-dom --all` confirmed installed `happy-dom@18.0.1`, already declared in the root package. No dependency/package/lockfile changes were needed. Preserved the existing frontend tsconfig adjustments (`ES2022`, `useDefineForClassFields:false`); forced typechecking confirms current shared ErrorOptions code and frontend tests compile. The older `/tmp/task2-force-build.log` at 19:28 records a superseded TS2554 failure, not this verification.

Only explicit web-owned paths were staged: public knowledge embedded script; research app/index/styles/workspace; knowledge-topics constants/test; research-portal/research-workspace tests; typed research API/bridge/types and bridge tests; KnowledgeTopicView; web tsconfig. This report is the sole additional task artifact. Static source data/prose/assets and unrelated files were not staged.

## Fail-first correction evidence

Existing implementation baseline:
```sh
node --import tsx --test apps/iwiki-web/src/constants/research-workspace.test.ts apps/iwiki-web/src/services/research-portal-bridge.test.ts
```
`/tmp/task2-existing-tests.log`: 10 tests, 9 pass, 1 fail; positional array input was silently rejected.

Before bridge/calendar/dialog/native corrections:
```sh
timeout 28 node --import tsx --test apps/iwiki-web/src/services/research-portal-bridge.test.ts apps/iwiki-web/src/constants/research-workspace.test.ts
```
`/tmp/task2-red.log`: 14 tests, 7 pass, 7 fail. Failures showed lost arguments, missing rejection responses, actual embedded RPC timeout, invalid timezone fallback, stale canceled-dialog error, unauthorized group controls/manager controls, and missing native entries.

Before project/role/readiness corrections, the same DOM test file ran into `/tmp/task2-forms-red.log`: 14 tests, 7 pass, 7 fail. New failures included an empty professor selector, incorrect project role objects, absent readiness explanation and admin DTO/query assumptions.

Before native paper/local-time serialization corrections, `/tmp/task2-final-red.log`: 17 tests, 15 pass, 2 fail. Chinese paper titles were omitted and `2026-10-12T15:00` lacked an explicit timezone (expected `2026-10-12T07:00:00.000Z` in Shanghai).

Before the dedicated admin-meeting control/wrapper, `/tmp/task2-admin-meeting-red.log`: 18 tests, 17 pass, 1 fail (missing view selector). These corrections were made only after reproducing the corresponding failures. Earlier inherited implementation is not retroactively claimed as fail-first work by this continuation.

## Final verification

From worktree root:
```sh
node --import tsx --test apps/iwiki-web/src/constants/*.test.ts apps/iwiki-web/src/services/research-portal-bridge.test.ts apps/iwiki-web/src/utils/topic-discussion-bridge.test.ts > /tmp/task2-final-tests.log 2>&1
```
Exit 0; actual rendered happy-dom pages and classic embedded-to-host bridge round-trip, plus current shared topic/discussion/growth tests:
```text
1..51
# tests 51
# suites 0
# pass 51
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 11745.095284
```

```sh
npx vue-tsc -b apps/iwiki-web/tsconfig.json --force > /tmp/task2-current-force-typecheck.log 2>&1
```
Exit 0; empty diagnostics.

```sh
npm run build:web > /tmp/task2-final-build.log 2>&1
```
Exit 0: Vite `built in 36.42s`; only the existing large-chunk advisory. Command includes `vue-tsc -b && vite build` and PDF-worker copying. Earlier full build exited 0 with Vite `built in 43.74s`; only the existing large-chunk advisory was emitted.

```sh
git diff --check
```
Exit 0. `git diff --cached --check` also exited 0 immediately before implementation commit.

A one-off `node --input-type=module` happy-dom verification rendered every original teacher document with `git show HEAD:<static scripts/app.js>` and with the working files, then compared SHA-256 of actual `#document.innerHTML`, additionally checking `general-question` and `qa` controls. All matched:

| Alias | SHA-256 | QA |
|---|---|---|
| wu | c780428f6a3a22e5b7a696e7f02e730d87a32c6ff7ba6991362d8a08d353b024 | retained |
| huang | 35abecd8b4307c3e30b9595fbf717573543de6797fb164ed9a71fb1eb257e7ad | retained |
| li | beba72d1acd5a035ea7e7c1cec07494793a0a9d1e5c37e4e67a0023940fc8bca | retained |
| su | fe87ae27e848fc4c15acd6a8a072fc68619012d1676a5584f0c86bb699878b18 | retained |

## Handoff and limitations

- No source-import-blocking frontend contract gap was found after the named method/signature audit. Task 3 still must install/import native Pages/assets and configure readiness; this isolated frontend task cannot prove live native counts or exercise real authorized write actions for the ordinary user.
- Controller's separate backend review identified cross-owner recruitment/project lifecycle writes and professor-manager user-binding persistence before 403. No UI bypass was introduced and no API was edited here; the controller is handling those defects separately before deployment.
- Browser behavior is exercised through actual DOM/classic script execution with mocked backend responses. A native live Safari/browser pass remains an integration/release verification after Task 3 deployment, particularly opaque iframe downloads, clipboard permissions and native document navigation.
