# Task 3 fix 1 — selective import CLI report integrity

## Change

- Resolve `--database`, `--backup`, and `--report` before independent-path checks. A relative backup and absolute report naming the same file now stop before database or asset mutation.
- Reserve a new report file with `O_EXCL` before calling the importer and keep its descriptor for the final write. An aborted import removes the reservation only when its device and inode still match this invocation.
- If report writing fails after `run_import` returns, exit 1 with an explicit `import committed; report write failed` message, print the JSON report to stdout, and direct the operator to run `verify`. The operator README explains this recovery state.

## Regression evidence

The two new tests were run first against the original CLI and failed as expected: the path alias produced a raw post-commit `FileExistsError`, and simulated report I/O failure raised a raw `OSError`. After the fix, both targeted tests passed.

Fresh full suite: `python3 -m unittest discover -s apps/iwiki-api/scripts -p test_research_selective_import.py -v` — 15/15 passed (12.006 seconds). `python3 -m py_compile` for the importer and test file passed. `git diff --check` passed.

The alias test uses a subprocess with relative `--backup` and absolute `--report`, then checks the database bytes, new Page count, upload directory, and absence of the colliding path. The I/O failure test performs a real SQLite/assets apply, injects a report descriptor failure, checks exit status/message/stdout JSON, and confirms read-only `verify` sees all 476 rows.

## Scope

Only the importer CLI, its test file, operator README, and this report changed. No live database, assets, configuration, service, grant, or deployment was touched.
