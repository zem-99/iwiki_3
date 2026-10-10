# Selective research source import

This package imports the audited content closure from commit `39e9ea0c9965a63a4ca57b4d9076e81ebc4e003b` into an already initialized target database. It contains the unchanged logical snapshot, its 14 verified original upload assets, and the authentic tracked smart-bed DOCX. `provenance.json` records filenames, sizes and SHA-256 hashes. The importer pins both snapshot checksums and the DOCX hash rather than trusting an editable manifest alone.

The closure is **132 native Pages and 476 total selected content rows**, including 120 competition-catalog rows. An initialized release already contains the same 120 catalogue rows: exact matches are skipped and the first application inserts 356 rows plus the dedicated Space. Source IDs and joins are retained. No source users, ACLs, grants, demo team post/role, managed-section state, catalog-import state, sync logs or import-run rows are imported.

The importer uses only INSERT. Every existing primary-key row must match all imported columns exactly; a differing row aborts. SQLite enforces natural keys and constraints in the transaction; a duplicate live Page title also aborts. It validates target users, an existing platform-admin actor, team identity, and dedicated public/nonpersonal/viewer Space policy on every run. Existing Space metadata is preserved after policy validation. Existing native Pages, revisions, users, memberships, ACLs, military, course and organization rows are never updated.

## Source-correct transformations

- September 17 meeting is inactive with validity ending on September 17. The October 12 meeting remains active/public and valid for October 12 only. The unchanged snapshot retains the original export metadata and unsupported extended date for audit comparison.
- Smart-bed project becomes completed. Its stale “开放项目” projection is removed only from the newly imported 黄翰 Page, in both Markdown and rich-document representations. Historical project facts, role quantities, contact and citations remain. The project’s sentence “不再显示为正在招募” remains intact. The business details’ obsolete “正在招聘” status becomes historical.
- The missing `muvsgifp-cec22c276391.pdf` embed is replaced only in the new project Page by a download of the hash-verified authentic DOCX. No PDF is manufactured. The original tracked source note is preserved in `smart-bed-SOURCE.md`.
- Only the three exact unwanted disclaimer sentences listed by the audit are removed from selected string fields and rich-document text. Actual source boundaries, paper citations and authentic teaching-event facts remain.
- The five unresolved `page-course-*` links become plain displayed course names in Markdown and rich text. No course placeholder Pages or author/permission binding is created. This import deliberately uses the audited acceptable plaintext option.
- Localhost upload URLs become `/api/uploads/files/...`; internal native links use the caller’s target Space ID. Source managed hashes/blocks/watermarks are removed from new `page_config`; no operational managed-state rows are cloned.
- New native Pages use the existing caller-supplied admin editor, public visibility, published=1, allow_all_edit=0, permission_mode=custom, latest_rev_no=0, view_count=0, and no deletion metadata. Their revision baseline matches native new-Page creation. The caller’s owner ID is attribution for new Space/business rows; it does not create management rights.

## Isolated tests and copied-database verification

From the repository root, after the normal API build:

```bash
python3 -m unittest discover -s apps/iwiki-api/scripts -p test_research_selective_import.py -v
python3 apps/iwiki-api/scripts/verify-research-selective-import-offline.py \
  --offline-source /absolute/private/offline-before.db \
  --owner-id "$RESEARCH_IMPORT_OWNER_ID" \
  --actor-id "$RESEARCH_IMPORT_ACTOR_ID" \
  --team-id "$RESEARCH_IMPORT_TEAM_ID"
```

The second command opens the source read-only, makes a consistent SQLite backup in a newly created temporary directory, and invokes the release’s schema/catalog initializer **only on that temporary copy**. It then exercises dry-run, apply, read-only verify and exact rerun, retaining four JSON evidence reports and offline backups in that private directory. It expects 356 new rows and 120 exact seed-catalog skips initially, then 476 skips on verification/rerun. It never initializes or mutates its input database or a live environment. Do not commit or copy the private offline database into the source package.

## Reviewed operator application

The controller owns actual target initialization, application, configuration and publication. These commands are instructions, not evidence that live application occurred.

1. Build and review the integrated release and create deployment artifacts with the deployment tool’s **`--no-data`** option. Preserve existing database/upload volumes and `.env` secrets. Confirm the test container’s data/upload mounts and record the previous release. The formal/production environment must remain unchanged.
2. Keep `RESEARCH_PROFESSOR_SPACE_ID` and `RESEARCH_SYNC_ACTOR_USER_ID` unset while the integrated API initializes its research schema and the real catalogue. Do not set research bootstrap credentials, create roles or change memberships. The importer will refuse an uninitialized target; it never performs schema initialization itself. Quiesce target writers during the reviewed application so rollback remains safe and protection reports are easy to compare.
3. Make a private, consistent offline SQLite backup of this initialized target and run `dry-run` against that copied database. Supply the actual existing upload directory for read-only collision inspection. Review selected counts, corrections, exact catalogue matches, source/asset closure, identity checks, and preservation proof before applying.

Generic CLI invocation (all target IDs are provided by the operator or `RESEARCH_IMPORT_*` environment variables):

```bash
python3 apps/iwiki-api/scripts/research-selective-import.py dry-run \
  --database /absolute/private/initialized-offline.db \
  --upload /absolute/existing/target-upload \
  --space-id "$RESEARCH_IMPORT_SPACE_ID" \
  --space-name "$RESEARCH_IMPORT_SPACE_NAME" \
  --owner-id "$RESEARCH_IMPORT_OWNER_ID" \
  --actor-id "$RESEARCH_IMPORT_ACTOR_ID" \
  --team-id "$RESEARCH_IMPORT_TEAM_ID" \
  --report /absolute/private/new-dry-run-report.json
```

For the already reviewed test target, the controller proposed `space-research-20261009`, attribution owner `user-oauth-948`, existing admin editor/sync actor `user-oauth-561`, and `team-default`. These are operator arguments, not service defaults. Revalidate them at execution. The current reader receives no research admin/publisher rights and no extra platform/team membership.

4. Run the same CLI with `apply`, pointing `--database` at the initialized target and supplying **a new private `--backup` filename** and a new report path. The package path defaults to this source directory and may be supplied with `--package` when executing outside the checkout. Never use the legacy snapshot apply script or a full database restore as an import method.

The CLI resolves both `--backup` and `--report` paths and reserves a new report file exclusively before import. Use distinct private paths, including when one argument is relative. If import aborts, its own empty report reservation is removed. If the CLI instead says **`import committed; report write failed`**, the database and assets have already committed: keep the JSON printed to stdout, run `verify` against the target, and inspect the private before-apply backup. Do not interpret that status as rollback or immediately retry `apply`.

```bash
python3 apps/iwiki-api/scripts/research-selective-import.py apply \
  --database /absolute/target/iwiki.db \
  --upload /absolute/existing/target-upload \
  --space-id "$RESEARCH_IMPORT_SPACE_ID" \
  --space-name "$RESEARCH_IMPORT_SPACE_NAME" \
  --owner-id "$RESEARCH_IMPORT_OWNER_ID" \
  --actor-id "$RESEARCH_IMPORT_ACTOR_ID" \
  --team-id "$RESEARCH_IMPORT_TEAM_ID" \
  --backup /absolute/private/new-consistent-before-apply.db \
  --report /absolute/private/new-apply-report.json
```

Asset hashes and collisions are checked first. All 15 assets are copied into a private staging directory on the upload filesystem before target SQL mutation. `BEGIN IMMEDIATE` holds the target writer lock; a second read-only connection makes a consistent backup before INSERT. The selected closure, constraints and preservation proofs are verified inside that transaction. Asset installation uses exclusive hard links and never overwrites a same-named file, including a file created after preflight. A differing raced file aborts. Only after assets are verified does the transaction commit. On ordinary failure, SQL rolls back and only files installed by this invocation are removed, using inode identity to protect concurrently replaced files. Staging is removed on success or failure.

5. Run `verify` with the same target identifiers, database and upload paths. It opens SQLite with `mode=ro`, uses a read transaction, checks all selected rows and assets exactly, and performs no initialization, synchronization or role grants. Exact rerun of `apply` is safe only while selected imported rows remain identical; use a new backup path each time. Legitimate later human edits deliberately cause exact-source verification/rerun to abort rather than overwrite them.
6. After successful application, set only the exact reviewed `RESEARCH_PROFESSOR_SPACE_ID` and `RESEARCH_SYNC_ACTOR_USER_ID` fields while preserving `.env` secrets. The release already packages API resources in `dist/research-assets`; use that default. Do not set stale `RESEARCH_DATA_DIR=/app/research-data` or automatic bootstrap credentials. Publish/restart through the deployment console, check release/health, and confirm the formal release stayed unchanged.
7. Perform browser checks as the normal reader and the authorized publisher: faculty/directions/Papers, native linked documents and 15 downloads, archived/upcoming meetings, completed smart-bed project, empty/deliberately absent image slots, source citations and existing static research QA/documents. Recheck military, course and organization flows and confirm no new research role memberships or source demo team data. Any later controlled managed-section initialization belongs to the release workflow; do not seed it with source operational hashes.

## Preservation evidence and rollback

JSON reports include the source fingerprint, per-table insert/skip counts, existing/new FK violation counts, and preservation hashes for every preexisting physical table. All preexisting row hashes must remain present with the same multiplicity; unrelated tables must match exactly. SQLite schema hashes must match. The `vec0` virtual table is proven through its physical shadow tables, which are included. Existing FK violations are recorded as a baseline; introducing any new violation aborts. Newly selected FK and page/asset references must be closed independently of that baseline.

For a process or host crash, SQLite recovers the uncommitted transaction, but files linked just before commit may remain as exact package-owned orphan uploads. Keep writers stopped, inspect the report/backup and all 15 hashes, and either rerun the importer or restore the reviewed private backup while stopped. A restore must account for SQLite `-wal`/`-shm` sidecars and use the platform’s normal consistent recovery procedure; never replace a running database. Remove only confirmed package-owned new uploads that did not exist before the attempt. Do not remove existing or different-byte files. A successful committed import can be rolled back using its backup only while subsequent writes are quiesced and the controller has reviewed the rollback scope. Keep backups private; never commit, SCP, or publish a live DB.
