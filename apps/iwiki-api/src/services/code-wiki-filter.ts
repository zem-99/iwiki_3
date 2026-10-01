import { createHash } from 'crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, extname } from 'path';

const IGNORE_DIR_NAMES = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  'coverage',
  'vendor',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  '.turbo',
  '.cache',
]);

const IGNORE_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.svg',
  '.mp4',
  '.mp3',
  '.wav',
  '.avi',
  '.mov',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.otf',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.rar',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.lock',
  '.map',
  '.min.js',
  '.min.css',
]);

const IGNORE_FILES = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'composer.lock',
  'Cargo.lock',
  '.DS_Store',
  'Thumbs.db',
]);

const MAX_FILE_BYTES = Number(process.env.CODE_WIKI_MAX_FILE_BYTES) || 500_000;
/** 默认尽量纳入全部可分析源码；可用环境变量下调。0 = 不限制 */
const MAX_FILES = (() => {
  const raw = process.env.CODE_WIKI_MAX_FILES;
  if (raw === undefined || raw === '') return 20_000;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 20_000;
  return Math.floor(n);
})();
const SOURCE_EXT = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.vue',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.cs',
  '.cpp',
  '.cc',
  '.c',
  '.h',
  '.hpp',
  '.rb',
  '.php',
  '.swift',
  '.md',
  '.json',
  '.yml',
  '.yaml',
  '.toml',
  '.sql',
  '.sh',
  '.dockerfile',
]);

export type RepoFile = {
  path: string;
  size: number;
  hash: string;
  content: string;
  language: string;
};

function shouldSkipDir(name: string) {
  return IGNORE_DIR_NAMES.has(name) || name.startsWith('.');
}

function shouldSkipFile(name: string, relPath: string) {
  if (IGNORE_FILES.has(name)) return true;
  if (name.startsWith('.env')) return true;
  const lower = name.toLowerCase();
  if (lower.endsWith('.min.js') || lower.endsWith('.min.css')) return true;
  const ext = extname(name).toLowerCase();
  if (IGNORE_EXT.has(ext)) return true;
  // 无扩展名的大体量二进制在后续 size 限制里处理
  if (ext && !SOURCE_EXT.has(ext) && !['.txt', '.xml', '.html', '.css', '.scss', '.less'].includes(ext)) {
    // 允许少量配置；其余非源码跳过
    if (!['.gitignore', '.editorconfig', '.npmrc'].includes(name)) {
      if (!SOURCE_EXT.has(ext)) return true;
    }
  }
  if (relPath.includes('public/') && IGNORE_EXT.has(ext)) return true;
  return false;
}

function langOf(path: string): string {
  const ext = extname(path).toLowerCase();
  const map: Record<string, string> = {
    '.ts': 'TypeScript',
    '.tsx': 'TypeScript',
    '.js': 'JavaScript',
    '.jsx': 'JavaScript',
    '.vue': 'Vue',
    '.py': 'Python',
    '.go': 'Go',
    '.rs': 'Rust',
    '.java': 'Java',
    '.md': 'Markdown',
    '.json': 'JSON',
    '.yml': 'YAML',
    '.yaml': 'YAML',
    '.sql': 'SQL',
  };
  return map[ext] ?? (ext.slice(1) || 'text');
}

/** 扫描仓库，忽略资源/依赖目录，返回可分析源码（默认尽量全量，可环境变量限制） */
export function collectRepoFiles(repoRoot: string): RepoFile[] {
  const out: RepoFile[] = [];
  const unlimited = MAX_FILES === 0;

  function walk(dir: string) {
    if (!unlimited && out.length >= MAX_FILES) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (!unlimited && out.length >= MAX_FILES) return;
      const full = join(dir, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (shouldSkipDir(name)) continue;
        walk(full);
        continue;
      }
      if (!st.isFile()) continue;
      const rel = relative(repoRoot, full).replace(/\\/g, '/');
      if (shouldSkipFile(name, rel)) continue;
      if (st.size <= 0 || st.size > MAX_FILE_BYTES) continue;
      let content: string;
      try {
        const buf = readFileSync(full);
        if (buf.includes(0)) continue;
        content = buf.toString('utf8');
      } catch {
        continue;
      }
      const hash = createHash('sha256').update(content).digest('hex');
      out.push({ path: rel, size: st.size, hash, content, language: langOf(rel) });
    }
  }

  if (existsSync(repoRoot)) walk(repoRoot);

  const score = (p: string) => {
    const lower = p.toLowerCase();
    if (lower === 'readme.md' || lower === 'readme') return 0;
    if (/(^|\/)readme(\.[a-z0-9]+)?$/i.test(lower)) return 1;
    if (/(^|\/)(docs?|documentation|wiki|adr|rfcs?)(\/|$)/i.test(lower) && lower.endsWith('.md'))
      return 2;
    if (/\.(md|rst|adoc)$/i.test(lower)) return 3;
    if (/(^|\/)(changelog|contributing|architecture|design|guide)/i.test(lower)) return 4;
    if (/(^|\/)(package\.json|pyproject\.toml|go\.mod|cargo\.toml|pom\.xml)$/.test(lower)) return 5;
    if (/(^|\/)(routes?|controllers?|api)\//.test(lower)) return 6;
    if (/(^|\/)(src|app|apps|packages)\//.test(lower)) return 7;
    return 9;
  };
  out.sort((a, b) => score(a.path) - score(b.path) || a.path.localeCompare(b.path));
  return out;
}

/** 挑选项目内「文档类」文件：README 优先，其次 docs/ 与各类说明文档 */
export function selectProjectDocFiles(files: RepoFile[], limit = 40): RepoFile[] {
  const isDoc = (p: string) => {
    const lower = p.toLowerCase();
    if (/(^|\/)readme(\.[a-z0-9]+)?$/i.test(lower)) return true;
    if (/\.(md|rst|adoc|txt)$/i.test(lower)) {
      // 排除巨大 lock 类；普通说明保留
      if (lower.includes('node_modules') || lower.includes('package-lock')) return false;
      return true;
    }
    if (/(^|\/)(docs?|documentation|wiki|adr|rfcs?|guides?)\//i.test(lower)) return true;
    if (/(changelog|contributing|code_of_conduct|security|authors|license)/i.test(lower))
      return true;
    return false;
  };
  const docs = files.filter((f) => isDoc(f.path));
  const score = (p: string) => {
    const lower = p.toLowerCase();
    if (lower === 'readme.md' || lower === 'readme') return 0;
    if (/(^|\/)readme(\.|$)/i.test(lower)) return 1;
    if (/(^|\/)docs?\//i.test(lower)) return 2;
    if (/(architecture|design|overview|getting-started|guide)/i.test(lower)) return 3;
    return 5;
  };
  return [...docs].sort((a, b) => score(a.path) - score(b.path) || a.path.localeCompare(b.path)).slice(0, limit);
}

/** 无文档时的「轻量入口」：清单/配置 + 少量入口源码，供初探 */
export function selectBootstrapFiles(files: RepoFile[], limit = 20): RepoFile[] {
  const prefer =
    /(package\.json|pyproject|go\.mod|cargo\.toml|pom\.xml|composer\.json|Dockerfile|compose|main\.|index\.|app\.(ts|js|py)|cmd\/|src\/main)/i;
  return orderByPreferLocal(files, prefer).slice(0, limit);
}

function orderByPreferLocal(files: RepoFile[], prefer: RegExp): RepoFile[] {
  const preferred = files.filter((f) => prefer.test(f.path));
  const rest = files.filter((f) => !prefer.test(f.path));
  return [...preferred, ...rest];
}

export function buildRepoTreeSummary(files: RepoFile[], maxLines = 200): string {
  const lines = [
    `文件数（已过滤）：${files.length}`,
    '主要路径：',
    ...files.slice(0, maxLines).map((f) => `- ${f.path} (${f.language}, ${f.size}B)`),
  ];
  if (files.length > maxLines) lines.push(`… 另有 ${files.length - maxLines} 个文件未列出`);
  return lines.join('\n');
}

/** 将文件列表按批切分（用于多轮 LLM 探索） */
export function chunkFiles<T>(items: T[], batchSize: number): T[][] {
  const size = Math.max(1, batchSize);
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
