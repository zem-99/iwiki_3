import Database from 'better-sqlite3';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const db = new Database(join(root, 'data', 'iwiki.db'));
const user = db.prepare('SELECT id FROM users LIMIT 1').get();
if (!user) {
  console.error('no user');
  process.exit(1);
}

const res = await fetch('http://localhost:3001/api/ai/ask/stream', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${user.id}`,
    Accept: 'text/event-stream',
  },
  body: JSON.stringify({ question: '你好', model: 'deepseek-v4-flash', history: [] }),
});

console.log('status', res.status, res.headers.get('content-type'));
const text = await res.text();
console.log('body length', text.length);
console.log(text.slice(0, 1200));
console.log('thinking events', (text.match(/"type":"thinking"/g) ?? []).length);
console.log('delta events', (text.match(/"type":"delta"/g) ?? []).length);
console.log('done events', (text.match(/"type":"done"/g) ?? []).length);
