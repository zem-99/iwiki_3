import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { User } from '../types.js';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-feedback-'));
process.env.IWIKI_DATA_DIR = dataDir;
const { db, initSchema } = await import('../db/init.js');
initSchema();
const { createFeedbackRouter } = await import('./feedback.js');

const app = express();
app.use(express.json());
app.use('/api/feedback', createFeedbackRouter({
  db,
  authMiddleware: (req, _res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    if (!token) {
      next(Object.assign(new Error('未登录'), { status: 401 }));
      return;
    }
    req.user = {
      id: token,
      name: '同学',
      role: 'member',
      onboardingCompleted: true,
      onboardingStep: 0,
    } satisfies User;
    next();
  },
}));
const server = app.listen(0, '127.0.0.1');
let baseUrl = '';

before(async () => {
  await new Promise<void>(resolve => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/feedback`;
  db.prepare('INSERT INTO users (id,name) VALUES (?,?)').run('alice', '同学');
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('military feedback authenticates, validates, and stores module context', async () => {
  const response = await fetch(baseUrl, {
    method: 'POST',
    headers: { Authorization: 'Bearer alice', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      module: 'military_practice',
      message: '希望支持按年份筛选题目',
      context: { group: 'docx-latest-1', scope: 'all', questionId: 'q-1' },
    }),
  });
  const body = await response.json() as { id?: string; error?: string };
  assert.equal(response.status, 201, body.error);
  assert.ok(body.id);
  const row = db.prepare('SELECT user_id,module,context,message FROM module_feedback WHERE id=?').get(body.id) as any;
  assert.equal(row.user_id, 'alice');
  assert.equal(row.module, 'military_practice');
  assert.deepEqual(JSON.parse(row.context), { group: 'docx-latest-1', scope: 'all', questionId: 'q-1' });
  assert.equal(row.message, '希望支持按年份筛选题目');
});

test('military feedback rejects anonymous and short submissions', async () => {
  const anonymous = await fetch(baseUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(anonymous.status, 401);
  const short = await fetch(baseUrl, {
    method: 'POST',
    headers: { Authorization: 'Bearer alice', 'Content-Type': 'application/json' },
    body: JSON.stringify({ module: 'military_practice', message: '太短', context: {} }),
  });
  assert.equal(short.status, 400);
});
