# Research Space Execution Status

> M0 总控状态板。状态只使用：`WAITING`、`READY`、`IN_PROGRESS`、`BLOCKED`、`REVIEW_READY`、`NEEDS_CHANGES`、`PASSED`、`MERGED`、`FAILED`。

| ID | Task | Depends On | Can Parallel | Branch | Status | Last Check | Blocking | Commit |
|---|---|---|---|---|---|---|---|---|
| C00 | Existing iWiki reconnaissance | - | no | master | MERGED | 2026-10-04 01:26 +08:00 | - | a5cd407 |
| C01 | Toolchain baseline | C00 | yes | codex/research-c01-toolchain-baseline | MERGED | 2026-10-04 13:02 +08:00 | - | 6c93d54 / merge f3b09b9 |
| C02 | Domain contract | C00 | yes | codex/research-c02-domain-contract | MERGED | 2026-10-04 02:10 +08:00 | - | 359129f / merge 5eef45c |
| C03 | Schema/shared backend skeleton | Gate A | no | codex/research-c03-schema-skeleton | MERGED | 2026-10-04 14:09 +08:00 | - | d5dea84 / merge 706af43 |
| C04 | Professors/directions backend | Gate B | yes | codex/research-c04-professors-directions | MERGED | 2026-10-04 19:40 +08:00 | - | 1a9fa31 / merge 8f42352 |
| C05 | Meetings backend | Gate B | yes | codex/research-c05-meetings | MERGED | 2026-10-05 00:14 +08:00 | - | 6654212 / fix 06fb49e / merge 05609ef |
| C06 | Projects/competitions/recruitment backend | Gate B | yes | codex/research-c06-projects-competitions | MERGED | 2026-10-04 19:40 +08:00 | - | 74799e1 / 2ed64d5 / merge f9812c4 |
| C07 | UniversalDocumentAdapter/binding/ACL | Gate B | yes | codex/research-c07-document-adapter | MERGED | 2026-10-05 00:20 +08:00 | - | b06a384 / a823e93 / fix f1fa2d0 / merge 2b262aa |
| C08 | KnowledgeRef backend | Gate B | yes | codex/research-c08-knowledge-ref | MERGED | 2026-10-04 23:49 +08:00 | - | 9180450 / merge 502069f |
| C09 | Research-space frontend shell/API client | Gate B + frontend design spec | yes | codex/research-c09-frontend-shell | MERGED | 2026-10-04 19:40 +08:00 | browser/manual responsive verification deferred to integration | 04d278d / merge b649d29 |
| C10 | Professors frontend | Gate C + frontend design spec | yes | codex/research-c10-professors-ui | MERGED | 2026-10-05 00:42 +08:00 | reviewed; Node 18 UI tests 4/4 and web build passed | 59394f9 / merge c4cbfc3 |
| C11 | Directions frontend | Gate C + frontend design spec | yes | codex/research-c11-directions-ui | MERGED | 2026-10-05 00:48 +08:00 | reviewed; Node 18 KnowledgeLink tests 4/4 and web build passed | 5dfd469 / badb21f / merge d2827e9 |
| C12 | Meetings frontend | Gate C + frontend design spec | yes | codex/research-c12-meetings-ui | MERGED | 2026-10-05 09:42 +08:00 | reviewed; Node 18 focused tests 5/5 and post-merge web build passed | 6dc1740 / 62c35b7 / merge 9fcbaf3 |
| C13 | Projects/competitions frontend | Gate C + frontend design spec | yes | codex/research-c13-projects-ui | MERGED | 2026-10-05 10:00 +08:00 | reviewed after focused test fix; Node 18 view-model tests 3/3 and branch web build passed | e918eda / feb8ff2 / 8383f9e / merge ceab8a4 |
| C14 | Professor document managed-section sync/template structure | C06 + C07; preferably Gate C; frontend design spec | no | codex/research-c14-document-sync | MERGED | 2026-10-05 15:02 +08:00 | final review passed; post-merge Node 18 managed-sync 3/3, C15 importer regression 6/6, and API build passed | bedfc95 / merge c07c46d |
| C15 | Seed/import/admin completion | C03-C08 stable | limited | codex/research-c15-seed-import | MERGED | 2026-10-05 10:12 +08:00 | reviewed after idempotency fix; Node 18 importer tests 6/6 and API build passed | e3b58f7 / fix c8cafaf / merge f4c1179 |
| C13R | Projects Hub Revision + final research permission backend | C14 + C15 on latest master; final UI reference and competition Excel | no | codex/research-c13r-projects-hub | MERGED | 2026-10-05 19:23 +08:00 | independent review fix verified; focused backend+view-model 30/30, API/web builds, and full product acceptance passed | 6716245 / 3b79160 / f4791ce / merge 7426537 |
| C16 | Integration/E2E/regression fixes | Gate D after C13R | no | codex/research-c16-integration | IN_PROGRESS | 2026-10-07 | Mobile back-route control implemented; real 375×812 / 320×568 browser acceptance remains | pending checkpoint |
| C17 | Release preparation/acceptance docs | Gate E | no | codex/research-c16-integration | REVIEW_READY | 2026-10-07 | Documentation is prepared; final Gate E mobile evidence and shared test-site coordination remain | pending checkpoint |

## Gate Status

| Gate | Status | Last Check | Evidence / Blocking |
|---|---|---|---|
| A | PASSED | 2026-10-04 13:02 +08:00 | C01 and C02 accepted/merged; Node 18.20.2, npm ci, real build and V1 contract verified |
| B | PASSED | 2026-10-04 14:09 +08:00 | C03 merged; 20-table schema, shared types/errors/pagination, idempotence, empty DB, regression and API smoke verified |
| C | PASSED | 2026-10-05 00:28 +08:00 | C04-C09 merged; central routes, KnowledgeRef DTO, professor-document ACL reconciliation integrated at 6e94017; Node 18 build, 37/37 regression and 2/2 integration smoke passed |
| D | PASSED | 2026-10-05 19:23 +08:00 | C10-C15 and C13R all MERGED on master (C10 c4cbfc3, C11 d2827e9, C12 9fcbaf3, C13 ceab8a4, C14 c07c46d, C15 f4c1179, C13R merge 7426537 from base 515238b that already contained C14/C15); four module pages load, professor card enters universal document, permission chain (bootstrap/grant/revoke/capabilities/ownership 403) verified, managed-section sync triggers with idempotent re-sync, KnowledgeRef without target degrades without 404; final Excel 7d0c0a8 and UI reference 87b7ca6 on master |
| E | FAILED | 2026-10-07 | 新增 Mobile back-route control 已实现并通过 web typecheck；Computer Use 当前未暴露浏览器 tab，须完成 375×812 / 320×568 的真实路由回退验收后才能恢复 PASS。`build:web` 按用户指令不执行。 |

## Frontend Design Input Gate

- Required file: `docs/research-space/frontend-design-spec.md`.
- Current state: provided and fully read by M0 on 2026-10-04 01:12 +08:00. It is the final visual/interaction specification.
- This is a targeted block for C09-C14 only. It is not a blocker for C01-C08, Gate A, C03, Gate B, or the C04-C08 backend parallel stage.
- C02 `domain-contract.md` has been compared with this specification by its worker and independently reviewed by M0. No hard conflict was found; the frontend-design compatibility input is cleared. C09-C14 remain `WAITING` only for their original dependency Gates.
- Before any frontend worker starts, it must read all four documents: `existing-iwiki-contract.md`, `domain-contract.md`, `frontend-design-spec.md`, and `master-orchestration-plan.md`.
- No frontend worker may invent the visual design, page layout, card structure, or interaction details from prose requirements before this gate is cleared.
- Confirmed design constraints: four modules live in the research-space left navigation with no duplicate top navigation; no professor detail page; professor cards/names go directly to the bound universal document; dynamic direction data; existing iWiki components/styles/mobile navigation are reused; KnowledgeLink degrades to non-clickable text; managed document sections are limited to recruitments and project/competition updates while manual sections are protected.

## M0 Notes

- C00 artifact reviewed against `master` at `5cde4d4`; no obvious stale contract requiring repeat reconnaissance.
- The system default remains Node `22.19.0`, but C01 verified the exact Node `18.20.2` official portable runtime and completed `npm ci`, root build, and 107/107 existing tests in the correct workspace contexts.
- Gate A passed after C01 and C02 were accepted and merged; C03 is unlocked.
- C03 started in its dedicated local worktree at 2026-10-04 13:04 +08:00; it is the only worker authorized to modify the central DB initialization wiring in this stage.
- M0 resolved a C02 handoff count typo: the frozen contract defines 20 research tables (3 + 3 + 7 + 7), not 19. C03 must implement all 20; no table or contract behavior was removed.
- C03 passed M0 review and was merged locally at `706af43`; Gate B passed. C04-C09 are unlocked. With three worker slots available, M0 prioritizes the C04/C06/C07 critical backend path first and keeps C05/C08/C09 `READY` for the next available slots.
- C04, C06, and C07 started concurrently in dedicated local worktrees at 2026-10-04 14:23 +08:00. Their scopes are partitioned by module; C04 owns the shared research-space access helper, and M0 owns final global router mounting to avoid cross-worker conflicts.
- The prior high-performance model workers stopped after reaching their usage limit. Luna is continuing regular implementation on C04 and C06 and started C09 after its local worktree was created. Existing C07 edits are preserved for Sol High architecture review; no C07 finalization or merge is authorized under Luna. C14 and C16 remain waiting for Sol High implementation/acceptance. C05 and C08 remain READY for the next available worker slots.
- Current tool exposes subagents, not independent Codex conversations. Active C04/C06/C09 were spawned with explicit `gpt-6-luna` / `medium` overrides; the live-agent listing exposes no runtime model/effort fields, so runtime confirmation is unavailable. The requested GPT-5.6 Terra Medium is not among the model override choices exposed to this session. C07 is not active; its previous follow-up inherited the parent model and cannot be introspected. M0 runtime model/effort is likewise not exposed. Do not represent any target model as applied unless a future worker is explicitly spawned with that available override or an independent session reports it.
- C04 and C09 Luna workers were interrupted before handoff/commit on 2026-10-04 18:28 +08:00. Their uncommitted files remain intact in their dedicated worktrees. Root direct-child thread capacity prevented spawning C07; M0 asked the still-running C06 worker to create a nested C07 worker with explicit `gpt-5.6-sol` / `high` when it reaches a safe boundary.
- C06 successfully spawned nested worker `/root/c06_luna/c07_sol_high` for C07 at 2026-10-04 18:33 +08:00 with requested override `gpt-5.6-sol` / `high`. The live-agent interface confirms the worker is running but does not expose actual runtime model/effort, so both actual fields remain `UNKNOWN`.
- At 2026-10-04 18:34 +08:00 the user confirmed an independent top-level GPT-5.6 Sol High C07 session is running and exclusively owns the C07 worktree. M0 immediately interrupted `/root/c06_luna/c07_sol_high` and instructed C06 to stop all C07 activity. M0 will not spawn C07 again and will wait for `handoffs/C07.md` before review/local merge.
- C04 and C09 resumed at 2026-10-04 18:36 +08:00 in their existing worktrees with all prior edits preserved. Together with C06 they fill the three internal worker slots; C05/C08 will be started when a slot opens.
- C07 Sol High final review inspected the real `5073400..a823e93` diff and reran 7/7 focused tests. Review result is `NEEDS_CHANGES`: require public Page visibility for existing bindings and align `GET /professors/:id/document` to the direct DTO expected by C04/C09. Detailed evidence is in `handoffs/C07-review.md`; C07 was not merged.
- C04, C06, and C09 passed M0 review and were merged locally at `8f42352`, `f9812c4`, and `b649d29`. C05 and C08 then started in new dedicated worktrees from current master; C05/C08 plus the C07 focused repair are the remaining Gate C inputs.
- At 2026-10-04 23:31 +08:00 M0 rechecked the real local state: `master` is clean at `1661bfd`; C05 and C08 preserve their `b649d29` worktrees and are assigned to active low-cost workers; their runtime model/effort remain `UNKNOWN` because the agent interface does not expose them. C07 remains exclusively owned by the independent Sol High session, with focused edits in the reviewed route, adapter, and adapter test files; M0 did not modify or respawn C07.
- C08 passed M0 review and 5/5 focused Node 18 tests, including authenticated fallback behavior, forbidden/deleted target non-disclosure, batch cap, and administrator lifecycle. It was merged locally at `502069f`; central router mounting and the C04 direction DTO resolver call remain M0 integration work before Gate C.
- C05 commit `6654212` was not merged after M0 found a public `status=active` privacy bypass, a missing weekday filter, and route shapes that cannot satisfy the frozen `/groups`, `/meetings`, and `/admin/meetings` paths. Detailed findings are in `handoffs/C05-review.md`; the original worker owns the focused repair.
- C05 fixed all four review findings in `06fb49e`. M0 inspected the focused diff and reran the Node 18 suite (3/3): public filters remain fail-closed, weekday validation works, and the three composable routers match `/groups`, `/meetings`, and `/admin/meetings`. C05 was merged locally at `05609ef`.
- C07 fix `f1fa2d0` closed both review blockers: professor Pages must remain public and the GET document endpoint returns the direct DTO. M0 reran the Node 18 focused suite (8/8), confirmed the prior ACL/manual-content/managed-section/C14-boundary findings remain valid, and merged C07 locally at `2b262aa`. Gate C now waits only for central route and cross-module integration verification.
- Gate C passed after local integration commit `6e94017`: C04-C08 routers are mounted through the C07 research router; C04 professor document DTOs use the C07 authority; direction DTOs use the C08 resolver; professor user-binding changes reconcile C07 Page editors. Node 18 API build passed, the research regression suite passed 37/37, and new central-route/ACL smoke passed 2/2. C10/C11 and explicitly configured Sol High C14 started; C12/C13/C15 are READY for subsequent slots.
- C14 final review accepted the existing independent implementation and the previously inspected `6e94017..bedfc95` diff with no new blocker. C14 was merged locally at `c07c46d`; the automatic merge preserved both C14 sync routes and C15 import routes. Post-merge Node 18 checks passed: managed sync 3/3, importer regression 6/6, and API build.
- Final product inputs are now present on master: four UI references at `87b7ca6` and the tracked competition workbook at `7d0c0a8`. The resulting C13R Projects Hub Revision is the only remaining feature task before Gate D; C16 remains locked until C13R is reviewed and merged.
- The final permission supplement supersedes earlier ambiguous manager/publisher language. C13R now also owns the complete backend role membership, capabilities, ownership ACL, user-search/grant/revoke APIs, first-admin bootstrap path, and focused permission tests. Full permission-management UI may be completed in C16, but Gate D cannot pass with a backend that requires permanent manual database or frontend hardcoding.
- C13R passed independent review after fix `f4791ce` (C03 schema-reset regression now covers the additive C13R tables; `resetDatabase` cleans them). The branch was merged locally into `master` at `7426537` with no conflict and no remote operation. Gate D was recalculated from real commit ancestry, handoffs, and focused test evidence, and passed at 2026-10-05 19:23 +08:00. C16 is unlocked from latest master; its P0 acceptance must include the research_admin permission-management UI built on the C13R `capabilities`/`permissions` APIs (user search, grant/revoke, last-admin protection), with no frontend hardcoding of the current user's identity.

## Active Worker Runtime Requests

| Task | Status | Requested model | Actual model / effort | Branch | Worktree | Review result |
|---|---|---|---|---|---|---|
| C14 | MERGED | GPT-5.6 Sol High | implementation user-confirmed Sol High; runtime metadata was not exposed to M0 | codex/research-c14-document-sync | `C:\Users\huang\iwiki-worktrees\c14-document-sync` | final review passed; merge `c07c46d` |
| C13R | MERGED | GPT-6 Luna Medium | implementation by prior Codex worker; independent GLM review of 515238b..3b79160 plus fix f4791ce; runtime metadata not exposed | codex/research-c13r-projects-hub | `C:\Users\huang\iwiki-worktrees\c13r-projects-hub` | review fix verified; merge `7426537` |
- C02 passed M0 review and was merged locally at `5eef45c`; its V1 contract is frozen for downstream workers. Frontend design compatibility is confirmed.
- Backend progression remains active while frontend tasks wait for their normal Gates and the C02/design compatibility check: Gate A -> C03 -> Gate B -> C04-C08.
- Highest-priority Git safety boundary: all work remains local. Remote writes (`push`, remote branch/tag creation, PR/MR creation, release upload, or remote repository API/settings mutation) are forbidden without separate explicit user authorization. Any task that genuinely requires a remote write must become `BLOCKED` and wait for the user.
