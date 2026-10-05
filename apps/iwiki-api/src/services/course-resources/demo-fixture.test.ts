import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

test('the reusable isolated demo seeds two real uploads, one managed index and verifies both ZIP hashes', async () => {
  const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/course-resources-demo.mjs', '--check'], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += String(chunk); });
  child.stderr.on('data', chunk => { output += String(chunk); });
  const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
  try {
    const code = await new Promise<number | null>(resolve => child.once('exit', resolve));
    assert.equal(code, 0, output.slice(-4000));
    const line = output.split('\n').find(value => value.startsWith('COURSE_DEMO_RESULT='));
    assert.ok(line, output);
    const result = JSON.parse(line.slice('COURSE_DEMO_RESULT='.length));
    assert.deepEqual(result, { productionComposition: true, uploadedFiles: 2, managedIndexes: 1, documentLinks: 2, zipEntries: 2, zipHashesMatch: true, sharedUploadFallback: false });
  } finally { clearTimeout(timer); if (child.exitCode === null) child.kill('SIGKILL'); }
});
