import { initSchema, isSeeded, resetDatabase } from './init.js';
import { ensureBootstrapAdmins } from '../services/platform-admin.js';
import { ensureDefaultTeam } from '../services/default-team.js';

export function seedDatabase(options?: { force?: boolean }) {
  initSchema();
  ensureDefaultTeam();

  if (options?.force) {
    resetDatabase();
    ensureDefaultTeam();
  } else if (isSeeded()) {
    return;
  }

  ensureBootstrapAdmins();

  console.log('Database initialized: empty spaces. Add spaces via platform admin.');
}

import { pathToFileURL } from 'url';

const force =
  process.argv.includes('--force') ||
  process.argv.includes('--reset') ||
  process.env.FORCE_RESEED === '1';

const isMain =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]!).href;

if (isMain) {
  seedDatabase({ force });
}
