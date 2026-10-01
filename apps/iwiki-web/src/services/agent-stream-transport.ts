/** A frame is dispatched only at a blank line; incomplete EOF data is replayed. */
export function createSseParser(onFrame: (data: string, id?: string) => void) {
  let buffer = '';
  let data: string[] = [];
  let id: string | undefined;
  return (chunk: string) => {
    buffer += chunk;
    while (true) {
      const match = /\r\n|\r|\n/.exec(buffer);
      if (!match || (match[0] === '\r' && match.index === buffer.length - 1)) break;
      const line = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      if (!line) {
        if (data.length) onFrame(data.join('\n'), id);
        data = [];
        id = undefined;
      } else if (!line.startsWith(':')) {
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? '' : line.slice(colon + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'data') data.push(value);
        if (field === 'id' && !value.includes('\0')) id = value;
      }
    }
  };
}

export class AgentTransportError extends Error {
  constructor(message: string, public readonly retryable = false) { super(message); }
}

function retryDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      globalThis.removeEventListener?.('online', online);
    };
    const online = () => { cleanup(); resolve(); };
    const abort = () => { cleanup(); reject(new DOMException('Disconnected', 'AbortError')); };
    const timer = setTimeout(online, ms);
    signal?.addEventListener('abort', abort, { once: true });
    globalThis.addEventListener?.('online', online, { once: true });
    if (signal?.aborted) abort();
  });
}

/** Retrying a transport never creates a second run. Cursor advances after the consumer commits. */
export async function consumeAgentStream<T extends { type: string; run_id?: string; event_id?: number }>(config: {
  url: string;
  token: string | null;
  options: Record<string, unknown> & { run_id: string };
  resume?: boolean;
  creationToken?: string;
  lastEventId?: number;
  signal?: AbortSignal;
  onEvent?: (event: T) => void;
  onReconnect?: () => void;
  fetcher?: typeof fetch;
  recoveryMs?: number;
  retryBaseMs?: number;
}): Promise<void> {
  const fetcher = config.fetcher ?? fetch;
  let cursor = config.lastEventId ?? 0;
  let resume = Boolean(config.resume);
  let failures = 0;
  let recoveryDeadline = 0;
  const recoveryMs = config.recoveryMs ?? 5 * 60_000;
  while (true) {
    if (config.signal?.aborted) throw new DOMException('Disconnected', 'AbortError');
    const controller = new AbortController();
    const abort = () => controller.abort();
    config.signal?.addEventListener('abort', abort, { once: true });
    // Covers hung HTTP requests and silent sockets as well as an explicit EOF.
    let idleTimer = setTimeout(abort, Math.min(30_000, recoveryDeadline ? Math.max(1, recoveryDeadline - Date.now()) : 30_000));
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let terminal = false;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
      if (config.token) headers.Authorization = `Bearer ${config.token}`;
      if (resume) headers['Last-Event-ID'] = String(cursor);
      else if (config.creationToken) headers['X-Agent-Creation-Token'] = config.creationToken;
      const res = await fetcher(config.url, {
        method: 'POST', headers, signal: controller.signal,
        body: JSON.stringify(resume ? { run_id: config.options.run_id, resume: true } : config.options),
      });
      resume = true;
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        throw new AgentTransportError(body.error ?? `请求失败 (${res.status})`, res.status >= 500 || res.status === 429);
      }
      resume = true;
      if (!res.body) throw new AgentTransportError('未收到流式响应', true);
      reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parse = createSseParser((data, frameId) => {
        let event: T;
        try { event = JSON.parse(data) as T; }
        catch { throw new AgentTransportError('流式响应格式错误'); }
        if (event.run_id && event.run_id !== config.options.run_id) throw new AgentTransportError('响应任务不匹配');
        // Heartbeats need not have an id. All durable events do.
        if (event.type === 'ping' && frameId === undefined && event.event_id === undefined) return;
        const seq = Number(frameId ?? event.event_id);
        if (!Number.isSafeInteger(seq) || seq < 1) throw new AgentTransportError('响应缺少事件序号');
        if (seq <= cursor) return;
        if (seq !== cursor + 1) throw new AgentTransportError('响应事件不连续');
        try { config.onEvent?.({ ...event, run_id: config.options.run_id, event_id: seq }); }
        catch (error) { throw new AgentTransportError(error instanceof Error ? error.message : '保存回复失败'); }
        cursor = seq;
        recoveryDeadline = 0;
        failures = 0;
        if (['done', 'clarify', 'error', 'cancelled'].includes(event.type)) terminal = true;
      });
      while (!terminal) {
        const { done, value } = await reader.read();
        clearTimeout(idleTimer);
        idleTimer = setTimeout(abort, 30_000);
        if (value) parse(decoder.decode(value, { stream: true }));
        if (done) { parse(decoder.decode()); break; }
      }
      if (terminal) return;
      throw new AgentTransportError('连接中断', true);
    } catch (error) {
      if (config.signal?.aborted) throw new DOMException('Disconnected', 'AbortError');
      if (error instanceof AgentTransportError && !error.retryable) throw error;
      // Consumer failures (including persistence) must never be mistaken for network failures.
      if (!(error instanceof AgentTransportError) && !(error instanceof TypeError) && !(error instanceof DOMException && error.name === 'AbortError')) throw error;
      if (!recoveryDeadline) recoveryDeadline = Date.now() + recoveryMs;
      if (Date.now() >= recoveryDeadline) throw new AgentTransportError('连接恢复超时，请重新提问');
      config.onReconnect?.();
    } finally {
      clearTimeout(idleTimer);
      config.signal?.removeEventListener('abort', abort);
      await reader?.cancel().catch(() => {});
      controller.abort();
    }
    await retryDelay(Math.min((config.retryBaseMs ?? 500) * 2 ** Math.min(failures++, 5), 10_000, Math.max(0, recoveryDeadline - Date.now())), config.signal);
    if (Date.now() >= recoveryDeadline && recoveryDeadline) throw new AgentTransportError('连接恢复超时，请重新提问');
  }
}
