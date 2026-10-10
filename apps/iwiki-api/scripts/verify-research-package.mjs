import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync, symlinkSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const stage = mkdtempSync(join(tmpdir(), 'research-dist-package-'));
const dist = join(stage, 'dist');
process.env.IWIKI_DATA_DIR = join(stage, 'isolated-db');
process.env.IWIKI_ENV_FILE = join(stage, 'missing.env');
delete process.env.RESEARCH_DATA_DIR;
writeFileSync(join(stage, 'package.json'), JSON.stringify({ type: 'module' }));
symlinkSync(resolve('node_modules'), join(stage, 'node_modules'), 'dir');
// Reproduce the production dist-only copy and recursive data exclusion.
cpSync('apps/iwiki-api/dist', dist, { recursive: true, filter: path => basename(path) !== 'data' });
function files(path) {
  return readdirSync(path).flatMap(name => {
    const file = join(path, name);
    return statSync(file).isDirectory() ? files(file) : [file];
  });
}
const sourceRoot = resolve('apps/iwiki-api/src/research-assets');
const paths = files(sourceRoot);
for (const path of paths) {
  const copy = join(dist, 'research-assets', path.slice(sourceRoot.length + 1));
  const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
  assert.equal(hash(copy), hash(path), copy);
}
const moduleAt = relative => import(pathToFileURL(join(dist, relative)).href);
let db;
try {
  const schema = await moduleAt('db/init.js');
  db = schema.db;
  schema.initSchema();
  const { readCompetitionTimelineWorkbook } = await moduleAt('services/research-space/competition-timeline-workbook.js');
  const { listCompetitionTimeline } = await moduleAt('services/research-space/competition-timeline.js');
  const { getShowcaseSources } = await moduleAt('services/research-space/showcase.js');
  const { listCompetitionCatalog } = await moduleAt('services/research-space/catalog.js');
  assert.equal(readCompetitionTimelineWorkbook().length, 32);
  assert.equal(listCompetitionTimeline().length, 34);
  const sources = getShowcaseSources();
  assert.ok(sources.papers.size > 0);
  const catalog = listCompetitionCatalog();
  assert.ok(catalog.technology.length > 0 && catalog.nonTechnology.length > 0);
  console.log(JSON.stringify({
    package: 'dist only; data directories excluded', assets: paths.length,
    assetHashes: 'all match', workbookRows: 32, timelineRows: 34,
    showcasePapers: sources.papers.size, technologyGroups: catalog.technology.length,
    nonTechnologyGroups: catalog.nonTechnology.length,
  }));
} finally {
  db?.close();
  rmSync(stage, { recursive: true, force: true });
}
