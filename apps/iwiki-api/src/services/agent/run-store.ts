import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { AgentSseEvent } from './loop.js';

const FIVE_MINUTES = 300_000;
const TICKET_LIFETIME = 60_000;
const TERMINAL_RESERVE = 1024;
const TERMINAL = new Set(['done', 'error', 'clarify', 'cancelled']);
export const isRunId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);

export class RunStoreError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export type JournalEvent = AgentSseEvent & { run_id: string; event_id: number };
type Entry = { event: JournalEvent; frame: string; bytes: number };
export type RunSink = { write(frame: string): boolean; close(): void };
type Subscriber = { sink: RunSink; cursor: number; draining: boolean };
export type RunWorker = (write: (event: AgentSseEvent) => void, signal: AbortSignal) => Promise<void>;
type Run = {
  id: string; owner: string; fingerprint: string; controller: AbortController;
  events: Entry[]; bytes: number; subscribers: Set<Subscriber>;
  createdAt: number; detachedAt?: number; terminalAt?: number; working: boolean;
};
export type RunStoreOptions = {
  now?: () => number; graceMs?: number; retentionMs?: number; runtimeMs?: number;
  maxRuns?: number; maxRunsPerUser?: number; maxWorkers?: number; maxWorkersPerUser?: number;
  maxBytesPerRun?: number; maxTotalBytes?: number; maxEventsPerRun?: number;
  maxSubscribersPerRun?: number; sweepIntervalMs?: number;
};

/** Single-process journal. No eviction before retention, including on admission pressure.
 * Creation tickets are issued ONCE with a server UUID. Persist the original ticket before
 * POST; never obtain a new ticket to retry a logical run. After any stream response use
 * resume. A lost first response can retry the exact initial body/ticket: while present it
 * deduplicates, after expiry/restart it returns 410. Legacy requests without run_id cannot
 * provide that guarantee and must not be automatically retried before receiving meta.
 */
export class AgentRunStore {
  private runs = new Map<string, Run>();
  private secret = randomBytes(32);
  private totalBytes = 0;
  private timer?: ReturnType<typeof setInterval>;
  private options: Required<RunStoreOptions>;
  constructor(options: RunStoreOptions = {}) {
    /*
     * 上限给足：模型按字返回，一次长任务（多轮工具 + 几千字回答）轻松上万条事件，
     * 之前 1 万条 / 2MB 的帽子会把「正在好好跑」的任务掐掉，报一句看不懂的
     * 「运行事件超出保留上限」——用户眼里又是一次「无故失败」。
     */
    this.options = { now: Date.now, graceMs: FIVE_MINUTES, retentionMs: FIVE_MINUTES,
      runtimeMs: 30 * 60_000, maxRuns: 128, maxRunsPerUser: 16, maxWorkers: 16,
      maxWorkersPerUser: 2, maxBytesPerRun: 8 * 1024 * 1024, maxTotalBytes: 96 * 1024 * 1024,
      maxEventsPerRun: 40000, maxSubscribersPerRun: 2, sweepIntervalMs: 1000, ...options };
    if (this.options.retentionMs <= TICKET_LIFETIME) throw new Error('Retention must exceed ticket lifetime');
    if (this.options.maxBytesPerRun < TERMINAL_RESERVE || this.options.maxTotalBytes < this.options.maxRuns * TERMINAL_RESERVE) throw new Error('Insufficient terminal event reserve');
    if (this.options.sweepIntervalMs > 0) {
      this.timer = setInterval(() => this.sweep(), this.options.sweepIntervalMs);
      this.timer.unref();
    }
  }
  issueTicket(owner: string) {
    const run_id = randomUUID();
    const issued = this.options.now();
    const payload = Buffer.from(JSON.stringify({ id: run_id, owner, issued })).toString('base64url');
    const signature = createHmac('sha256', this.secret).update(payload).digest('base64url');
    return { run_id, creation_token: `${payload}.${signature}`, expires_at: issued + TICKET_LIFETIME };
  }
  private validTicket(owner: string, id: string, ticket?: string): boolean {
    if (!ticket || ticket.length > 2048) return false;
    try {
      const [payload, signature, extra] = ticket.split('.');
      if (!payload || !signature || extra) return false;
      const expected = createHmac('sha256', this.secret).update(payload).digest();
      const received = Buffer.from(signature, 'base64url');
      if (received.length !== expected.length || !timingSafeEqual(received, expected)) return false;
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
      const age = this.options.now() - data.issued;
      return data.id === id && data.owner === owner && Number.isFinite(age) && age >= 0 && age < TICKET_LIFETIME;
    } catch { return false; }
  }
  private owned(owner: string, id: string): Run {
    this.sweep();
    const run = this.runs.get(id);
    if (!run) throw new RunStoreError(410, '运行不存在或已过期，请开始新的任务');
    if (run.owner !== owner) throw new RunStoreError(404, '运行不存在');
    return run;
  }
  /** Returns true if already admitted; mismatched requests never start new work. */
  existing(owner: string, id: string, fingerprint: string): boolean {
    this.sweep();
    const run = this.runs.get(id);
    if (!run) return false;
    if (run.owner !== owner) throw new RunStoreError(404, '运行不存在');
    if (run.fingerprint !== fingerprint && run.fingerprint !== 'cancelled-before-create') throw new RunStoreError(409, 'run_id 已用于不同的请求');
    return true;
  }
  create(owner: string, id: string, fingerprint: string, ticket: string | undefined, worker: RunWorker, legacy = false): void {
    if (this.existing(owner, id, fingerprint)) return;
    if (!legacy && !this.validTicket(owner, id, ticket)) throw new RunStoreError(410, '创建凭据已失效，请开始新的任务');
    const all = [...this.runs.values()];
    const user = all.filter(r => r.owner === owner);
    if (all.length >= this.options.maxRuns || user.length >= this.options.maxRunsPerUser ||
        all.filter(r => r.working).length >= this.options.maxWorkers || user.filter(r => r.working).length >= this.options.maxWorkersPerUser) {
      throw new RunStoreError(429, '运行数量已达上限，请稍后重试');
    }
    const now = this.options.now();
    const run: Run = { id, owner, fingerprint, controller: new AbortController(), events: [], bytes: 0,
      subscribers: new Set(), createdAt: now, detachedAt: now, working: true };
    this.runs.set(id, run);
    // Admission and subscription complete synchronously before the worker starts.
    void Promise.resolve().then(async () => {
      if (run.controller.signal.aborted) return;
      await worker(event => this.publish(run, event), run.controller.signal);
      if (run.terminalAt === undefined) this.publish(run, { type: 'error', message: '运行结束但未返回结果', fatal: true });
    }).catch(error => {
      this.publish(run, { type: 'error', message: error instanceof Error ? error.message.slice(0, 500) : 'Agent 执行失败', fatal: true });
    }).finally(() => { run.working = false; });
  }
  validateCursor(owner: string, id: string, after: number): void {
    const run = this.owned(owner, id);
    if (!Number.isSafeInteger(after) || after < 0 || after > run.events.length) throw new RunStoreError(400, '无效的 Last-Event-ID');
    if (run.subscribers.size >= this.options.maxSubscribersPerRun) throw new RunStoreError(429, '订阅连接数量已达上限');
  }
  subscribe(owner: string, id: string, after: number, sink: RunSink): () => void {
    this.validateCursor(owner, id, after);
    const run = this.owned(owner, id);
    const subscriber: Subscriber = { sink, cursor: after, draining: false };
    run.subscribers.add(subscriber);
    run.detachedAt = undefined;
    // No await between registration and replay: live events cannot fall through a gap.
    this.drain(run, subscriber);
    return () => this.detach(run, subscriber);
  }
  private detach(run: Run, subscriber: Subscriber) {
    if (!run.subscribers.delete(subscriber)) return;
    if (!run.subscribers.size) run.detachedAt = this.options.now();
    try { subscriber.sink.close(); } catch { /* transport already closed */ }
  }
  private drain(run: Run, subscriber: Subscriber) {
    if (subscriber.draining) return;
    subscriber.draining = true;
    try {
      while (run.subscribers.has(subscriber) && subscriber.cursor < run.events.length) {
        const entry = run.events[subscriber.cursor++];
        // Node write(false) means the frame was queued. Close this slow transport;
        // its client resumes from the last complete event it actually processed.
        if (!subscriber.sink.write(entry.frame)) { this.detach(run, subscriber); return; }
      }
      if (run.terminalAt !== undefined) this.detach(run, subscriber);
    } catch { this.detach(run, subscriber); }
    finally { subscriber.draining = false; }
  }
  private publish(run: Run, event: AgentSseEvent) {
    if (run.terminalAt !== undefined) return;
    let entry: Entry;
    try {
      const data = { ...event, run_id: run.id, event_id: run.events.length + 1 } as JournalEvent;
      const frame = `id: ${data.event_id}\ndata: ${JSON.stringify(data)}\n\n`;
      entry = { event: data, frame, bytes: Buffer.byteLength(frame) };
    } catch {
      this.stop(run, '事件无法序列化'); return;
    }
    if (run.events.length >= this.options.maxEventsPerRun - 1 ||
        run.bytes + entry.bytes > this.options.maxBytesPerRun - TERMINAL_RESERVE ||
        this.totalBytes + entry.bytes > this.options.maxTotalBytes - this.options.maxRuns * TERMINAL_RESERVE) {
      this.stop(run, '运行事件超出保留上限，请缩小任务范围'); return;
    }
    this.append(run, entry);
  }
  private append(run: Run, entry: Entry) {
    run.events.push(entry); run.bytes += entry.bytes; this.totalBytes += entry.bytes;
    if (TERMINAL.has(entry.event.type)) run.terminalAt = this.options.now();
    for (const subscriber of run.subscribers) this.drain(run, subscriber);
  }
  private stop(run: Run, message?: string) {
    if (run.terminalAt !== undefined) return;
    const event = { ...(message ? { type: 'error' as const, message, fatal: true } : { type: 'cancelled' as const }), run_id: run.id, event_id: run.events.length + 1 };
    const frame = `id: ${event.event_id}\ndata: ${JSON.stringify(event)}\n\n`;
    this.append(run, { event, frame, bytes: Buffer.byteLength(frame) });
    run.controller.abort();
  }
  cancel(owner: string, id: string, ticket?: string) {
    this.sweep();
    if (!this.runs.has(id) && this.validTicket(owner, id, ticket)) {
      this.create(owner, id, 'cancelled-before-create', ticket, async () => {});
    }
    this.stop(this.owned(owner, id));
  }
  sweep() {
    const now = this.options.now();
    for (const run of this.runs.values()) {
      if (run.terminalAt === undefined) {
        if (now - run.createdAt >= this.options.runtimeMs) this.stop(run, '运行超过时间上限');
        else if (run.detachedAt !== undefined && now - run.detachedAt >= this.options.graceMs) this.stop(run, '连接中断超过五分钟，运行已停止');
      }
      // An abort-ignoring worker still occupies its slot, preventing unbounded zombies.
      if (run.terminalAt !== undefined && !run.working && now - run.terminalAt >= this.options.retentionMs) {
        this.totalBytes -= run.bytes; this.runs.delete(run.id);
      }
    }
  }
  dispose() {
    if (this.timer) clearInterval(this.timer);
    for (const run of this.runs.values()) this.stop(run);
  }
}

export const agentRunStore = new AgentRunStore();
