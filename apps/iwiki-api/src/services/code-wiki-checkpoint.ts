import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'fs';
import { join } from 'path';
import type { RepoExploration } from './code-wiki-explore.js';
import type { ExplorationReviewMemo } from './code-wiki-reviewer.js';

export type PipelinePhase =
  | 'clone'
  | 'scan'
  | 'survey'
  | 'classify'
  | 'features'
  | 'architecture'
  | 'impl'
  | 'api'
  | 'review'
  | 'plan'
  | 'write'
  | 'doc_review'
  | 'publish'
  | 'done';

export type CheckpointPage = {
  title: string;
  slug: string;
  parentSlug: string | null;
  content: string;
};

export type WikiPlanCheckpoint = {
  rootTitle: string;
  pages: {
    title: string;
    slug: string;
    parentSlug: string | null;
    focusPaths: string[];
    outline: string;
    kind?: 'features' | 'architecture' | 'api' | 'general';
  }[];
};

export type CodeWikiCheckpoint = {
  version: 1;
  mode: 'generate' | 'update';
  phase: PipelinePhase;
  modelId: string;
  branch?: string;
  commit?: string;
  fileCount?: number;
  exploration?: RepoExploration;
  /** 探索阶段 Reviewer 结论，供后续 plan/write 参考 */
  explorationReview?: ExplorationReviewMemo;
  plan?: WikiPlanCheckpoint;
  writtenPages?: CheckpointPage[];
  /** 下一篇待写索引 */
  writeIndex?: number;
  /** 更新模式是否已删除旧文档树 */
  pagesCleared?: boolean;
  updatedAt: string;
};

const PHASE_ORDER: PipelinePhase[] = [
  'clone',
  'scan',
  'survey',
  'classify',
  'features',
  'architecture',
  'impl',
  'api',
  'review',
  'plan',
  'write',
  'doc_review',
  'publish',
  'done',
];

export function checkpointPath(workDir: string) {
  return join(workDir, 'checkpoint.json');
}

export function loadCheckpoint(workDir: string): CodeWikiCheckpoint | null {
  const p = checkpointPath(workDir);
  if (!existsSync(p)) return null;
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as CodeWikiCheckpoint;
    if (!raw || raw.version !== 1 || !raw.phase) return null;
    return raw;
  } catch {
    return null;
  }
}

export function saveCheckpoint(workDir: string, cp: CodeWikiCheckpoint) {
  const next = { ...cp, updatedAt: new Date().toISOString() };
  writeFileSync(checkpointPath(workDir), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function clearCheckpoint(workDir: string) {
  const p = checkpointPath(workDir);
  try {
    if (existsSync(p)) unlinkSync(p);
  } catch {
    /* ignore */
  }
}

export function phaseReached(cp: CodeWikiCheckpoint | null, phase: PipelinePhase): boolean {
  if (!cp) return false;
  return PHASE_ORDER.indexOf(cp.phase) > PHASE_ORDER.indexOf(phase);
}

/** 当前阶段已完成（cp.phase 已越过该阶段）时可跳过 */
export function shouldSkipPhase(cp: CodeWikiCheckpoint | null, phase: PipelinePhase): boolean {
  return phaseReached(cp, phase);
}
