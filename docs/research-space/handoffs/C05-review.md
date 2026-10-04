# C05 M0 Review

## Status

NEEDS_CHANGES

## Reviewed

- Branch: `codex/research-c05-meetings`
- Commit: `6654212718f0bd4756a84e7278b35362ed160065`
- Baseline: `b649d295fbaf8cb5e5b461a4db50800bd13de529`
- Real implementation, route, type, test, and handoff diff inspected by M0.

## Blocking findings

### 1. Public meeting filtering can be bypassed with `status=active`

In `apps/iwiki-api/src/services/research-space/meetings.ts`, `listMeetingSchedules()` applies the full public predicate only when `status` is omitted. A non-admin caller can send `status=active`; the query then checks only `m.status='active'` and omits `m.is_public=1`, active-group, `valid_from`, and `valid_until` constraints.

Required fix: every non-admin list path must always enforce active + public + active group + current validity. Public callers must not gain visibility by supplying filters. Add focused tests for private, expired/future, and inactive-group schedules with `status=active`.

### 2. Required `weekday` filter is missing

The frozen Domain Contract specifies `GET /meetings` filters by professor, group, and weekday. The service query and router currently expose professor/group/status only.

Required fix: add validated weekday filtering (1-7) and focused coverage.

### 3. Router cannot be mounted to the frozen paths as written

The frozen paths are `/api/research-space/groups` and `/api/research-space/meetings`. The single router currently defines groups at `/groups` and meetings at `/`. Mounting it at `/api/research-space/meetings` produces `/meetings/groups`; mounting it at `/api/research-space` produces the meeting list at the research-space root.

Required fix: expose composable router(s) that M0 can mount without changing the frozen paths, for example separate `groupsRouter` and `meetingsRouter`, or a root router whose meeting handlers are under `/meetings`.

### 4. Administrator list path does not match the frozen Contract

The Domain Contract specifies `GET /admin/meetings` for administrator visibility of inactive/private schedules. The current router has no administrator list path and overloads the public route with a `status` query.

Required fix: expose the administrator list on `/admin/meetings`, while `/meetings` remains the fail-closed public view. An admin may still call the public route, but that route must retain public semantics.

## Merge decision

- Do not merge commit `6654212`.
- Preserve the implementation and patch only the findings above plus tests.
- Re-run focused tests and the Node 18 API build, update `handoffs/C05.md`, and create a new local commit for M0 re-review.

