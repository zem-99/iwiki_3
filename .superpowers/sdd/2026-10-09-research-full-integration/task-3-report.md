# Task 3 selective research import — isolated verification report

## Delivered scope

- `apps/iwiki-api/scripts/research-selective-import.py`: pinned, selected INSERT-only importer; required caller IDs; existing-admin/editor validation; dedicated public/nonpersonal/viewer Space policy; exact row idempotency and collision abort; FK/page/asset closure; transaction and consistent backup; staged/exclusive no-overwrite upload installation; rollback; read-only verification; dry-run on a disposable copy of a read-only connection.
- `apps/iwiki-api/scripts/test_research_selective_import.py`: 13 isolated tests against real SQLite and the release schema DDL, with authentic source assets.
- `apps/iwiki-api/scripts/verify-research-selective-import-offline.py`: repeatable copied-database dry-run/apply/verify/rerun check. The release schema/catalog initializer is invoked only on a new tempfile copy, with no configuration or role-bootstrap import.
- `docs/research-space/selective-import/`: unchanged audited snapshot, 14 exact manifest assets, authentic original smart-bed DOCX, source note, pinned provenance manifest and controller/operator application/rollback instructions.

The selected source closure is 476 total content rows, including 132 native Pages and 120 competition-catalog rows. Native IDs and page joins are retained. The September 17 meeting is archived, October 12 remains a single dated meeting, smart-bed becomes completed, its stale imported faculty projection is removed, exact unwanted disclaimer sentences are suppressed, unresolved fake course links retain plain names, and the broken PDF embed becomes an authentic DOCX download. Both Markdown and rich Page representations are corrected. No existing Page is updated; new permission/version fields are deliberately initialized. No source user, membership, ACL, research role, demo team, managed/sync state or catalogue operational state is imported.

## Source and asset proof

Source commit: `39e9ea0c9965a63a4ca57b4d9076e81ebc4e003b`.

Snapshot physical SHA-256: `1584ca5fc6e75a55d5fac25da55386e2f20b0f2ec31aaaa3eab988e51b1e5a75`.

Snapshot logical SHA-256: `8f8d2b73c8e11bf20aeb4d8313b5595a4e746a9cfe193e325279b30df96f46cf`.

All 14 original upload assets match the audited manifest (3,200,816 bytes total). Authentic tracked DOCX: 601,448 bytes, SHA-256 `5d1186fe0920228bc1bac367702bcfea9a31daa0122125b2031d7f41d9ef1865`. The importer pins these identities and validates the manifest, files and every selected reference before target mutation.

## Verification evidence

TDD: the initial nine tests failed because the importer did not exist. A later provenance checksum regression test failed when an inconsistent manifest checksum was accepted, then passed after pinning all manifest identity fields. Final fresh focused command:

```bash
python3 -m unittest discover -s apps/iwiki-api/scripts -p test_research_selective_import.py -v
```

Result: **13/13 pass**, 9.632 seconds. Coverage includes exact apply/rerun, all preservation hashes and original Page counters, native FK closure, no research roles/demo/managed state, byte-stable readonly dry-run/verify, differing primary key/title/natural key/catalogue rows, identical seed catalogue skip, asset collision, simulated disk failure after a first install, same-filename race, a trigger attempting to mutate unrelated content, missing verification rows/assets, wrong actor/Space authority, all historical/content/rich-Page transforms, snapshot/asset tampering, and misleading provenance metadata.

Actual copied-database check used the staged **offline** `source-stage/before-test.db`, opened read-only and consistently backed up. Only its temporary copy was initialized with the release’s `ensureResearchSpaceSchema`/real catalogue. No API server, source database or live configuration was mutated.

Private evidence directory: `/tmp/research-selective-offline-saojydz4` on SSE_Market. It contains `dry-run.json`, `apply.json`, `verify.json`, `rerun.json`, temporary databases/backups and installed offline assets. These private databases are deliberately untracked and must not be copied into Git or published.

| Run | Inserted selected rows | Exact skips | Verified assets | Existing physical tables preserved |
|---|---:|---:|---:|---:|
| Dry-run | 356 | 120 | 15 | 101 |
| Apply to tempfile copy | 356 | 120 | 15 | 101 |
| Read-only verify | 0 | 476 | 15 | 101 |
| Exact rerun on tempfile copy | 0 | 476 | 15 | 101 |

All 2,752 original Pages were preserved; after import there were 2,884. Their preservation hash is `e086b30f9777d8aa19f35c66676700913a4d6a4b46a02dd56ff7989f765f36d9` before and for the preserved subset after import. All physical table row multiplicities and schema hashes passed preservation checks; protected/unrelated tables matched exactly. `vec0` was covered through physical shadow tables.

The baseline has four unrelated, preexisting FK violations: `wiki_revision` rowids 5531/5532/5533 → pages and `page_views` rowid 4057 → pages. The consistent before-apply backup and after database have the exact same four tuples. **New FK violations = 0**. No unrelated repair was attempted.

## Handoff and limitations

Root has reviewed Task 1/2 corrections and owns actual initialization, application, environment fields, console deployment and browser acceptance. Operator instructions keep worker configuration unset through schema initialization and reviewed import, then set only the target Space/sync actor fields and use bundled `dist/research-assets`. Deployment must use `--no-data` and preserve mounted data/uploads/secrets. No research roles or bootstrap permissions are granted by this task.

Exact verification/rerun deliberately rejects legitimate later edits to imported rows rather than overwriting them. Ordinary failure rolls SQL/assets back; a process/host crash can leave exact package-owned orphan uploads before commit, so the documented stopped-writer recovery procedure remains necessary. Course targets use the audited acceptable plaintext option. The missing PDF remains unavailable; the genuine original DOCX is packaged instead.

No API/web service edits, live DB/config writes, live deployment, role grants, push, PR or subagents were performed. Only task-owned scripts/source package/docs/report are committed. Source-stage databases, WAL/SHM files, source archive and private verification databases remain untracked.
