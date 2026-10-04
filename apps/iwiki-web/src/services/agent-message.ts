import type { RagMessage } from './ai-rag';
import type { AgentStreamEvent } from './ai-agent-client';

/** Pure reducer: message buffer and replay cursor always move together. */
export function applyAgentEvent(message: RagMessage, event: AgentStreamEvent): RagMessage {
  const run = message.agentRun;
  if (!run || run.status !== 'running' || event.run_id !== run.runId || !event.event_id || event.event_id <= run.cursor) return message;
  const next: RagMessage = {
    ...message,
    agentRun: { ...run, cursor: event.event_id, reconnecting: false },
    agentSteps: [...(message.agentSteps ?? [])],
  };
  switch (event.type) {
    case 'thinking': next.thinking = (next.thinking ?? '') + event.content; break;
    case 'delta': case 'interlude': next.content += event.content; break;
    case 'tool_call':
      if (next.agentSteps!.some((step) => step.id === event.id)) break;
      if (next.content.trim()) {
        next.agentSteps!.push({ id: `n-${run.runId}-${event.event_id}`, name: '_narration', argsSummary: '', turn: event.turn, status: 'ok', summary: next.content.trim() });
        next.content = '';
      }
      next.agentSteps!.push({ id: event.id, name: event.name, argsSummary: event.argsSummary, args: event.args, turn: event.turn, status: 'running', startedAt: Date.now() });
      break;
    case 'tool_result': {
      const index = next.agentSteps!.findIndex((step) => step.id === event.id);
      const previous = next.agentSteps![index];
      const step = { ...previous, id: event.id, name: event.name, argsSummary: previous?.argsSummary ?? '', turn: previous?.turn ?? 0, status: event.ok ? 'ok' as const : 'error' as const, ms: event.ms, summary: event.summary, error: event.error, degraded: event.degraded, kbHits: event.kbHits, webHits: event.webHits, noteRef: event.noteRef, detail: event.detail, imageUrl: event.imageUrl };
      if (index >= 0) next.agentSteps![index] = step;
      else next.agentSteps!.push(step);
      break;
    }
    case 'progress':
      next.agentRun!.progress = event.stage;
      next.agentRun!.linkIndex = event.linkIndex;
      next.agentSteps = next.agentSteps!.map((step) => step.id === event.toolCallId ? { ...step, progress: event.stage, linkIndex: event.linkIndex } : step);
      break;
    case 'usage':
      // 服务端每次下发的是「截至当前的累计快照」：整体覆盖而不是累加，
      // 这样断线重放/续传重复收到同一事件也不会把数字算多。
      next.agentRun!.usage = event.totals;
      next.agentRun!.context = event.context;
      break;
    case 'done':
      next.kbCitations = event.kbCitations;
      next.webCitations = event.webCitations;
      next.notes = event.notes;
      next.agentRun!.status = 'done';
      next.streaming = false;
      break;
    case 'clarify': next.content = event.question; next.agentRun!.status = 'clarify'; next.streaming = false; break;
    case 'error':
      next.content += `${next.content ? '\n\n' : ''}${event.message}`;
      next.agentRun!.status = 'error'; next.streaming = false; break;
    case 'cancelled': next.agentRun!.status = 'cancelled'; next.streaming = false; break;
  }
  if (!next.streaming) {
    next.agentSteps = next.agentSteps!.map((step) => step.status === 'running' ? { ...step, status: 'error', error: next.agentRun!.status === 'cancelled' ? '已停止' : '任务已结束' } : step);
  }
  return next;
}

export function canOfferWebFollowup(message: RagMessage): boolean {
  if (message.agentRun?.status !== 'done' || message.agentRun.webFollowupUsed || message.agentRun.request.webSearchFirst || message.streaming) return false;
  const steps = message.agentSteps ?? [];
  const searches = steps.filter((step) => step.name === 'search_kb' && step.status === 'ok' && !step.degraded && Array.isArray(step.kbHits));
  return searches.length > 0 && searches.every((step) => step.kbHits!.length === 0)
    && !(message.kbCitations?.length) && !(message.webCitations?.length)
    && !steps.some((step) => step.status === 'ok' && !step.degraded && ((step.webHits?.length ?? 0) > 0 || step.name === 'fetch_url'));
}

export function agentProgressLabel(stage?: string, linkIndex?: number): string {
  const labels: Record<string, string> = {
    thinking: '正在思考', search_kb: '正在检索知识库', search_web: '正在联网搜索',
    fetch_url: '正在抓取网页正文', fetching: '正在抓取网页正文', fetching_link: '正在抓取网页正文',
    searching_web: '正在联网搜索',
    organize_sources: '正在整理来源', organizing_sources: '正在整理来源',
    write_note: '正在保存笔记', saving: '正在保存笔记',
  };
  const text = stage ? labels[stage] ?? stage : '';
  return text && linkIndex != null ? `${text} · 第 ${linkIndex} 个链接` : text;
}
