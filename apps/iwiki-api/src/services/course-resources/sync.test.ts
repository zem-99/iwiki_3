import test from 'node:test';
import assert from 'node:assert/strict';
import type {Actor,CourseHost} from './contracts.js';
import {createTestDb,seedLibrary,course} from './test-fixtures.js';
import {initCourseSchema} from './schema.js';
import {createCourseRecord} from './repository.js';
const syncModule=await import('./sync.js').catch(()=>null);
function fixture(){
 assert.ok(syncModule,'T3 durable sync implementation is required');const db=createTestDb();initCourseSchema(db);seedLibrary(db);createCourseRecord(db,{userId:'u1'},course);let now=Date.parse('2026-10-03T00:00:00Z');let writes=0;let fail=false;let revoked=false;let race=false;
 const host:CourseHost={createDocument:async()=>{throw new Error('deliberately unused');},updateResourceTitle:async()=>{throw new Error('deliberately unused');},assertLibrary:async()=>{if(revoked)throw Object.assign(new Error('revoked'),{code:'NOT_FOUND'});},assertPage:async()=>{},runRegistrationTransaction:async(_a,fn)=>db.transaction(()=>fn({assertLibrary:()=>{if(revoked)throw Object.assign(new Error('revoked'),{code:'NOT_FOUND'});},assertPage:()=>{},createDocument:()=>{throw new Error('unused');},updateResourceTitle:()=>{}}))(),writeIndex:async()=>{writes++;if(fail)throw new Error('writer failure');if(race)db.prepare("UPDATE course_index_sync SET desired_version=desired_version+1,status='pending' WHERE course_id='c1'").run();return {revision:writes};}};
 const service=syncModule.createCourseSyncService({db,host,clock:()=>new Date(now)});return {db,service,host,get writes(){return writes;},set fail(v:boolean){fail=v;},set revoked(v:boolean){revoked=v;},set race(v:boolean){race=v;},advance:(ms:number)=>{now+=ms;},row:()=>db.prepare("SELECT * FROM course_index_sync WHERE course_id='c1'").get() as any};
}
test('durable_startup_scan_backoff_five_failures_and_maintainer_retry',async()=>{const f=fixture();f.fail=true;await f.service.scanPending();assert.equal(f.row().attempts,1);assert.equal(f.row().next_attempt_at,'2026-10-03T00:00:30.000Z');await f.service.scanPending();assert.equal(f.writes,1);for(const delay of [30000,60000,120000,240000]){f.advance(delay);await f.service.scanPending();}assert.equal(f.row().attempts,5);assert.equal(f.row().status,'failed');f.advance(300000);await f.service.scanPending();assert.equal(f.writes,5);f.fail=false;assert.equal(await f.service.syncCourseIndex('c1',{userId:'u1'}),'synced');assert.equal(f.row().applied_version,1);assert.equal(f.row().attempts,0);await f.service.scanPending();assert.equal(f.writes,6);});
test('written_version_CAS_never_marks_newer_projection_applied',async()=>{const f=fixture();f.race=true;assert.equal(await f.service.syncCourseIndex('c1',{userId:'u1'}),'pending');assert.equal(f.row().applied_version,0);assert.equal(f.row().desired_version,2);f.race=false;assert.equal(await f.service.syncCourseIndex('c1',{userId:'u1'}),'synced');assert.equal(f.row().applied_version,2);});
test('revoked_actor_stays_pending_without_administrator_fallback',async()=>{const f=fixture();f.revoked=true;await f.service.scanPending();assert.equal(f.writes,0);assert.equal(f.row().status,'pending');assert.equal(f.row().actor_id,'u1');assert.equal(f.row().attempts,0);f.revoked=false;f.advance(30000);await f.service.scanPending();assert.equal(f.row().status,'synced');});
test('concurrent_sync_is_coalesced_and_worker_start_stop_recovers_pending',async()=>{const f=fixture();await Promise.all([f.service.syncCourseIndex('c1',{userId:'u1'}),f.service.syncCourseIndex('c1',{userId:'u1'})]);assert.equal(f.writes,1);f.db.prepare("UPDATE course_index_sync SET desired_version=2,status='pending'").run();await f.service.start();f.service.stop();assert.equal(f.row().applied_version,2);f.db.prepare("UPDATE course_index_sync SET desired_version=3,status='pending'").run();f.service.scheduleCourseSync('c1',{userId:'u1'});await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(f.row().applied_version,3);});

test('authorized_retry_persists_actor_context_for_later_worker_recovery',async()=>{
 const f=fixture();f.db.prepare("INSERT INTO users VALUES ('u2')").run();f.fail=true;
 assert.equal(await f.service.syncCourseIndex('c1',{userId:'u2'}),'pending');assert.equal(f.row().actor_id,'u2');assert.equal(f.row().attempts,1);
 f.fail=false;f.advance(30000);await f.service.scanPending();assert.equal(f.row().status,'synced');assert.equal(f.row().actor_id,'u2');
});

// Deterministic pause at the asynchronous host writer; all metadata assertions use the real database.
function overlappingRecoveryFixture(){
 const f=fixture();for(const id of ['u2','u3'])f.db.prepare('INSERT INTO users VALUES (?)').run(id);
 let revoked=false;let writerFailure=false;let entered!:()=>void;let release!:()=>void;
 const writing=new Promise<void>(resolve=>{entered=resolve;});const released=new Promise<void>(resolve=>{release=resolve;});
 const check=(actor:Actor)=>{if(revoked&&actor.userId==='u1')throw Object.assign(new Error('revoked'),{code:'NOT_FOUND'});};
 f.host.assertLibrary=async actor=>{check(actor);};
 f.host.runRegistrationTransaction=async(actor,fn)=>f.db.transaction(()=>fn({assertLibrary:()=>check(actor),assertPage:()=>{},createDocument:()=>{throw new Error('unused');},updateResourceTitle:()=>{}}))();
 let nativeWrites=0;let activeWrites=0;let maximumActiveWrites=0;
 f.host.writeIndex=async({actor})=>{
  nativeWrites++;activeWrites++;maximumActiveWrites=Math.max(maximumActiveWrites,activeWrites);
  try {if(nativeWrites===1){entered();await released;}check(actor);if(writerFailure)throw new Error('writer failure');return {revision:nativeWrites};} finally {activeWrites--;}
 };
 return {...f,writing,release:(revoke=true)=>{revoked=revoke;release();},set failWriter(value:boolean){writerFailure=value;},get failWriter(){return writerFailure;},get nativeWrites(){return nativeWrites;},get maximumActiveWrites(){return maximumActiveWrites;}};
}
test('joining_authorized_recovery_survives_original_actor_revocation_and_worker_recovers',async()=>{
 const f=overlappingRecoveryFixture();const first=f.service.syncCourseIndex('c1',{userId:'u1'});await f.writing;
 const retry=f.service.syncCourseIndex('c1',{userId:'u2'});await new Promise<void>(resolve=>setImmediate(resolve));f.release();
 assert.deepEqual(await Promise.all([first,retry]),['pending','pending']);
 assert.equal(f.row().actor_id,'u2');assert.equal(f.row().status,'pending');assert.equal(f.row().attempts,0);assert.equal(f.row().desired_version,1);assert.equal(f.row().applied_version,0);assert.equal(f.nativeWrites,1);
 await f.service.scanPending();assert.equal(f.nativeWrites,1,'joining retry preserves the existing backoff');
 f.advance(30000);await f.service.scanPending();assert.equal(f.row().actor_id,'u2');assert.equal(f.row().status,'synced');assert.equal(f.row().applied_version,1);assert.equal(f.nativeWrites,2);assert.equal(f.maximumActiveWrites,1);
 f.db.close();
});
test('stale_joining_recovery_never_overwrites_newer_mutation_actor_or_projection',async()=>{
 const f=overlappingRecoveryFixture();const first=f.service.syncCourseIndex('c1',{userId:'u1'});await f.writing;
 const retry=f.service.syncCourseIndex('c1',{userId:'u2'});await new Promise<void>(resolve=>setImmediate(resolve));
 f.db.prepare("UPDATE course_index_sync SET desired_version=2,status='pending',actor_id='u3',attempts=0,next_attempt_at=NULL WHERE course_id='c1'").run();f.release();
 assert.deepEqual(await Promise.all([first,retry]),['pending','pending']);assert.equal(f.row().desired_version,2);assert.equal(f.row().applied_version,0);assert.equal(f.row().actor_id,'u3');assert.equal(f.row().attempts,0);assert.equal(f.row().next_attempt_at,null);
 await f.service.scanPending();assert.equal(f.row().actor_id,'u3');assert.equal(f.row().status,'synced');assert.equal(f.row().applied_version,2);assert.equal(f.nativeWrites,2);assert.equal(f.maximumActiveWrites,1);
 f.db.close();
});

test('joining_recovery_schedules_one_explicit_retry_without_resetting_failure_budget',async()=>{
 const f=overlappingRecoveryFixture();f.db.prepare("UPDATE course_index_sync SET attempts=4 WHERE course_id='c1'").run();f.failWriter=true;
 const first=f.service.syncCourseIndex('c1',{userId:'u1'});await f.writing;const retry=f.service.syncCourseIndex('c1',{userId:'u2'});await new Promise<void>(resolve=>setImmediate(resolve));f.release(false);
 assert.deepEqual(await Promise.all([first,retry]),['pending','pending']);assert.equal(f.row().actor_id,'u2');assert.equal(f.row().status,'pending');assert.equal(f.row().attempts,5);assert.equal(f.row().next_attempt_at,null);
 await f.service.scanPending();assert.equal(f.nativeWrites,2);assert.equal(f.row().actor_id,'u2');assert.equal(f.row().status,'failed');assert.equal(f.row().attempts,6);
 f.advance(300000);await f.service.scanPending();assert.equal(f.nativeWrites,2);assert.equal(f.maximumActiveWrites,1);f.db.close();
});
