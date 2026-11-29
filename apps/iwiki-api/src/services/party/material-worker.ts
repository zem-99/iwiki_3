import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function startMaterialWorker() {
  const script = process.env.IWIKI_MEETING_WORKER_SCRIPT;
  let child: ChildProcess | undefined;
  let restart: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function start() {
    if (!script || stopped) return;
    const temp = mkdtempSync(join(tmpdir(), 'iwiki-material-worker-'));
    child = spawn(process.env.IWIKI_MEETING_WORKER_PYTHON ?? 'python3', ['-u', script], {
      env: { ...process.env, IWIKI_NODE: process.execPath, TMPDIR: temp },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    child.once('error', (error: NodeJS.ErrnoException) =>
      console.error('[party materials] worker startup:', error.code ?? error.name));
    child.once('close', () => {
      child = undefined;
      void rm(temp, { recursive: true, force: true }).catch(() => {
        console.error('[party materials] temporary cleanup failed');
      });
      if (!stopped) restart = setTimeout(start, 2000).unref();
    });
  }

  start();
  return () => {
    stopped = true;
    clearTimeout(restart);
    child?.kill();
  };
}
