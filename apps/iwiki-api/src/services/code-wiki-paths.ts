import { mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.IWIKI_DATA_DIR ?? join(__dirname, '../../data');

export function getCodeWikiRootWorkDir() {
  const dir = join(dataDir, 'code-wiki-work');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function getCodeWikiWorkDir(codeWikiId: string) {
  const dir = join(getCodeWikiRootWorkDir(), codeWikiId);
  mkdirSync(dir, { recursive: true });
  return dir;
}
