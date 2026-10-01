import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentRunStore, RunStoreError, type JournalEvent, type RunSink, type RunWorker } from './run-store.js';
import type { AgentSseEvent } from './loop.js';

const done: AgentSseEvent = { type: 'done', kbCitations: [], webCitations: [], notes: [], turns: 1 };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function sink(accept = true) {
  const events: JournalEvent[] = [];
  let closed = false;
  const transport: RunSink = { write(frame) {
    const data = JSON.parse(frame.split('\ndata: ')[1]);
    assert.equal(frame.split('\n')[0], `id: ${data.event_id}`);
    events.push(data); return accept;
  }, close() { closed = true; } };
  return { events, transport, get closed() { return closed; } };
}
function fixture(options: ConstructorParameters<typeof AgentRunStore>[0] = {}) {
  let now = 1_000_000;
  const store = new AgentRunStore({ now: () => now, sweepIntervalMs: 0, ...options });
  const ticket = store.issueTicket('alice');
  const create = (worker: RunWorker, fingerprint = 'same') => store.create('alice', ticket.run_id, fingerprint, ticket.creation_token, worker);
  return { store, ticket, create, advance(ms: number) { now += ms; store.sweep(); } };
}
const status = (code: number) => (error: unknown) => error instanceof RunStoreError && error.status === code;

test('disconnect keeps worker running; replay and initial retries execute exactly once', async () => {
  const f = fixture(); let writes!: (event: AgentSseEvent) => void; let release!: () => void;
  let executions = 0; let signal!: AbortSignal;
  const worker: RunWorker = async (write, s) => { executions++; writes = write; signal = s; write({ type: 'delta', content: 'one' }); await new Promise<void>(r => { release = r; }); write(done); };
  f.create(worker);
  const first = sink(); const detach = f.store.subscribe('alice', f.ticket.run_id, 0, first.transport);
  await tick(); detach();
  assert.equal(signal.aborted, false);
  writes({ type: 'delta', content: 'two' });
  f.create(worker);
  assert.equal(executions, 1);
  const resumed = sink(); f.store.subscribe('alice', f.ticket.run_id, 1, resumed.transport);
  release(); await tick();
  assert.deepEqual(resumed.events.map(e => e.event_id), [2, 3]);
  assert.deepEqual(resumed.events.map(e => e.type), ['delta', 'done']);
  assert.ok(resumed.events.every(e => e.run_id === f.ticket.run_id));
  assert.equal(resumed.closed, true);
  const terminal = sink(); f.store.subscribe('alice', f.ticket.run_id, 3, terminal.transport);
  assert.equal(terminal.events.length, 0); assert.equal(terminal.closed, true);
  f.store.dispose();
});

test('atomic replay includes reentrant live events without loss or duplication', async () => {
  const f = fixture(); let emit!: (e: AgentSseEvent) => void;
  f.create(async write => { emit = write; write({ type: 'delta', content: 'a' }); await new Promise(() => {}); });
  await tick(); const ids: number[] = [];
  f.store.subscribe('alice', f.ticket.run_id, 0, { write(frame) {
    const event = JSON.parse(frame.split('\ndata: ')[1]); ids.push(event.event_id);
    if (event.event_id === 1) emit({ type: 'delta', content: 'b' });
    return true;
  }, close() {} });
  assert.deepEqual(ids, [1, 2]); f.store.dispose();
});

test('ownership and fingerprint reject without exposing or rerunning data', async () => {
  const f = fixture(); f.create(async write => write(done)); await tick();
  assert.throws(() => f.store.subscribe('bob', f.ticket.run_id, 0, sink().transport), status(404));
  assert.throws(() => f.store.cancel('bob', f.ticket.run_id), status(404));
  assert.throws(() => f.store.existing('bob', f.ticket.run_id, 'different'), status(404));
  assert.throws(() => f.create(async () => {}, 'different'), status(409));
  assert.throws(() => f.store.validateCursor('alice', f.ticket.run_id, 2), status(400));
  assert.throws(() => f.store.validateCursor('alice', f.ticket.run_id, -1), status(400));
  f.store.dispose();
});

test('cancel aborts worker once, journals one terminal and ignores subsequent output', async () => {
  const f = fixture(); let signal!: AbortSignal; let emit!: (event: AgentSseEvent) => void;
  f.create(async (write, s) => { signal = s; emit = write; await new Promise<void>(r => s.addEventListener('abort', () => r())); });
  await tick(); f.store.cancel('alice', f.ticket.run_id); f.store.cancel('alice', f.ticket.run_id);
  emit(done); await tick(); const output = sink(); f.store.subscribe('alice', f.ticket.run_id, 0, output.transport);
  assert.equal(signal.aborted, true); assert.deepEqual(output.events.map(e => e.type), ['cancelled']); f.store.dispose();
});

test('cancel arriving before delayed initial creation leaves a tombstone', async () => {
  const f = fixture(); f.store.cancel('alice', f.ticket.run_id, f.ticket.creation_token);
  let executions = 0; f.create(async () => { executions++; }); await tick();
  const output = sink(); f.store.subscribe('alice', f.ticket.run_id, 0, output.transport);
  assert.equal(executions, 0); assert.deepEqual(output.events.map(e => e.type), ['cancelled']); f.store.dispose();
});

test('grace cancels after five minutes, retention then returns 410 and old initial cannot recreate', async () => {
  const f = fixture(); let aborted = false;
  f.create(async (_write, signal) => { await new Promise<void>(resolve => signal.addEventListener('abort', () => { aborted = true; resolve(); })); });
  await tick(); f.advance(299_999); assert.equal(aborted, false);
  f.advance(1); assert.equal(aborted, true); await tick();
  const output = sink(); f.store.subscribe('alice', f.ticket.run_id, 0, output.transport);
  assert.equal(output.events[0].type, 'error');
  f.advance(300_000);
  assert.throws(() => f.store.subscribe('alice', f.ticket.run_id, 0, sink().transport), status(410));
  assert.throws(() => f.create(async () => assert.fail('rerun')), status(410)); f.store.dispose();
});

test('reconnect resets detached grace; hard runtime applies with active connection', async () => {
  const f = fixture({ runtimeMs: 600_000 }); let signal!: AbortSignal;
  f.create(async (_write, s) => { signal = s; await new Promise<void>(r => s.addEventListener('abort', () => r())); });
  await tick(); f.advance(250_000);
  const detach = f.store.subscribe('alice', f.ticket.run_id, 0, sink().transport);
  f.advance(100_000); assert.equal(signal.aborted, false); detach();
  f.advance(249_999); assert.equal(signal.aborted, false);
  f.advance(1); assert.equal(signal.aborted, true); f.store.dispose();
});

test('tickets expire before admission and are invalid across server restart', () => {
  const f = fixture(); const restarted = fixture();
  assert.throws(() => restarted.store.create('alice', f.ticket.run_id, 'same', f.ticket.creation_token, async () => {}), status(410));
  assert.throws(() => f.store.create('bob', f.ticket.run_id, 'same', f.ticket.creation_token, async () => {}), status(410));
  f.advance(60_000); assert.throws(() => f.create(async () => {}), status(410));
  f.store.dispose(); restarted.store.dispose();
});

test('slow clients detach and can replay every event; worker remains independent', async () => {
  const f = fixture(); let emit!: (e: AgentSseEvent) => void; let signal!: AbortSignal;
  f.create(async (write, s) => { emit = write; signal = s; await new Promise(() => {}); }); await tick();
  const slow = sink(false); f.store.subscribe('alice', f.ticket.run_id, 0, slow.transport);
  emit({ type: 'delta', content: 'a' }); emit({ type: 'delta', content: 'b' });
  assert.equal(slow.closed, true); assert.equal(signal.aborted, false);
  const output = sink(); f.store.subscribe('alice', f.ticket.run_id, 0, output.transport);
  assert.deepEqual(output.events.map(e => e.event_id), [1, 2]); f.store.dispose();
});

test('event bytes and count limits end with a retained error rather than dropping history', async () => {
  for (const options of [{ maxBytesPerRun: 2048 }, { maxEventsPerRun: 2 }]) {
    const f = fixture(options); let signal!: AbortSignal;
    f.create(async (write, s) => { signal = s; write({ type: 'delta', content: 'first' }); write({ type: 'delta', content: 'x'.repeat(3000) }); write(done); });
    await tick(); const output = sink(); f.store.subscribe('alice', f.ticket.run_id, 0, output.transport);
    assert.deepEqual(output.events.map(e => e.type), ['delta', 'error']); assert.equal(signal.aborted, true); f.store.dispose();
  }
});

test('per-user/global worker limits include detached and abort-ignoring workers', async () => {
  const f = fixture({ maxWorkers: 2, maxWorkersPerUser: 1 });
  f.create(async () => { await new Promise(() => {}); }); await tick();
  const second = f.store.issueTicket('alice');
  assert.throws(() => f.store.create('alice', second.run_id, 'same', second.creation_token, async () => {}), status(429));
  const bob = f.store.issueTicket('bob'); f.store.create('bob', bob.run_id, 'same', bob.creation_token, async () => { await new Promise(() => {}); }); await tick();
  f.store.cancel('alice', f.ticket.run_id); f.advance(600_000);
  const carol = f.store.issueTicket('carol');
  assert.throws(() => f.store.create('carol', carol.run_id, 'same', carol.creation_token, async () => {}), status(429)); f.store.dispose();
});

test('clarify, error and done are terminal; worker rejection is journaled', async () => {
  for (const event of [done, { type: 'clarify', question: '?' }, { type: 'error', message: 'failed', fatal: true }] as AgentSseEvent[]) {
    const f = fixture(); f.create(async write => { write(event); write(done); }); await tick();
    const output = sink(); f.store.subscribe('alice', f.ticket.run_id, 0, output.transport);
    assert.deepEqual(output.events.map(e => e.type), [event.type]); assert.ok(output.closed); f.store.dispose();
  }
  const f = fixture(); f.create(async () => { throw new Error('mock failure'); }); await tick();
  const output = sink(); f.store.subscribe('alice', f.ticket.run_id, 0, output.transport);
  assert.equal(output.events[0].type, 'error'); f.store.dispose();
});
