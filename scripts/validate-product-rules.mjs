import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
mkdirSync('.product-rules-tests', { recursive: true });
await build({ entryPoints: ['apps/iwiki-web/src/views/HomeView.test.ts'], outfile: '.product-rules-tests/home.mjs', bundle: true, platform: 'node', format: 'esm', packages: 'external' });
const result = execFileSync(process.execPath, ['--test', '.product-rules-tests/home.mjs', 'apps/iwiki-web/tests/product-rules.integration.mjs'], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
writeFileSync('product-rules-tests.log', result); process.stdout.write(result.split('\n').slice(-12).join('\n'));
