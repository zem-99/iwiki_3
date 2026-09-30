import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { indexPage } from './rag-index.js';
import { isRagVectorConfigured } from './rag-settings.js';

export type RagReindexJobStatus = 'queued' | 'running' | 'done' | 'failed';

export type RagReindexJob = {
  id: string;
  status: RagReindexJobStatus;
  totalPages: number;
  donePages: number;
  chunks: number;
  currentPageId: string | null;
  currentTitle: string | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdBy: string;
};

const jobs = new Map<string, RagReindexJob>();
let activeJobId: string | null = null;

export function getRagReindexJob(id: string): RagReindexJob | undefined {
  return jobs.get(id);
}

export function getActiveRagReindexJob(): RagReindexJob | undefined {
  if (!activeJobId) return undefined;
  return jobs.get(activeJobId);
}

export function startRagReindexJob(createdBy: string): RagReindexJob {
  if (!isRagVectorConfigured()) {
    throw new Error('SiliconFlow API Key 未配置，无法重建索引');
  }

  const running = [...jobs.values()].find((j) => j.status === 'queued' || j.status === 'running');
  if (running) {
    return running;
  }

  const id = `rag-reindex-${nanoid(8)}`;
  const job: RagReindexJob = {
    id,
    status: 'queued',
    totalPages: 0,
    donePages: 0,
    chunks: 0,
    currentPageId: null,
    currentTitle: null,
    error: null,
    startedAt: null,
    finishedAt: null,
    createdBy,
  };
  jobs.set(id, job);
  activeJobId = id;
  void runJob(id);
  return job;
}

async function runJob(id: string) {
  const job = jobs.get(id);
  if (!job) return;

  job.status = 'running';
  job.startedAt = new Date().toISOString();

  try {
    // 先清掉孤儿 chunk：页面已删除/不存在但向量残留（历史删除遗漏、半途写入等）
    try {
      db.prepare(
        'DELETE FROM rag_chunks_vec0 WHERE rowid IN (SELECT rowid FROM page_rag_chunks WHERE page_id NOT IN (SELECT id FROM pages))'
      ).run();
    } catch {
      /* vec0 表不存在时跳过（未配置向量） */
    }
    db.prepare('DELETE FROM page_rag_chunks WHERE page_id NOT IN (SELECT id FROM pages)').run();

    const rows = db.prepare('SELECT id, title, content FROM pages WHERE deleted_at IS NULL').all() as {
      id: string;
      title: string;
      content: string;
    }[];
    job.totalPages = rows.length;

    for (const row of rows) {
      job.currentPageId = row.id;
      job.currentTitle = row.title;
      job.chunks += await indexPage(row.id, row.title, row.content);
      job.donePages += 1;
    }

    job.status = 'done';
    job.currentPageId = null;
    job.currentTitle = null;
    job.finishedAt = new Date().toISOString();
  } catch (e) {
    job.status = 'failed';
    job.error = e instanceof Error ? e.message : '重建索引失败';
    job.finishedAt = new Date().toISOString();
  } finally {
    if (activeJobId === id) activeJobId = null;
    // 保留最近任务供查询；清理过旧任务
    const finished = [...jobs.values()]
      .filter((j) => j.status === 'done' || j.status === 'failed')
      .sort((a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || ''));
    for (const old of finished.slice(5)) {
      jobs.delete(old.id);
    }
  }
}

export function ragReindexProgressPayload(job: RagReindexJob) {
  const percent =
    job.totalPages > 0 ? Math.min(100, Math.round((job.donePages / job.totalPages) * 100)) : 0;
  return {
    job: {
      ...job,
      percent,
    },
  };
}
