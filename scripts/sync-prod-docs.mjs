/**
 * 从生产环境 (iwiki.ssemarket.cn) 爬取文档，复制到本地 SQLite 数据库。
 *
 * 用法：先停止本地 API 服务，然后：
 *   node scripts/sync-prod-docs.mjs
 * 或在对话中输入：
 *   ! node scripts/sync-prod-docs.mjs
 */

import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';
import { nanoid } from 'nanoid';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const PROD_API = 'https://iwiki.ssemarket.cn/iwiki-api';
const TOKEN = 'user-oauth-1158';

// ========== 1. 连接本地数据库 ==========
const dataDir = resolve(ROOT, 'apps/iwiki-api/data');
const dbPath = resolve(dataDir, 'iwiki.db');
let localDb;
try {
  localDb = new Database(dbPath);
  localDb.pragma('journal_mode = WAL');
  localDb.pragma('foreign_keys = ON');
} catch (e) {
  console.error('无法连接本地数据库。请先停止本地 API 服务 (Ctrl+C)。');
  console.error(e.message);
  process.exit(1);
}

// ========== 2. 本地现有数据 ==========
const localUsers = localDb.prepare('SELECT id, name, oauth_id FROM users').all();
const localSpaces = localDb.prepare('SELECT id, name, team_id FROM spaces').all();
const localPages = localDb.prepare('SELECT id, space_id, title FROM pages').all();
const localTeams = localDb.prepare('SELECT id FROM teams').all();

const localPageIdSet = new Set(localPages.map(p => p.id));
const localSpaceIdSet = new Set(localSpaces.map(s => s.id));
const localUserIdSet = new Set(localUsers.map(u => u.id));
const localTeamIdSet = new Set(localTeams.map(t => t.id));

console.log('=== 本地现有数据 ===');
console.log(`用户: ${localUsers.length} 个`);
console.log(`空间: ${localSpaces.length} 个`);
console.log(`页面: ${localPages.length} 个`);
console.log(`团队: ${localTeams.length} 个`);

// ========== 3. HTTP ==========
async function fetchAPI(path, options = {}) {
  const url = `${PROD_API}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${TOKEN}`,
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${path} 返回 ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json();
}

// ========== 4. 写入辅助函数 ==========
function ensureTeam(teamId, name = '') {
  if (!localTeamIdSet.has(teamId)) {
    const now = new Date().toISOString();
    localDb.prepare(`INSERT OR IGNORE INTO teams (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
      .run(teamId, name || teamId, '', now, now);
    localTeamIdSet.add(teamId);
  }
}

function ensureUser(user) {
  if (!user || !user.id) return;
  if (!localUserIdSet.has(user.id)) {
    insertUser(user);
    localUserIdSet.add(user.id);
  }
}

function insertUser(user) {
  localDb.prepare(`INSERT OR IGNORE INTO users (id, name, role, oauth_id, email, avatar_url) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(user.id, user.name || '未知用户', '编辑者', user.oauthId || null, user.email || '', user.avatarUrl || '');
}

function upsertSpace(space) {
  const now = new Date().toISOString().slice(0, 10);
  // 确保 team 存在
  ensureTeam(space.teamId || 'team-default', '');
  // 确保 owner 存在
  if (space.ownerId) ensureUser({ id: space.ownerId, name: 'owner' });
  // 确保 parent space 存在（可能为 null）
  // parent 可能尚未创建，先跳过 parent_id 约束

  localDb.prepare(`
    INSERT OR REPLACE INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal, parent_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    space.id,
    space.teamId || 'team-default',
    space.name || '未命名空间',
    space.description || '',
    space.visibility || 'public',
    space.updatedAt || now,
    space.ownerId || null,
    space.isPersonal ? 1 : 0,
    null // 先不设置 parent_id，避免外键约束问题
  );
}

function upsertPage(page) {
  const now = new Date().toISOString().slice(0, 10);
  // 确保 editor 存在
  if (page.editorId) ensureUser({ id: page.editorId, name: 'editor' });

  localDb.prepare(`
    INSERT OR REPLACE INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, editor_mode, latest_rev_no)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    page.id,
    page.spaceId,
    page.parentId || null,
    page.title || '无标题',
    page.content || '',
    page.visibility || 'public',
    page.editorId || '',
    page.viewCount || 0,
    page.updatedAt || now,
    page.editorMode || 'rich',
    page.latestRevNo || 0
  );

  // page_editors
  localDb.prepare(`INSERT OR IGNORE INTO page_editors (page_id, user_id) VALUES (?, ?)`).run(page.id, page.editorId || '');
  if (page.editorUserIds) {
    for (const uid of page.editorUserIds) {
      if (uid !== page.editorId) {
        ensureUser({ id: uid, name: 'editor' });
        localDb.prepare(`INSERT OR IGNORE INTO page_editors (page_id, user_id) VALUES (?, ?)`).run(page.id, uid);
      }
    }
  }

  // page_allowed_users
  if (page.allowedUserIds && page.allowedUserIds.length > 0) {
    for (const uid of page.allowedUserIds) {
      ensureUser({ id: uid, name: 'viewer' });
      localDb.prepare(`INSERT OR IGNORE INTO page_allowed_users (page_id, user_id) VALUES (?, ?)`).run(page.id, uid);
    }
  }
}

function ensureSpaceAllowedUser(spaceId, userId) {
  localDb.prepare(`INSERT OR IGNORE INTO space_allowed_users (space_id, user_id) VALUES (?, ?)`).run(spaceId, userId);
}

// ========== 5. 主流程 ==========
async function main() {
  try {
    console.log('\n=== 连接生产环境 API ===');
    const health = await fetchAPI('/health');
    console.log('健康检查:', JSON.stringify(health));

    // 获取 bootstrap
    const bootstrap = await fetchAPI('/bootstrap');
    const prodUser = bootstrap.user;
    console.log(`\n生产用户: ${prodUser.name} (${prodUser.id})`);
    console.log(`空间数: ${bootstrap.spaces.length}`);

    // 获取生产团队列表
    let prodTeams = [];
    try {
      const teamsRes = await fetchAPI('/teams');
      prodTeams = teamsRes.teams || [];
      console.log(`团队数: ${prodTeams.length}`);
    } catch (e) {
      console.warn(`获取团队列表失败: ${e.message}`);
    }

    // 收集所有空间和页面
    const allSpaces = [...bootstrap.spaces];
    const allPageMeta = new Map();
    const allChildSpaces = [];

    for (const space of bootstrap.spaces) {
      try {
        const tree = await fetchAPI(`/spaces/${space.id}/tree`);
        if (tree.pages) for (const p of tree.pages) allPageMeta.set(p.id, p);
        if (tree.childSpaces) {
          for (const child of tree.childSpaces) {
            allChildSpaces.push(child);
            try {
              const ct = await fetchAPI(`/spaces/${child.id}/tree`);
              if (ct.pages) for (const p of ct.pages) allPageMeta.set(p.id, p);
            } catch (e2) { console.warn(`  子空间 ${child.id}: ${e2.message}`); }
          }
        }
        console.log(`  空间 "${space.name}": ${tree.pages?.length || 0} 个文档`);
      } catch (e) {
        console.warn(`  空间 ${space.id}: ${e.message}`);
      }
    }
    console.log(`\n共 ${allPageMeta.size} 个文档元数据`);

    // 获取文档完整内容
    console.log('\n=== 获取文档内容 ===');
    const pageIds = [...allPageMeta.keys()];
    const pageContents = [];
    let count = 0;
    for (const pid of pageIds) {
      try {
        const res = await fetchAPI(`/pages/${pid}`);
        if (res.page) {
          pageContents.push(res.page);
          count++;
          if (count % 10 === 0 || count === pageIds.length) process.stdout.write(`  ${count}/${pageIds.length}\n`);
        }
      } catch (e) {
        console.warn(`  跳过 ${pid}: ${e.message}`);
      }
    }
    console.log(`成功获取 ${pageContents.length} 个文档内容`);

    // ===== 导入本地数据库 =====
    console.log('\n=== 导入本地数据库 ===');

    const tx = localDb.transaction(() => {
      // 1. 创建所有团队（先于空间）
      let teamCount = 0;
      for (const t of prodTeams) {
        ensureTeam(t.id, t.name);
        teamCount++;
      }
      // 确保默认团队存在
      ensureTeam('team-default', '');
      console.log(`  团队: ${teamCount} 个`);

      // 2. 用户
      insertUser({
        id: prodUser.id,
        name: prodUser.name,
        oauthId: prodUser.oauthId,
        email: prodUser.email || '',
        avatarUrl: prodUser.avatarUrl || '',
      });
      console.log(`  用户: ${prodUser.name}`);

      // 3. 所有空间（先父空间，再子空间）
      let spaceNew = 0, spaceUp = 0;
      for (const s of [...allSpaces, ...allChildSpaces]) {
        const data = {
          id: s.id,
          teamId: s.teamId || 'team-default',
          name: s.name,
          description: s.description || '',
          visibility: s.visibility || 'public',
          updatedAt: s.updatedAt,
          ownerId: s.ownerId || null,
          isPersonal: s.isPersonal || false,
          parentId: null, // 先不设 parent 避免外键顺序问题
        };
        if (localSpaceIdSet.has(s.id)) { upsertSpace(data); spaceUp++; }
        else { upsertSpace(data); localSpaceIdSet.add(s.id); spaceNew++; }
        if (s.isPersonal && s.ownerId) ensureSpaceAllowedUser(s.id, s.ownerId);
      }
      // 第二遍设置 parent_id
      for (const s of [...allSpaces, ...allChildSpaces]) {
        if (s.parentId && localSpaceIdSet.has(s.parentId)) {
          localDb.prepare('UPDATE spaces SET parent_id = ? WHERE id = ?').run(s.parentId, s.id);
        }
      }
      console.log(`  空间: 新增 ${spaceNew}, 更新 ${spaceUp}`);

      // 4. 文档
      let pageNew = 0, pageUp = 0;
      for (const p of pageContents) {
        const data = {
          id: p.id,
          spaceId: p.spaceId,
          parentId: p.parentId || null,
          title: p.title || '无标题',
          content: p.content || '',
          visibility: p.visibility || 'public',
          editorId: p.editorId || prodUser.id,
          viewCount: p.viewCount || 0,
          updatedAt: p.updatedAt,
          editorMode: p.editorMode || 'rich',
          latestRevNo: p.latestRevNo || 0,
          allowedUserIds: p.allowedUserIds || [],
          editorUserIds: p.editorUserIds || [],
        };
        if (localPageIdSet.has(p.id)) { upsertPage(data); pageUp++; }
        else { upsertPage(data); localPageIdSet.add(p.id); pageNew++; }
      }
      console.log(`  文档: 新增 ${pageNew}, 更新 ${pageUp}`);
    });

    tx();
    console.log('\n✅ 导入完成！重启本地 API 服务即可查看。');

  } catch (err) {
    console.error('\n❌ 错误:', err.message);
    if (err.stack) console.error(err.stack);
  } finally {
    localDb.close();
  }
}

main();
