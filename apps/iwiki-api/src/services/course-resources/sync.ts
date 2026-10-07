import type Database from 'better-sqlite3';
import type { Actor, CourseHost } from './contracts.js';
import { getCourse } from './repository.js';

type SyncRow = { desired_version: number; applied_version: number; status: 'pending'|'failed'|'synced'; attempts: number; next_attempt_at: string|null; actor_id: string };
export type CourseSyncService = {
  scheduleCourseSync(courseId: string, actor: Actor): void;
  syncCourseIndex(courseId: string, actor: Actor): Promise<'synced'|'pending'>;
  scanPending(): Promise<void>;
  start(): Promise<void>;
  stop(): void;
};
export function createCourseSyncService({db, host, clock = () => new Date()}: {
  db: Database.Database; host: CourseHost; clock?: () => Date;
}): CourseSyncService {
  const running = new Map<string, Promise<'synced'|'pending'>>();
  let timer: ReturnType<typeof setInterval>|undefined;
  let scan: Promise<void>|undefined;
  const row = (id: string) => db.prepare('SELECT * FROM course_index_sync WHERE course_id=?').get(id) as SyncRow|undefined;
  const nextTime = (ms: number) => new Date(clock().getTime() + ms).toISOString();
  async function authorized(id: string, actor: Actor): Promise<void> {
    const course = getCourse(db, id);
    if (!course) throw Object.assign(new Error('课程不存在'), {code: 'NOT_FOUND'});
    await host.assertLibrary(actor, course.libraryId, 'contribute');
    await host.assertPage(actor, course.indexPageId, 'view');
  }
  async function attempt(id: string, actor: Actor): Promise<'synced'|'pending'> {
    let expected: SyncRow|undefined;
    try {
      await authorized(id, actor);
      const snapshot = await host.runRegistrationTransaction(actor, writer => {
        const course = getCourse(db, id);
        if (!course) return null;
        writer.assertLibrary(course.libraryId, 'contribute');
        writer.assertPage(course.indexPageId, 'view');
        expected = row(id);
        if (!expected) return null;
        if (expected.status === 'synced' && expected.applied_version === expected.desired_version) return 'synced';
        db.prepare('UPDATE course_index_sync SET actor_id=? WHERE course_id=? AND desired_version=?')
          .run(actor.userId, id, expected.desired_version);
        return {courseVersion:course.version, projectionVersion:expected.desired_version};
      });
      if (!snapshot) return 'pending';
      if (snapshot === 'synced') return 'synced';
      await host.writeIndex({courseId: id, actor, expectedCourseVersion: snapshot.courseVersion, expectedProjectionVersion: snapshot.projectionVersion});
      // A later contribution or ACL invalidation must never be acknowledged by this write.
      return await host.runRegistrationTransaction(actor, writer => {
        const latest = getCourse(db, id);
        if (!latest) return 'pending';
        writer.assertLibrary(latest.libraryId, 'contribute');
        writer.assertPage(latest.indexPageId, 'view');
        const result = db.prepare(`UPDATE course_index_sync SET applied_version=?,status='synced',attempts=0,next_attempt_at=NULL
          WHERE course_id=? AND desired_version=?`).run(expected!.desired_version, id, expected!.desired_version);
        return result.changes ? 'synced' : 'pending';
      });
    } catch (error) {
      const code = (error as {code?:string})?.code;
      const accessDenied = code === 'NOT_FOUND' || code === 'FORBIDDEN';
      // Never borrow another identity after revocation. Ordinary version contention is not a writer failure.
      const contention = code === 'CONFLICT';
      // Recovery bookkeeping also uses the host's single queue and synchronous transaction.
      // It changes no content or permissions; a revoked actor is retained for a later authorized retry.
      await host.runRegistrationTransaction(actor, () => {
        const current = row(id);
        if (current && (!expected || current.desired_version === expected.desired_version)) {
          const attempts = accessDenied || contention ? current.attempts : current.attempts + 1;
          const failed = !accessDenied && !contention && attempts >= 5;
          db.prepare(`UPDATE course_index_sync SET status=?,attempts=?,next_attempt_at=?
            WHERE course_id=? AND desired_version=?`).run(failed ? 'failed' : 'pending', attempts,
            failed ? null : nextTime(accessDenied || contention ? 30000 : Math.min(300000, 30000 * 2 ** (attempts - 1))), id, current.desired_version);
        }
      }).catch(() => undefined);
      return 'pending';
    }
  }
  async function syncCourseIndex(id: string, actor: Actor): Promise<'synced'|'pending'> {
    // Coalescing never grants the joining actor the first actor's access.
    try { await authorized(id, actor); } catch { return 'pending'; }
    const existing = running.get(id);
    if (existing) {
      const requested = row(id);
      const recoveryActor = {userId:actor.userId};
      const outcome = await existing;
      if (outcome === 'synced' || !requested) return outcome;
      // Keep the independently authorized caller's recovery request after coalescing.
      // Recheck access and the exact context it joined; newer mutations/retries own their actor.
      return host.runRegistrationTransaction(recoveryActor, writer => {
        const course = getCourse(db, id);
        if (!course) return 'pending';
        writer.assertLibrary(course.libraryId, 'contribute');
        writer.assertPage(course.indexPageId, 'view');
        const current = row(id);
        if (current?.status === 'synced' && current.applied_version === current.desired_version) return 'synced';
        db.prepare(`UPDATE course_index_sync SET actor_id=?,status='pending'
          WHERE course_id=? AND desired_version=? AND actor_id=? AND status!='synced'`)
          .run(recoveryActor.userId, id, requested.desired_version, requested.actor_id);
        // Retain attempts/nextAttemptAt. A failed job gets one explicit deferred retry,
        // without resetting its failure budget or writing concurrently with the active attempt.
        return 'pending';
      }).catch(() => 'pending' as const);
    }
    const work = attempt(id, {userId: actor.userId});
    running.set(id, work);
    try { return await work; } finally { if (running.get(id) === work) running.delete(id); }
  }
  function scanPending(): Promise<void> {
    if (scan) return scan;
    scan = (async () => {
      const pending = db.prepare(`SELECT course_id,actor_id FROM course_index_sync
        WHERE status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY course_id`).all(clock().toISOString()) as {course_id:string;actor_id:string}[];
      for (const item of pending) {
        // attempt performs the durable denied-actor deferral; no fallback identity.
        const existing = running.get(item.course_id);
        if (existing) { await existing; continue; }
        const work = attempt(item.course_id, {userId:item.actor_id});
        running.set(item.course_id, work);
        try { await work; } finally { if (running.get(item.course_id) === work) running.delete(item.course_id); }
      }
    })().finally(() => {scan = undefined;});
    return scan;
  }
  return {
    syncCourseIndex, scanPending,
    scheduleCourseSync(id, actor) { void syncCourseIndex(id, {userId:actor.userId}).catch(() => undefined); },
    async start() {
      if (!timer) { timer = setInterval(() => {void scanPending().catch(() => undefined);}, 30000); timer.unref(); }
      await scanPending();
    },
    stop() { if (timer) clearInterval(timer); timer = undefined; },
  };
}
