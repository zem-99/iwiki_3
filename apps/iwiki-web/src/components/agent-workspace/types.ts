export type AgentId = 'courses' | 'research' | 'growth' | 'organization';
export type Mode = 'multi' | 'single';
export type Status = 'idle' | 'unused' | 'queued' | 'searching' | 'returned' | 'empty' | 'failed' | 'cancelled';
export interface Agent { id: AgentId; name: string; short: string; en: string; color: string; icon: string; description: string; capabilities: string[]; welcome: string; prompts: string[] }
export interface Resource { id: string; title: string; description: string; agent: AgentId; kind: string; body: string }
export interface Task { status: Status; task: string; progress: string; count: number; summary: string }
export interface Plan { agents: AgentId[]; title: string; answer: string; results: Resource[]; fallback: boolean; tasks: Partial<Record<AgentId, string>> }
export interface TimelineEntry { id: number; time: string; text: string; agent?: AgentId; type: string }
export interface Message { id: number; role: 'user' | 'assistant'; text: string; label: string; plan?: Plan; results: Resource[]; state?: 'running' | 'completed' | 'cancelled'; failed?: boolean; query?: string; mode?: Mode; agent?: AgentId }
export type DemoEvent =
  | { type: 'run.started'; text: string }
  | { type: 'plan.created'; plan: Plan; text: string }
  | { type: 'task.dispatched' | 'agent.started' | 'agent.progress' | 'agent.empty' | 'agent.failed'; agent: AgentId; text: string }
  | { type: 'agent.completed'; agent: AgentId; text: string; results: Resource[] }
  | { type: 'synthesis.started'; text: string; results: Resource[] }
  | { type: 'answer.delta'; text: string }
  | { type: 'run.completed' | 'run.cancelled'; text: string };
export interface DemoClock { setTimeout(fn: () => void, delay: number): unknown; clearTimeout(id: unknown): void }
