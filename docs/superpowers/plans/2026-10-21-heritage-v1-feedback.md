# Heritage V1 Feedback Implementation Plan

> **For agentic workers:** Execute the following owned workstreams with the dispatching-parallel-agents workflow; each owner reads the spec and its task brief, writes failing behavioral tests, implements, and reports evidence. Integration and independent review remain sequential.

**Goal:** Deliver the user-approved organization heritage v1 feedback across hierarchy, scoped management, applications, privacy, personal home, history and presentation.

**Architecture:** Keep existing SQLite memberships and department adjacency model. Centralize recursive scope and person privacy on the server, expose stable opaque person references, and drive the frontend from those server contracts. Keep separate UI components for drill-down chart, profile, materials and evaluation.

**Tech Stack:** Express, TypeScript, better-sqlite3, Vue 3, node:test, happy-dom.

**Spec:** `docs/superpowers/specs/2026-10-21-heritage-v1-feedback.md`

## Global Constraints

- Only heritage features change. Preserve student union department relationships.
- Do not change login/global wiki identity behavior. Never reveal another person's Market identity through heritage responses/exports.
- Preserve records, ratings, original documents and other appointments. No production deployment or mainline merge.
- Commit author: ItsCh1pmunk <chenxx327@mail2.sysu.edu.cn>.
- No new dependencies, no secrets or live database commits.

### Task 1: Server scope, profile, applications, privacy and history

**Files:** `apps/iwiki-api/src/services/heritage/*.ts`, `apps/iwiki-api/src/routes/heritage.ts`, dedicated new `v1-feedback.test.ts`, API documentation.

**Interfaces:** Produce all additions in spec; communicate exact response shapes before frontend integration. Preserve current department_leader storage, expose nested leadership through assigned department.

- [ ] Add failing tests with in-memory SQLite: parent leader manages child but cannot manage sibling; removal ends only selected appointment and rejects stale department; mandatory realName applications; multiple appointments; test-only self approval; opaque member IDs round trip to timeline; record edit history and private protection.
- [ ] Run `node --import tsx --test apps/iwiki-api/src/services/heritage/v1-feedback.test.ts` and record missing-feature failures.
- [ ] Implement recursive scope, removal/profile/leave/history APIs and privacy serialization; use optimistic versions and transactions. Add academicYear snapshot filter, simple rating API support if needed, document contracts.
- [ ] Run all heritage API tests and API TypeScript build. Update only tests whose previous expectations directly contradict approved behavior.

Example behavioral assertion:
```ts
assert.equal(access.leads('parent-leader', 'student-union', childDepartment.id), true);
assert.equal(access.leads('parent-leader', 'student-union', siblingDepartment.id), false);
```

### Task 2: Drill-down atlas and activity overview

**Files:** `BlueHubAtlas.vue`, `AtlasTreeBranch.vue`, `atlas-tree.ts`, new atlas-only components/test file. Do not edit shared types/api/store or other owners' files.

**Interfaces:** Consume existing api plus removal/year/test-role contracts above (request shared methods from coordinator). Chart scope uses route query `department`; activity overview is a view switch in same scope. Use response person refs as opaque strings, never assume OAuth ID syntax.

- [ ] Add failing component/behavior tests: organization page contains leader(s) and direct departments, no descendant people until entered; department page and breadcrumbs; confirmed removal; narrower viewport without horizontal chart; activities route to details.
- [ ] Implement current-scope hierarchy, leader cards, direct member list and department entry cards. Keep relevant edit controls, root add-child button and scoped move/rename/delete controls. Member modal includes confirmation and stale-safe refresh. Remove artificial collaboration grouping without deleting anyone.
- [ ] Add academicYear filter, activities timeline and existing create activity dialog entry; responsive layout follows current tokens and document reference.
- [ ] Run focused tests/build; report exact API additions required and files changed.

### Task 3: Résumé, simple ratings, school years and class materials

**Files:** `BlueHubPerson.vue`, `BlueHubArchivePerson.vue`, `BlueHubEvaluations.vue`, `BlueHubLibrary.vue`, `BlueHubOrganizations.vue`, new focused date/class helpers/tests. Do not edit api/types/store/router/layout/join/profile or atlas.

**Interfaces:** Consume server person refs and existing APIs; request new types/methods from coordinator. Shared helper `academic-year.ts` exports `academicYearForDate(date:string):number|null`, `academicYearLabel(year:number):string`, `academicYearRange(year:number):{periodStart:string,periodEnd:string}`; `department-path.ts` helper is coordinator-owned to avoid overlap.

- [ ] Add meaningful tests for September boundary, class parent filtering, simple rating persistence, multi-appointment profile switching and authorized leader record edit history.
- [ ] Simplify teacher ratings for live and archived people to same 3-option action; preserve period deep links and existing evaluation export. Refine résumé details/activity list; show all appointments and clear selected context.
- [ ] Add material academicYear grouping (newest first), year→class cascade and helpful organization cards. Keep archive original downloads and access handling.
- [ ] Enable delegated non-private record editing and read-only history display; guard owner-only delete/upload and visibility changes.
- [ ] Run relevant tests/build, report evidence.

### Task 4: Personal home, applications, frontend contracts and test identities

**Files:** `types.ts`, `api.ts`, `store.ts`, `BlueHubLayout.vue`, `BlueHubJoin.vue`, new `BlueHubProfile.vue`, `department-path.ts`, heritage route registration, new tests.

**Interfaces:** Consume Task 1 contracts, provide shared helpers/methods to Tasks 2/3. Add profile route `bluehub-profile` visible to every role. Test role key `department:<id>`.

- [ ] Test mandatory realName, forbidden placeholder, grade/class cascade, deep department path, multiple memberships and approval/leave actions.
- [ ] Implement profile info and action cards, requests/status and approval controls, leadership scopes and department test role selector.
- [ ] Ensure join form reads current departments after rename and shows explicit path, realName required, chosen scope valid, no duplicate active appointment blockage for other roles.
- [ ] Reconcile shared DTOs and API methods; role-aware navigation and current-organization selection must follow user intent across pages.
- [ ] Run focused UI tests and fix only changes attributable to approved requirements.

### Task 5: Integration, review and delivery

**Files:** all changed heritage code, docs, evidence outside repo.

- [ ] Run full heritage API/UI tests, acceptance script and `npm run build`; record evidence.
- [ ] Independent review on security, completeness and stale-state controls, then fix findings and rerun affected tests.
- [ ] Commit with configured author, push feature branch, create a reviewable PR with clear base/dependency context.
- [ ] Deploy same commit to test only; validate live teacher/leader/department/member views and restore original test-account role. Check academic year/class view, application/approval, privacy and withdrawal/removal on isolated temporary fixtures, clean fixtures.
- [ ] Report PR, test release, checks and any actual remaining limitation. Do not merge or deploy production.
