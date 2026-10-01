# -*- coding: utf-8 -*-
"""
修复 iwiki.db 中指向已废弃父空间 space-code-wiki 的站内链接。

背景：CodeWiki 子空间化迁移（code-wiki.ts backfillCodeWikiSubSpaces）只把
  pages.space_id 搬进了子空间，没有重写正文（content）里的链接，
  导致 157 条链接仍写成 /space/space-code-wiki/page/<pageId>，
  前端 usePageReader 严格校验 spaceId 后返回 404。

本脚本对每条坏链接按目标 pageId 查真实 space_id 后逐一替换（映射 100% 确定）。

用法（在仓库根目录）：
  预览（只读，不改数据）:
    python apps/iwiki-api/scripts/fix-stale-spaceid-links.py --dry-run
  执行（先自动备份，再事务内替换）:
    python apps/iwiki-api/scripts/fix-stale-spaceid-links.py
  指定数据库路径（如生产服务器）:
    python apps/iwiki-api/scripts/fix-stale-spaceid-links.py /path/to/iwiki.db --dry-run
    python apps/iwiki-api/scripts/fix-stale-spaceid-links.py /path/to/iwiki.db
"""
import sqlite3
import sys
import io
import os
import re
import shutil
from datetime import datetime

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

# 数据库路径：第 1 个位置参数可显式指定（-- 开头的参数不算），默认仓库内 data/iwiki.db
_default_db = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'iwiki.db')
)
DB_PATH = os.path.normpath(sys.argv[1]) if len(sys.argv) > 1 and not sys.argv[1].startswith('--') else _default_db
STALE_SPACE = 'space-code-wiki'
LINK_RE = re.compile(r'/space/([A-Za-z0-9_-]+)/page/([A-Za-z0-9_-]+)')

dry_run = '--dry-run' in sys.argv
print(f'[fix-stale-spaceid-links] mode={"DRY-RUN（只读）" if dry_run else "APPLY（写入）"}')

if dry_run:
    conn = sqlite3.connect(f'file:{DB_PATH}?mode=ro', uri=True)
else:
    conn = sqlite3.connect(DB_PATH, timeout=10)
cur = conn.cursor()

# 1) 找出所有正文里含 space-code-wiki 链接的页面
candidates = cur.execute(
    'SELECT id, space_id, title, content FROM pages WHERE content LIKE ?',
    (f'%/space/{STALE_SPACE}/page/%',),
).fetchall()
stale_count = cur.execute(
    'SELECT COUNT(*) FROM pages WHERE space_id = ?', (STALE_SPACE,)
).fetchone()[0]

print(f'\n[1] 含坏链接的页面数: {len(candidates)}')
print(f'    space-code-wiki 下的页面数（应为 0）: {stale_count}')

# 2) 逐条解析链接，查目标页真实空间
get_real = lambda pid: cur.execute('SELECT space_id FROM pages WHERE id=?', (pid,)).fetchone()
total_links = 0
fixed_links = 0
missing = 0
plan = []  # (源页id, 源页标题, 旧链接, 新链接)

for pid, sid, title, content in candidates:
    if not content:
        continue
    for m in LINK_RE.finditer(content):
        tspace, tpage = m.group(1), m.group(2)
        if tspace != STALE_SPACE:
            continue
        total_links += 1
        real = get_real(tpage)
        if not real:
            missing += 1
            print(f'  ! 目标页不存在: {tpage}（来自 {pid}）')
            continue
        fixed_links += 1
        plan.append((pid, title, m.group(0), f'/space/{real[0]}/page/{tpage}'))

print(f'\n[2] 坏链接总数: {total_links}')
print(f'    可修复: {fixed_links}，目标缺失: {missing}')

if dry_run or total_links == 0:
    print(f'\n[3] 预览（前 20 条）：')
    for pid, title, old, new in plan[:20]:
        print(f'  {title} [{pid}]')
        print(f'    {old}')
        print(f'  -> {new}')
    print(f'\n[done] {"未做任何修改（DRY-RUN）" if dry_run else "无改动"}')
    conn.close()
    sys.exit(0)

# 3) 备份（复制 db + wal + shm，避免运行中服务写入导致快照不一致时仍可回滚主库）
backup_dir = os.path.join(os.path.dirname(DB_PATH), 'backups')
os.makedirs(backup_dir, exist_ok=True)
stamp = datetime.now().strftime('%Y-%m-%d_%H-%M-%S')
for suffix in ('', '-wal', '-shm'):
    src = DB_PATH + suffix
    if os.path.exists(src):
        dst = os.path.join(backup_dir, f'iwiki-{stamp}{suffix}.db' if suffix == '' else f'iwiki-{stamp}{suffix}')
        shutil.copy2(src, dst)
        print(f'\n[3] 已备份: {dst}')

# 4) 事务内替换
def build_new_content(content):
    def repl(m):
        tspace, tpage = m.group(1), m.group(2)
        if tspace != STALE_SPACE:
            return m.group(0)
        real = get_real(tpage)
        return f'/space/{real[0]}/page/{tpage}' if real else m.group(0)
    return LINK_RE.sub(repl, content)

updates = [(build_new_content(c), pid) for pid, _, _, c in candidates]
try:
    cur.execute('BEGIN')
    cur.executemany('UPDATE pages SET content = ? WHERE id = ?', updates)
    conn.commit()
    print(f'[4] 已事务内更新 {len(updates)} 个页面的正文。')
except Exception as e:
    conn.rollback()
    print(f'[4] 事务回滚: {e}')
    sys.exit(1)
finally:
    conn.close()

print(f'\n[done] 修复完成：{total_links} 条坏链接已替换，剩余缺失 {missing} 条。')
print(f'       重启/刷新前端即可；旧 URL /space/{STALE_SPACE}/page/... 不再出现。')
