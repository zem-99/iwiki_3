# C16 Integration Phase 1 Handoff

## Status

Implementation and focused verification are complete. The full Web build was subsequently verified **PASS** by the user in the real Windows Node `v18.20.2` environment with `npm.cmd run build:web`, resolving the earlier sandbox-only esbuild `spawn EPERM`. Checkpoint staging/commit could not be completed in this session: Git was denied permission to create `C:\Users\huang\iwiki\.git\worktrees\c16-integration\index.lock`. No remote Git or API operation was performed.

## Takeover state

- Worktree: `C:\Users\huang\iwiki-worktrees\c16-integration`
- Branch: `codex/research-c16-integration`
- Starting HEAD: `58f578c`
- The first action was a read-only recovery using `git status`, `git branch --show-current`, `git log --oneline -15`, `git diff --stat`, and `git diff`.
- No reset, clean, restore, checkout overwrite, or discarded change was used.
- GLM left tracked edits in the research-space API/Web files and untracked permission UI, manual-body service/tests, and the four-professor data package. `apps/iwiki-mcp/bin/iwiki-mcp` appeared modified in status but has no content diff; it was left untouched.

### GLM work review

- **A — retained as correct:** C13R permission backend, permission navigation/capability direction, the real golden-sample source package, and use of the existing Page/revision save chain.
- **B — completed:** professor-manager visibility and APIs, user/document bindings, full professor form, manual-body initialization, direction mapping/import, and E2E coverage.
- **C — corrected:** the permission-client test now checks the actual `/research-space` base and method bodies instead of matching a nonexistent template literal; unauthorized permission requests are verified as 403; initialize-only now rejects any non-template manual body; clearing a professor user binding sends `null`; mixed-case relation IDs use SQLite BINARY ordering so repeat imports stay unchanged.
- **D — added:** complete C15-schema direction envelope, four-professor import/document/C14 E2E, and this handoff.

## Permission management UI

- The route is `/research-space/admin/permissions` and its navigation entry is shown only when server capabilities report `isResearchAdmin`.
- The page searches existing iWiki users by name, email, or ID; no user ID is hardcoded.
- It grants/revokes exactly `research_admin`, `content_publisher`, `meeting_publisher`, and `professor_manager`, then re-reads authoritative backend state.
- `professor_editor` is deliberately absent; editing remains a user-to-professor binding concern.
- The page does not call the protected user-search API when capabilities say the viewer is not an administrator.
- Constructed unauthenticated/non-admin permission mutations are covered by 401/403 tests; attempting a global `professor_editor` role returns 400.

## Professor administration

- `research_admin` and `professor_manager` can open the management panel and can see inactive records.
- The form supports create/edit, active/inactive, `avatarUrl`, title, organization, profile summary, homepage URL, contact summary, sort order, directions/primary direction, searchable real-user binding/unbinding, binding an existing universal document, and creating the missing universal document.
- `GET /research-space/professors/users` provides protected server-backed user search and reports existing professor bindings.
- A professor manager may provision/bind a document but does not thereby gain Page edit permission. Page ACL remains authoritative.
- No `ProfessorDetail` page or route was introduced. Cards and names continue to use the resolver-provided `document.href` for the existing Universal Document.

## Initialize-only manual body

- Added the research-admin-only endpoint `POST /api/research-space/professors/:professorId/document/initialize-manual-body`.
- A missing professor document is first created through `getOrCreateProfessorDocument`; an existing binding is reused.
- Content is saved through `getPageEditInfo` and `savePageWithMerge`, producing the normal revision and enforcing Page ACL. The implementation does not use `replaceManagedSection()` for manual content and does not write Page rows directly.
- Only the exact untouched professor template is eligible. Any added text, even a heading-only draft, fails closed with no overwrite. A second initialization also fails closed.
- The live Markdown and Tiptap nodes for the C14 headings `在研课题与本科生招募` and `项目与竞赛动态` are carried over unchanged.

## Four-professor golden sample and import

- Source package: `docs/research-space/data/mentor-golden-sample-4`.
- Professors: 吴嘉婧、黄袁、李丹、苏玉鑫.
- `scripts/build-c16-golden-import.mjs` deterministically maps the package into the current C15 schema in `c16-full-import.json`:
  - `plainDescription` contains the supplied definition/subtitle/intro without duplication;
  - structured prerequisites are rendered without dropping source fields;
  - absent undergraduate-work and display-keyword data remain empty instead of being invented;
  - all 23 source relations use their provided external keys and primary/sort metadata;
  - no `userId` is guessed.
- In an isolated real SQLite schema, dry-run completed with zero errors and rolled back all domain rows. The formal import then created 26 roots (4 professors + 22 directions), 23 links, and a second identical import reported `{ create: 0, update: 0, unchanged: 26, error: 0 }`.
- The import test exposed and fixed a pre-existing idempotency defect: JavaScript `localeCompare()` did not match SQLite BINARY ordering for mixed-case generated IDs.
- No developer/deployment database was mutated because no target data directory or authenticated deployment user was supplied.

## Universal documents and E2E

- The four professors receive exactly four bindings through `research_professor_document_bindings`, `UniversalDocumentAdapter`, and existing `pages`.
- Each golden Markdown file is initialized through the new initialize-only service.
- The resulting student-facing card DTOs are clickable and point to `/space/:spaceId/page/:pageId`; no alternate detail page exists.
- Assertions preserve all package totals: 4 professors, 22 direction records, 23 professor-direction links, 84 official paper titles, 32 selected digest titles, 4 documents, and 4 packaged avatars.
- ACL assertions cover student read/no-edit, the bound professor editing only that professor's document, administrator edit, professor-manager provisioning without Page edit access, and unauthorized permission/manual-initialize requests.
- This session exposed no browser or native application surface, so an interactive rendered click-through was not possible. The route/resolver/API/Page flow is covered by the automated E2E and frontend source tests, but a human browser smoke test remains recommended.

## C14 preservation

The E2E initializes the real manual Markdown, publishes a recruitment and an active project, runs the managed-section worker, changes both records, and runs a second managed update. After both updates it verifies:

- the complete manual body snapshot is unchanged;
- a representative official-paper title remains;
- both managed headings occur exactly once;
- v1 entries are removed and v2 entries occur exactly once;
- no duplicate section or body loss occurs.

## Verification

All commands below used `C:\Users\huang\iwiki-worktrees\.toolchains\node-v18.20.2-win-x64\node.exe` (Node `v18.20.2`). Test files were executed one at a time because this sandbox also denies the Node test runner's worker-process spawn when multiple files are passed together.

- Focused backend tests: **34/34 passed**
  - import: 7/7
  - professor/direction: 2/2
  - UniversalDocumentAdapter: 9/9
  - C14 managed-section sync: 3/3
  - initialize-only: 4/4
  - four-professor golden E2E: 1/1
  - permission/project routes: 6/6
  - central research-space integration: 2/2
- Focused frontend tests: **11/11 passed**
  - permissions: 5/5
  - professor admin/card behavior: 6/6
- `npm run build:api`: **passed** under Node 18.20.2.
- Web TypeScript/Vue build phase (`vue-tsc -b apps/iwiki-web/tsconfig.json`): **passed** under Node 18.20.2.
- Full `npm.cmd run build:web`: **passed**, manually verified by the user in the real Windows Node `v18.20.2` environment after the sandbox-only `spawn EPERM` result. It was not rerun during this closeout.
- `git diff --check`: passed on the complete worktree diff after the user confirmed the Web build.
- Final staging attempt: `git add -A` was denied while creating the shared worktree `index.lock`; therefore no staged diff or checkpoint commit exists in this session. The full unstaged source diff and file inventory were reviewed; retry `git add -A`, `git diff --cached --check`, final staged diff review, then commit from an environment allowed to write the repository Git metadata.

## Remaining C16 work / blockers

- Retry the local checkpoint operation in an environment with write access to the shared Git metadata: stage the reviewed C16 changes, inspect the staged diff, and commit.
- Perform an authenticated browser smoke test for the permission page, professor-management panel, and four card-to-document clicks if a live app/database is available.
- The current deployment user was not identifiable from this isolated worktree. If the target database has no research administrator, it still needs the documented one-time local `research_admin` bootstrap before the UI can be used.
- Do not start C16 Phase 2 as part of this checkpoint.

## Remote-operation statement

No push, force-push, remote branch/tag, PR/MR, release, remote API write, or other remote code synchronization was performed.
