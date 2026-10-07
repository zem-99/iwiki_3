import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

test('the reusable isolated demo seeds PDF, PNG and text uploads, three real semesters, one managed index and all six ZIP hashes', async () => {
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
    assert.deepEqual(result, { productionComposition: true, uploadedFiles: 6, managedIndexes: 1, documentLinks: 6, zipEntries: 6, zipHashesMatch: true, semesters: ['2026 秋','2025 秋','2024 秋'], latestCourseworkSequences: [1,2], sharedUploadFallback: false, previewFormats: ['pdf','png','txt'] });
  } finally { clearTimeout(timer); if (child.exitCode === null) child.kill('SIGKILL'); }
});
