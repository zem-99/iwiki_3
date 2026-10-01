import {
  closeSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
} from 'fs';
import { join, dirname } from 'path';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import * as fs from 'fs';
import git from 'isomorphic-git';
import http from 'isomorphic-git/http/node';
import AdmZip from 'adm-zip';
import { getGitCredentialForHost } from './code-wiki-git-credentials.js';

export type FetchedRepo = {
  branch: string;
  commit: string;
  method: 'zip' | 'git';
};

type RepoIdentity = {
  host: string;
  owner: string;
  repo: string;
  httpsOrigin: string;
  cloneUrl: string;
};

function parseRepoIdentity(repoUrl: string): RepoIdentity | null {
  try {
    let s = repoUrl.trim();
    const ssh = s.match(/^git@([^:]+):(.+)$/i);
    if (ssh) s = `https://${ssh[1]}/${ssh[2]}`;
    s = s.replace(/^ssh:\/\/git@/i, 'https://').replace(/^git:\/\//i, 'https://');
    if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
    const u = new URL(s);
    let path = u.pathname.replace(/\/+/g, '/').replace(/\/$/, '');
    if (path.endsWith('.git')) path = path.slice(0, -4);
    const parts = path.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1];
    const httpsOrigin = `${u.protocol}//${u.host}`;
    return {
      host: u.hostname.toLowerCase(),
      owner,
      repo,
      httpsOrigin,
      cloneUrl: `${httpsOrigin}/${owner}/${repo}.git`,
    };
  } catch {
    return null;
  }
}

async function fetchJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'sse-iwiki-codewiki' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function resolveDefaultBranch(id: RepoIdentity): Promise<string> {
  if (id.host.includes('github')) {
    const data = await fetchJson(`https://api.github.com/repos/${id.owner}/${id.repo}`);
    const b = typeof data?.default_branch === 'string' ? data.default_branch : '';
    if (b) return b;
  }
  if (id.host.includes('gitee')) {
    const data = await fetchJson(
      `https://gitee.com/api/v5/repos/${id.owner}/${id.repo}`
    );
    const b = typeof data?.default_branch === 'string' ? data.default_branch : '';
    if (b) return b;
  }
  if (id.host.includes('gitlab')) {
    const data = await fetchJson(
      `${id.httpsOrigin}/api/v4/projects/${encodeURIComponent(`${id.owner}/${id.repo}`)}`
    );
    const b = typeof data?.default_branch === 'string' ? data.default_branch : '';
    if (b) return b;
  }
  return 'main';
}

/**
 * 仅保留「网页端可直接拿到二进制 zip」的平台。
 * Gitee 网页 ZIP 会返回验证码 HTML（HTTP 200），API zipball 需登录，故不走 zip。
 */
function archiveUrlCandidates(id: RepoIdentity, branch: string): string[] {
  const { owner, repo, host, httpsOrigin } = id;
  const encBranch = encodeURIComponent(branch);
  if (host.includes('github')) {
    return [
      `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/${encBranch}`,
      `https://github.com/${owner}/${repo}/archive/refs/heads/${encBranch}.zip`,
      `https://codeload.github.com/${owner}/${repo}/zip/${encBranch}`,
    ];
  }
  if (host.includes('gitlab')) {
    return [
      `${httpsOrigin}/${owner}/${repo}/-/archive/${encBranch}/${repo}-${encBranch}.zip`,
    ];
  }
  return [];
}

function assertLooksLikeZip(filePath: string) {
  const fd = openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(4);
    const n = readSync(fd, buf, 0, 4, 0);
    if (n < 2 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      throw new Error('响应不是有效 ZIP（可能是验证页/登录页 HTML）');
    }
  } finally {
    closeSync(fd);
  }
}

async function downloadFile(url: string, destFile: string): Promise<void> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'sse-iwiki-codewiki', Accept: '*/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/json')) {
    throw new Error(`非 ZIP 响应（Content-Type: ${ct.split(';')[0] || 'unknown'}）`);
  }
  mkdirSync(dirname(destFile), { recursive: true });
  const nodeStream = Readable.fromWeb(res.body as import('stream/web').ReadableStream);
  await pipeline(nodeStream, createWriteStream(destFile));
}

function flattenExtractedRoot(extractDir: string, dest: string) {
  const entries = readdirSync(extractDir).filter((n) => n !== '.' && n !== '..');
  if (entries.length === 1) {
    const only = join(extractDir, entries[0]);
    if (statSync(only).isDirectory()) {
      mkdirSync(dest, { recursive: true });
      for (const name of readdirSync(only)) {
        renameSync(join(only, name), join(dest, name));
      }
      return;
    }
  }
  mkdirSync(dest, { recursive: true });
  for (const name of entries) {
    renameSync(join(extractDir, name), join(dest, name));
  }
}

function guessCommitFromFolder(extractDir: string): string {
  const entries = readdirSync(extractDir);
  if (entries.length !== 1) return '';
  const m = entries[0].match(/-([0-9a-f]{7,40})$/i);
  return m?.[1] || '';
}

async function tryFetchZip(
  id: RepoIdentity,
  branch: string,
  work: string,
  dest: string
): Promise<FetchedRepo | null> {
  const urls = archiveUrlCandidates(id, branch);
  if (!urls.length) return null;

  for (const url of urls) {
    const zipPath = join(work, 'repo.zip');
    const extractDir = join(work, 'extract');
    try {
      if (existsSync(zipPath)) rmSync(zipPath, { force: true });
      if (existsSync(extractDir)) rmSync(extractDir, { recursive: true, force: true });
      await downloadFile(url, zipPath);
      assertLooksLikeZip(zipPath);
      const zip = new AdmZip(zipPath);
      mkdirSync(extractDir, { recursive: true });
      zip.extractAllTo(extractDir, true);
      const commit = guessCommitFromFolder(extractDir);
      flattenExtractedRoot(extractDir, dest);
      if (!existsSync(dest) || readdirSync(dest).length === 0) {
        throw new Error('解压结果为空');
      }
      return { branch, commit, method: 'zip' };
    } catch {
      if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
    }
  }
  return null;
}

type CloneAuth = {
  username: string;
  password: string;
} | null;

async function finishClone(dest: string, preferredBranch: string): Promise<FetchedRepo> {
  let branch = preferredBranch;
  let commit = '';
  try {
    branch = (await git.currentBranch({ fs, dir: dest, fullname: false })) || preferredBranch;
  } catch {
    /* ignore */
  }
  try {
    commit = await git.resolveRef({ fs, dir: dest, ref: 'HEAD' });
  } catch {
    /* ignore */
  }
  const gitDir = join(dest, '.git');
  if (existsSync(gitDir)) {
    rmSync(gitDir, { recursive: true, force: true });
  }
  if (!readdirSync(dest).length) {
    throw new Error('克隆结果为空');
  }
  return { branch, commit, method: 'git' };
}

async function runClone(
  id: RepoIdentity,
  dest: string,
  auth: CloneAuth,
  ref?: string
): Promise<void> {
  await git.clone({
    fs,
    http,
    dir: dest,
    url: id.cloneUrl,
    ...(ref ? { ref } : {}),
    singleBranch: true,
    depth: 1,
    headers: { 'User-Agent': 'git/2.40.0 sse-iwiki-codewiki' },
    ...(auth
      ? {
          onAuth: () => ({ username: auth.username, password: auth.password }),
        }
      : {}),
  });
}

/**
 * 纯 JS 浅克隆（不依赖本机 git 二进制）。
 * Gitee 公开仓网页 ZIP 需验证码，但 git-upload-pack 可匿名访问；
 * 若管理员配置了平台账号，匿名失败后会带凭证重试（私有仓 / 限流预留）。
 */
async function cloneWithIsomorphicGit(
  id: RepoIdentity,
  preferredBranch: string,
  dest: string
): Promise<FetchedRepo> {
  if (existsSync(dest)) {
    rmSync(dest, { recursive: true, force: true });
  }
  mkdirSync(dest, { recursive: true });

  const platformCred = getGitCredentialForHost(id.host);
  const authModes: { label: string; auth: CloneAuth }[] = [{ label: 'anon', auth: null }];
  if (platformCred) {
    authModes.push({
      label: 'auth',
      auth: { username: platformCred.username, password: platformCred.secret },
    });
  }

  const branches = [...new Set([preferredBranch, 'main', 'master', 'develop', 'dev'])];
  const errors: string[] = [];

  for (const { label, auth } of authModes) {
    for (const branch of branches) {
      try {
        if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
        mkdirSync(dest, { recursive: true });
        await runClone(id, dest, auth, branch);
        return await finishClone(dest, branch);
      } catch (e) {
        errors.push(`${label}/${branch}: ${e instanceof Error ? e.message : String(e)}`);
        if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
      }
    }

    try {
      if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
      mkdirSync(dest, { recursive: true });
      await runClone(id, dest, auth);
      return await finishClone(dest, preferredBranch);
    } catch (e) {
      errors.push(`${label}/HEAD: ${e instanceof Error ? e.message : String(e)}`);
      if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
    }
  }

  throw new Error(errors.slice(0, 4).join('；') || 'git 协议克隆失败');
}

/**
 * 拉取公开仓库源码并解压到 dest（不依赖本机 git 二进制）。
 * GitHub：优先 zip；Gitee：走 git 协议浅克隆（网页 ZIP 有验证码）。
 */
export async function fetchRepoArchive(
  repoUrl: string,
  dest: string
): Promise<FetchedRepo> {
  const id = parseRepoIdentity(repoUrl);
  if (!id) {
    throw new Error('无法识别仓库地址，请使用 https://gitee.com/用户/仓库 或 GitHub 链接');
  }

  if (existsSync(dest)) {
    rmSync(dest, { recursive: true, force: true });
  }

  const preferred = await resolveDefaultBranch(id);
  const work = join(dirname(dest), `_zip_${Date.now()}`);
  mkdirSync(work, { recursive: true });

  const errors: string[] = [];
  try {
    const branches = [...new Set([preferred, 'main', 'master', 'develop', 'dev'])];
    for (const branch of branches) {
      try {
        const viaZip = await tryFetchZip(id, branch, work, dest);
        if (viaZip) return viaZip;
      } catch (e) {
        errors.push(`zip/${branch}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    try {
      return await cloneWithIsomorphicGit(id, preferred, dest);
    } catch (e) {
      errors.push(`git: ${e instanceof Error ? e.message : String(e)}`);
    }
  } finally {
    try {
      rmSync(work, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }

  throw new Error(
    `无法下载公开源码，请确认仓库可公开访问（无需登录）。详情：${errors.slice(0, 3).join('；')}`.slice(
      0,
      800
    )
  );
}
