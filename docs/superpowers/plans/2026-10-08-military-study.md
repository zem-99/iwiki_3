# Military Study Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development to implement this plan task-by-task. Do not spawn helper agents from a worker. Controller owns all review seats.

**Goal:** Add a small military-study entry on the homepage, a usable choice-question practice area, and a real authenticated resource upload area, matching the existing module layout.

**Architecture:** Bundle an attributed source snapshot for quiz content and isolate learning records by account in browser storage. A separate military-resources API stores original files privately and metadata in SQLite. Reuse document validation/preview helpers and the existing module shell without inheriting organization membership restrictions.

**Tech Stack:** Vue 3, TypeScript, existing Express/SQLite and Node tests, existing happy-dom component test helpers; no new dependency.

**Spec:** `docs/superpowers/specs/2026-10-08-military-study-design.md`

## Global Constraints

- Keep all four existing homepage modules and QA entry. Add a smaller military button.
- Route `/military`; module-sidebar layout and same-position return-home bar; responsive sidebar and keyboard navigation must work.
- Exactly two top-level sidebar functions: `选择题刷题` and `资料上传`.
- Source https://zhongshanjunli.netlify.app/; attribution 康乐解学; imported 2026-10-08. 578 choice questions: 387 single, 191 multi, 561 gradeable, 17 missing answers, 12 missing options, 79 missing explanations; 13 nonempty groups. Never invent absent options/answers/explanations. No judgment or subjective questions.
- Exact multiselect matching, reveal-only does not grade, stale/ungradeable attempts excluded, wrong questions leave current wrong list after a correct redo.
- Learning records are per-account in this browser only; graceful storage failure, no cross-device claim.
- Resource kinds `课件`, `真题`, `复习笔记`, `其他资料`; authenticated users can browse/upload; uploader or platform-admin can edit/soft-delete; max original size 50 MiB; do not create real demo data or grant platform privileges.
- Tests first; focused tests per task; controller runs full suite/build at finish. Existing baseline: 475 passed, zero failed. No new dependency, no merge, no production deployment.
- Preserve untracked organization documents. Branch `feature/military-study-20261008` starts at `dd7d284`; PR !81 is still open. Separate PR targets the PR !81 branch to isolate military diff; if !81 merges before finish, target master when it contains this base.

### Task 1: Imported question bank and practice domain

**Files:**
- Create `scripts/import-military-bank.mjs` and its test.
- Create `apps/iwiki-web/src/data/military-bank.json`.
- Create `apps/iwiki-web/src/types/military.ts`.
- Create focused modules under `apps/iwiki-web/src/utils/military/` for bank, grading, ordering and progress; domain tests alongside them.

**Inputs:** Source HTML `/tmp/iwiki-military-source.html` on the controller's Mac; a copy is supplied in this plan's ignored workspace on server. Parse only `const DATA =` JSON; never eval the source. Source SHA-256 `5d3ae495ab2c68426c1c3197426f36c0d019d24cf8d01deb382adc7fb23f23e2`.

**Interfaces produced (bind later tasks):**
```ts
type MilitaryQuestion = { id:string; groupId:string; type:'single'|'multi'; number:number; stem:string; options:string[]; answer:string[]|null; explanation:string|null };
type MilitaryGroup = { id:string; title:string; category:'chapter'|'paper'|'appendix'; count:number };
type MilitaryBank = { source:{url:string;author:string;importedOn:string;sha256:string}; groups:MilitaryGroup[]; questions:MilitaryQuestion[] };
type MilitaryAttempt = { choices:string[]; correct:boolean };
type MilitaryProgress = { attempts:Record<string,MilitaryAttempt>; groupId:string; type:'all'|'single'|'multi'; order:'sequence'|'random'; scope:'all'|'wrong'; index:number };
const militaryBank: MilitaryBank;
function isGradeable(q:MilitaryQuestion):boolean;
function gradeMilitaryAnswer(q:MilitaryQuestion,choices:string[]):boolean|null;
function orderMilitaryQuestions(questions:MilitaryQuestion[],order:'sequence'|'random',random?:()=>number):MilitaryQuestion[];
function loadMilitaryProgress(storage:Pick<Storage,'getItem'>,userId:string,bank:MilitaryBank):MilitaryProgress;
function saveMilitaryProgress(storage:Pick<Storage,'setItem'>,userId:string,value:MilitaryProgress):boolean;
```
`loadMilitaryProgress` validates untrusted data against current bank, recomputes correctness rather than trusting stored flags; malformed/corrupt/stale entries cannot count. Expose storage warning via a result or helper without throwing; document exact additional signature in report for Task 3. Record keys include account identity and a bank-version identifier. Use ordinary text/null values and immutable input data.

Also define resource shared frontend types for Task 2/3:
```ts
type MilitaryKind = '课件'|'真题'|'复习笔记'|'其他资料';
type MilitaryResourceDraft = {title:string;kind:MilitaryKind;year:number|null;note:string};
type MilitaryUpload = {id:string;originalName:string;mime:string;sizeBytes:number};
type MilitaryResource = MilitaryResourceDraft & {id:string;originalName:string;mime:string;sizeBytes:number;authorId:string;authorName:string;createdAt:string;updatedAt:string;version:number;canManage:boolean;previewable:boolean};
interface MilitaryClient {
 listResources(filters:{kind?:MilitaryKind;search?:string},signal?:AbortSignal):Promise<MilitaryResource[]>;
 upload(file:File,signal?:AbortSignal):Promise<MilitaryUpload>;
 register(draft:MilitaryResourceDraft,uploadId:string,signal?:AbortSignal):Promise<MilitaryResource>;
 update(id:string,draft:MilitaryResourceDraft,version:number,signal?:AbortSignal):Promise<MilitaryResource>;
 remove(id:string,version:number,signal?:AbortSignal):Promise<void>;
 file(id:string,preview:boolean,signal?:AbortSignal):Promise<Blob>;
}
```

- [ ] Write tests before implementation. Examples of required real assertions:
```ts
assert.equal(bank.questions.length,578);
assert.equal(bank.questions.filter(isGradeable).length,561);
assert.equal(gradeMilitaryAnswer(multi,['A']),false);
assert.equal(gradeMilitaryAnswer(multi,['B','A']),true);
assert.equal(gradeMilitaryAnswer(missing,[]),null);
```
- [ ] Run focused Node tests to observe the missing feature failures; capture commands/results in report.
- [ ] Implement importer (input/output CLI args, JSON.parse rather than eval, stable IDs, actual source provenance, grouping/filtering/null normalization). Generated data must match extracted content exactly.
- [ ] Implement domain helpers and storage normalization; test tampered flags, wrong account isolation, unknown IDs, duplicate/invalid choices, denied storage, shuffle not mutating source/order stable when caller retains array.
- [ ] Run focused tests, check diff, self-review and commit only this task's files. Report exact exports and tests to `task-1-report.md`.

### Task 2: Military resource API and frontend client

**Files:**
- Create `apps/iwiki-api/src/services/military-resources/{contracts,schema,service,files}.ts` and focused tests.
- Create `apps/iwiki-api/src/routes/military-resources.ts` and route tests.
- Modify `apps/iwiki-api/src/index.ts` for `/api/military-resources` startup.
- Create `apps/iwiki-web/src/services/military-api.ts` implementing Task 1's MilitaryClient; tests for request/response behavior where useful.
- Extract a narrowly shared helper from existing file validation/preview code if necessary, preserving organization behavior and running affected regression tests. Do not inherit organization membership checks or call public legacy upload routes for private originals.

**Consumes:** Task 1 resource fields/MilitaryClient from `apps/iwiki-web/src/types/military.ts`.
**Produces:** Router factory `createMilitaryResourcesRouter({db,privateRoot,authMiddleware,isAdmin,forbiddenRoots?,convertOffice?})` and exported frontend `militaryApi:MilitaryClient`.

**HTTP contract:**
- `GET /resources?kind=&search=` → resource array, authenticated.
- `POST /uploads` raw bytes + URL-encoded X-Filename → MilitaryUpload, 201. User-bound unregistered receipt; max 50 MiB, max five successful uploads/user/minute, allowed verified PDF/Word/PPT/raster image/ZIP. Reject active content and misleading extensions.
- `POST /resources` JSON `{title,kind,year,note,uploadId}` → resource, 201. Receipt must belong to this actor; one receipt binds to at most one resource. Retrying the same registration with identical metadata returns that record; different metadata conflicts. No second file needed on retry.
- `PUT /resources/:id` JSON `{title,kind,year,note,expectedVersion}` → resource; owner/admin only, version mismatch 409.
- `DELETE /resources/:id?expectedVersion=N` → success; soft delete; owner/admin only, deleted file endpoint inaccessible.
- `GET /resources/:id/file` and `/preview` → verified original/PDF-or-image preview with auth, nosniff, private no-store and safe disposition. Office falls back to original download if converter unavailable; accurate typed preview-unavailable response; do not return file bytes as JSON.
- Fields validated server-side: title trimmed/nonempty max 200 characters; note max 2000 characters; year null or integer 1900–2100; kind exact whitelist; query limit/valid keys. Limit metadata JSON to 32KiB; unknown keys rejected. Structured `{error:string}` and useful 400/401/403/404/409/413/429/503 responses.
- Private root under IWIKI_DATA_DIR `military-uploads`, separate from public/static roots. SQLite remains authoritative. A failed request cannot delete a different request's registered file; request-specific originals are acceptable without deduplication. File permissions/private root, no path traversal/symlink originals. Atomic persistence and quota recheck, bounded conversion concurrency/atomic preview cache where converter used.
- No platform privilege/membership creation, no source-data/question changes. Authenticated user ID must exist in native users.

- [ ] Write HTTP/SQLite/temp-directory tests before route implementation. Required examples:
```ts
assert.equal((await fetch(base+'/resources')).status,401);
assert.equal((await otherUserRegister(actorAReceipt)).status,404);
assert.equal((await repeatExactRegistration()).id,original.id);
assert.equal((await staleOwnerUpdate()).status,409);
assert.equal((await nonOwnerDelete()).status,403);
assert.deepEqual(await downloadOriginal(),uploadedBytes);
```
- [ ] Observe RED; implement schema, private upload/registration lifecycle, query and maintenance handlers, and native startup/client.
- [ ] Test real original bytes, invalid signature/size, quota, ownership, idempotent registration, access after soft delete, escaping filenames/query search, preview fallback, and preservation of existing organization API behavior if helper extracted.
- [ ] Run focused API/client tests and API TypeScript build; self-review and commit. Document actual interface/status details and verification in `task-2-report.md`.

### Task 3: Homepage, module navigation, practice and resources UI

**Files:**
- Modify `apps/iwiki-web/src/views/HomeView.vue`, `src/router/index.ts`, `src/layouts/WikiLayout.vue`, `src/components/WikiHeader.vue` as needed for military module shell, keeping all existing module behavior.
- Create `src/views/MilitaryView.vue` and focused components in `src/components/military/`: navigation, practice, resource list, resource form, preview.
- Create `src/composables/military/` if a stateful flow needs a separate tested unit. Add focused DOM/flow tests using existing happy-dom and Vue patterns.

**Consumes:** militaryBank and domain helpers from Task 1, Task 2 militaryApi/MilitaryClient. Current user is the existing wiki/auth store user ID; never share records between accounts. Keep defensive injection optional for DOM tests, no fake production fixture data.
**Produces:** `/military?section=practice|resources&group=...&scope=all|wrong&kind=...` routable screen. Query normalization accepts known bank groups/kinds only and replaces invalid inputs. Sidebar selection updates URL, and mobile selection closes drawer.

- [ ] Write meaningful behavior tests before components. Check question single/multi controls, submission vs reveal-only, correct redo removes wrong item without skipping the next item, type/group changes clear transient choices, server registration retry reuses receipt, cancellation ignores stale responses, account switches reset learning state, mobile navigation dismissal and desktop keyboard exit.
- [ ] Observe RED and implement UI. Homepage military tile is visibly smaller than four module cards; do not replace QA or four-card grid. Reuse `--course-topic-*`, `ModuleReturnBar` and existing font/header/sidebar conventions. Avoid unnecessary unrelated layout refactor.
- [ ] Sidebar top-level only practice/resources; practice chapter/paper/recollection groups and wrong scope nested; resources kinds nested. Each question has type/group/title, correctly labeled inputs, submit/reveal/redo, correct answer/available explanation, progress (only gradeable submitted questions), prev/next and accessible jump card. Incomplete questions have explicit missing-field text and no enabled grading action. Random order must not reshuffle on selection/render. If storage unavailable, practice works and clearly states records cannot persist.
- [ ] Resource page loads real list and filters/search; handles loading/empty/error. Form fields title/kind/optional year/note/file, preserves values on errors, disables duplicate submit, retains upload receipt for registration retry. Display original size/author/time; owner/admin edit/delete only, soft-delete action confirmed by existing reversible UI convention. PDF/image preview and original downloads use authenticated blobs and revoke object URLs. Office preview limitation remains an actionable download state. Upload receipt/idempotency outcomes are explicit and stale fetches cannot override current filter/edit state.
- [ ] Mobile width 390px remains usable; sidebar escape/backdrop/close, focus and return-focus work; desktop Tab is never trapped in sidebar. Same-position return-home stays present. Use native dialog or proven current modal helper. No raw HTML from imported source.
- [ ] Run focused DOM/domain tests and web TypeScript/Vite build; self-review and commit. Write `task-3-report.md` including browser QA items for controller.

## Finish (controller)

- [ ] Each task receives an independent spec/quality review and scoped fixes; record commits in ledger.
- [ ] Final whole-branch review against dd7d284 and approved spec.
- [ ] Full Node suite and root `npm run build`; checks cover preserved organization/course functionality too.
- [ ] Disposable authenticated fixture preview only: validate homepage, single/multi submit, reveal, wrong redo, source missing fields, real upload/registration/retry, preview/download bytes, mobile drawer. Save screenshots using CUA.
- [ ] Commit/push feature branch, create isolated PR against current dependency branch, attach artifact (Gitee support limitation may apply), report exact checks and limitations. No unsolicited merge or live deployment.
