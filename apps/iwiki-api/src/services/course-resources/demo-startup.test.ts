import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { test } from 'node:test';

test('production demo canonicalizes a symlinked TMPDIR before using private storage', async () => {
  const root = mkdtempSync(join(tmpdir(), 'iwiki-demo-symlink-test-'));
  const target = join(root,'physical'); const alias = join(root,'alias');
  mkdirSync(target); symlinkSync(target,alias,'dir');
  try {
    const { stdout } = await promisify(execFile)(process.execPath,['--import','tsx','scripts/course-resources-demo.mjs','--check'], {
      cwd: resolve('.'), timeout: 30000, env: { ...process.env, TMPDIR: alias, TMP: alias, TEMP: alias },
    });
    assert.match(stdout,/"productionComposition":true/);
    assert.match(stdout,/"zipHashesMatch":true/);
    assert.match(stdout,/"uploadedFiles":6/);
    assert.match(stdout,/"zipEntries":6/);
    assert.match(stdout,/"semesters":\["2026 秋","2025 秋","2024 秋"\]/);
    assert.match(stdout,/"latestCourseworkSequences":\[1,2\]/);
    assert.doesNotMatch(stdout,/alias\/iwiki-course-demo/);
  } finally { rmSync(root,{recursive:true,force:true}); }
});
