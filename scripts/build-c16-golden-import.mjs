import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const packageRoot = resolve('docs/research-space/data/mentor-golden-sample-4');
const packageDirectories = readdirSync(packageRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory());
if (packageDirectories.length !== 1) {
  throw new Error(`Expected exactly one golden-sample package directory, found ${packageDirectories.length}`);
}
const dataRoot = join(packageRoot, packageDirectories[0].name);
const readJson = (name) => JSON.parse(readFileSync(join(dataRoot, name), 'utf8'));

const professorEnvelope = readJson('c15-professors-only-import.json');
const directionContent = readJson('direction-content-not-direct-import.json');
const professorDirectionLinks = readJson('professor-direction-links.json');

const uniqueParagraphs = (...values) => [...new Set(values.map((value) => String(value ?? '').trim()).filter(Boolean))];
const formatPrerequisites = (items) => items.map((item) => {
  const references = [
    item.course ? `课程：${item.course}` : '',
    item.related ? `相关方向：${item.related}` : '',
  ].filter(Boolean);
  return `- ${item.name}（${item.level}）：${item.why}${references.length ? ` [${references.join('；')}]` : ''}`;
}).join('\n');

const directions = directionContent.map((source) => ({
  externalKey: source.externalKey,
  name: source.name,
  // Both fields are prose supplied by the source package. Keeping them in the
  // current plainDescription column preserves the content without pretending
  // the package supplied a separate undergraduate-work statement.
  plainDescription: uniqueParagraphs(source.definition, source.subtitle, source.intro).join('\n\n'),
  undergraduateWork: '',
  prerequisites: formatPrerequisites(source.prerequisites ?? []),
  // The package supplies stable slugs, not editorial technology keywords.
  // Keep keywords empty instead of inventing display tags.
  keywords: [],
  isEnabled: true,
  sortOrder: source.sortOrderSuggested,
}));

const professorDirections = professorDirectionLinks.map((link) => ({
  professor: link.professor,
  direction: link.direction,
  isPrimary: link.isPrimary,
  sortOrder: link.sortOrder,
}));

const envelope = {
  ...professorEnvelope,
  directions,
  professorDirections,
};

if (envelope.professors.some((professor) => Object.hasOwn(professor, 'userId'))) {
  throw new Error('Golden professor import must not guess userId');
}
if (directions.length !== 22 || professorDirections.length !== 23) {
  throw new Error(`Unexpected golden counts: directions=${directions.length}, links=${professorDirections.length}`);
}

const outputPath = join(dataRoot, 'c16-full-import.json');
writeFileSync(outputPath, `${JSON.stringify(envelope, null, 2)}\n`, 'utf8');
console.log(outputPath);
