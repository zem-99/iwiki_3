# Task 2 fix round 1

Status: completed the two Important findings in `task-2-review.md`.

Base: `1bb9f4d6d2ce160731bfc734723fffa10a4fa051`. Worktree: `/root/SSE_Market/iWiki/code/iwiki/worktrees/research-meetings-minimal-20261009`. All remote calls used `ssh SSE_Market -oControlPath=none`.

Implementation commit: `33b7c72a0ad8f586cc9e968612d1a5f376df589d`.

## Repairs

- A note-only private-meeting edit now omits `isPublic` from the PATCH payload, allowing the existing service to preserve visibility. Creating a new meeting still explicitly submits `isPublic:true`. No implicit publication or new visibility controls were introduced.
- Team list rows now show the existing nonempty `contact` field through the established `esc` helper, including for ordinary readers with `canEdit:false`. Reader edit/end controls remain absent. Markup-like contact text is displayed literally rather than interpreted as HTML.

Implementation touched exactly `apps/iwiki-web/public/knowledge/research/app.js` and `apps/iwiki-web/src/constants/research-workspace.test.ts`. The application change is three lines added/three removed. This report is the sole additional task artifact. No API, source assets, live data/configuration, grants, deployment, push, PR or subagents.

## Red → green

The two actual DOM regressions were added before production changes. One opens a private meeting in the dedicated admin view, changes only its note, captures the named update payload, checks omission of visibility, and checks the existing public default when creating a new meeting. The other renders an ordinary-reader team card containing HTML-like contact text and checks escaped text plus absence of author controls.

```sh
timeout 25 node --import tsx --test apps/iwiki-web/src/constants/research-workspace.test.ts > /tmp/task2-fix1-red.log 2>&1
```
The final red run exited 1:
```text
1..20
# tests 20
# suites 0
# pass 18
# fail 2
# cancelled 0
# skipped 0
# todo 0
# duration_ms 3045.179323
```
Failures were the expected payload `isPublic` being present (`true !== false`) and missing contact text (`false !== true`). An earlier red attempt encountered slow assertion diagnostics; the contact check was changed to explicit `assert.equal(boolean,true)` and the fresh red run above finished normally. Temporary diagnostic prints were removed before verification/commit.

```sh
node --import tsx --test apps/iwiki-web/src/constants/research-workspace.test.ts apps/iwiki-web/src/constants/research-portal.test.ts apps/iwiki-web/src/constants/knowledge-topics.test.ts apps/iwiki-web/src/services/research-portal-bridge.test.ts > /tmp/task2-fix1-green.log 2>&1
```
Exit 0 after the two minimal repairs:
```text
1..30
# tests 30
# suites 0
# pass 30
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 5008.51701
```

```sh
npx vue-tsc -b apps/iwiki-web/tsconfig.json --force > /tmp/task2-fix1-typecheck.log 2>&1
```
Exit 0; empty diagnostics.

```sh
npm run build:web > /tmp/task2-fix1-build.log 2>&1
```
Exit 0; Vite `built in 36.64s`, with only the existing large-chunk advisory. This runs PDF-worker preparation, `vue-tsc -b` and Vite.

```sh
node --check apps/iwiki-web/public/knowledge/research/app.js
git diff --check
git diff --cached --check
```
Syntax/diff checks exited 0; the staged check also exited 0 immediately before committing only the explicit paths above.

## Concerns and handoff

No unresolved concern in the two reviewed repairs. The private-visibility regression exercises actual admin/edit DOM and verifies the update payload against the already-reviewed backend rule (omitted visibility preserves prior state); it does not perform a live private meeting write. Contact regression exercises escaped DOM rendering for a reader. Native/live browser and Task 3 import verification remain the controller's separate integration work.
