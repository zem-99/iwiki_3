#!/usr/bin/env python3
"""一次性迁移：把 iwiki 存量用户按 email（小写精确）回填 UniSSO 映射。

用法（默认 dry-run，只输出统计，不改库）：
  python3 backfill-unisso-mapping.py \
    --db /root/SSE_Market/iWiki/api/data/iwiki.db \
    --mapping /root/unisso-migration/mapping.jsonl \
    --creds /root/unisso-migration/iwiki-local-creds.jsonl

确认无误后加 --apply：先备份 iwiki.db（SQLite backup API，含 WAL 内容），
再在同一事务里回填 users.sso_sub / users.sse_sub，并对有 sse_sub 的用户
从集市 bcrypt 复制故障备用密码到 local_credentials（INSERT OR IGNORE，
不覆盖用户后来自己设置的密码）。

规则：
- 只做这一次离线迁移；运行时登录仍按 sub / sse_sub 精确关联，绝不按 email 合并。
- email 在 iwiki 里重复的用户：已有 sso_sub 的那份只补 sse_sub；没有 sso_sub
  的旧账号跳过（同 email 已有 SSO 账号 = 已迁移，不能把两个账号并成一个）。
- 目标 sso_sub 已被其他 iwiki 用户占用、或本地 sso_sub/sse_sub 与映射不一致
  的用户跳过并计入 conflicts，绝不覆盖既有身份。
- 任何输出都不打印密码哈希。
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

DEFAULT_ORG_ID = "org-sse"


def load_mapping(path: Path) -> dict[str, dict]:
    by_email: dict[str, dict] = {}
    dup = Counter()
    with path.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            email = (row.get("email") or "").strip().lower()
            if not email or not row.get("sso_sub"):
                continue
            dup[email] += 1
            by_email[email] = row
    return {e: r for e, r in by_email.items() if dup[e] == 1}


def load_creds(path: Path | None) -> dict[int, str]:
    if not path:
        return {}
    creds: dict[int, str] = {}
    with path.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            mid = row.get("market_user_id")
            pwd = row.get("password")
            if isinstance(mid, int) and isinstance(pwd, str) and pwd.startswith("$2"):
                creds[mid] = pwd
    return creds


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--db", required=True, type=Path)
    parser.add_argument("--mapping", required=True, type=Path)
    parser.add_argument("--creds", type=Path, help="集市密码导出 JSONL：{market_user_id, password}")
    parser.add_argument("--backup-dir", type=Path, default=Path("/root/SSE_Market/iWiki/backups"))
    parser.add_argument("--apply", action="store_true", help="真正写库（先备份）；缺省为 dry-run")
    args = parser.parse_args()

    mapping = load_mapping(args.mapping)
    creds = load_creds(args.creds)
    if args.apply and args.creds and not creds:
        print("错误：--creds 提供了但一条有效记录都没有，拒绝执行", file=sys.stderr)
        return 1

    db = sqlite3.connect(str(args.db))
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA busy_timeout=10000")

    users = db.execute(
        "SELECT id, name, email, sso_sub, sse_sub FROM users"
    ).fetchall()
    by_email: dict[str, list[sqlite3.Row]] = defaultdict(list)
    for u in users:
        email = (u["email"] or "").strip().lower()
        if email:
            by_email[email].append(u)
    members = {r["user_id"] for r in db.execute("SELECT user_id FROM org_members WHERE org_id=?", (DEFAULT_ORG_ID,))}
    cred_table = db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='local_credentials'"
    ).fetchone()
    has_cred = (
        {r["user_id"] for r in db.execute("SELECT user_id FROM local_credentials")}
        if cred_table
        else set()
    )

    subs_taken = {u["sso_sub"] for u in users if u["sso_sub"]}

    stats = Counter()
    skipped: list[tuple[str, str, str]] = []
    updates: list[tuple[str, str, str]] = []  # (user_id, sso_sub, sse_sub)
    creds_todo: list[tuple[str, int]] = []

    for u in users:
        uid = u["id"]
        email = (u["email"] or "").strip().lower()
        cur_sso = (u["sso_sub"] or "").strip()
        cur_sse = (u["sse_sub"] or "").strip()
        stats["users_total"] += 1

        if not email:
            stats["skip_no_email"] += 1
            continue
        m = mapping.get(email)
        if m is None:
            stats["skip_no_mapping"] += 1
            skipped.append((uid, email, "no-mapping"))
            continue

        target_sso = m["sso_sub"]
        target_sse = str(m["market_user_id"])

        group = by_email[email]
        if len(group) > 1:
            if cur_sso:
                # 已是 SSO 账号：只补缺失的 sse_sub
                if cur_sse and cur_sse != target_sse:
                    stats["conflict_sse"] += 1
                    skipped.append((uid, email, f"sse-mismatch {cur_sse}!={target_sse}"))
                    continue
                if cur_sse == target_sse:
                    stats["already_ok"] += 1
                updates.append((uid, cur_sso, target_sse))
                creds_todo.append((uid, int(target_sse)))
                stats["update_sse_only"] += 1
            else:
                # 同 email 已有另一份账号：旧账号视为重复，不动
                stats["skip_dup_email_legacy"] += 1
                skipped.append((uid, email, "dup-email-legacy"))
            continue

        if cur_sso:
            if cur_sso != target_sso:
                stats["conflict_sso"] += 1
                skipped.append((uid, email, f"sso-mismatch {cur_sso[:8]}!={target_sso[:8]}"))
                continue
            stats["already_sso"] += 1
        elif target_sso in subs_taken:
            stats["conflict_target_taken"] += 1
            skipped.append((uid, email, "target-sso-taken"))
            continue
        if cur_sse and cur_sse != target_sse:
            stats["conflict_sse"] += 1
            skipped.append((uid, email, f"sse-mismatch {cur_sse}!={target_sse}"))
            continue

        if not cur_sso or not cur_sse:
            updates.append((uid, target_sso, cur_sse or target_sse))
            if not cur_sso:
                stats["update_sso"] += 1
            if not cur_sse:
                stats["update_sse"] += 1
        else:
            stats["already_ok"] += 1
        creds_todo.append((uid, int(target_sse)))

    final_sse = {u["id"]: (u["sse_sub"] or "").strip() for u in users}
    for uid, _sso, sse in updates:
        final_sse[uid] = sse
    sse_after = sum(1 for v in final_sse.values() if v)
    creds_missing = 0
    creds_existing = 0
    creds_insert = 0
    for uid, mid in creds_todo:
        if uid in has_cred:
            creds_existing += 1
        elif mid in creds:
            creds_insert += 1
        else:
            creds_missing += 1

    print("=== dry-run 统计 ===" if not args.apply else "=== 执行 ===")
    print(f"users total                {stats['users_total']}")
    print(f"matched mapping rows       {len(mapping)}")
    print(f"would set sso_sub          {stats['update_sso']}")
    print(f"would set sse_sub          {stats['update_sse']} (+{stats['update_sse_only']} dup-email sso users)")
    print(f"already consistent         {stats['already_sso'] + stats['already_ok']}")
    print(f"conflicts (skip)           sso={stats['conflict_sso']} sse={stats['conflict_sse']} taken={stats['conflict_target_taken']}")
    print(f"skip dup-email legacy      {stats['skip_dup_email_legacy']}")
    print(f"skip no-mapping            {stats['skip_no_mapping']}")
    print(f"skip no-email              {stats['skip_no_email']}")
    print(f"sse_sub after (est)        {sse_after}")
    print(f"local creds: insert={creds_insert} keep-existing={creds_existing} no-market-hash={creds_missing}")
    if skipped:
        print("skipped detail:")
        for uid, email, reason in skipped:
            print(f"  {uid}  {email}  {reason}")

    if not args.apply:
        print("\ndry-run 结束，未修改数据库。确认后加 --apply 执行。")
        db.close()
        return 0

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup_dir = args.backup_dir / f"{stamp}-iwiki-db-pre-unisso-mapping"
    backup_dir.mkdir(parents=True, exist_ok=True)
    backup_path = backup_dir / "iwiki.db"
    dst = sqlite3.connect(str(backup_path))
    with dst:
        db.backup(dst)
    dst.close()
    os.chmod(backup_path, 0o600)
    print(f"backup -> {backup_path}")

    now = datetime.now().isoformat(timespec="seconds")
    db.execute("BEGIN")
    try:
        db.execute(
            """CREATE TABLE IF NOT EXISTS local_credentials (
                 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                 password_hash TEXT NOT NULL,
                 updated_at TEXT NOT NULL
               )"""
        )
        upd = db.cursor()
        applied_sso = applied_sse = 0
        for uid, sso, sse in updates:
            u = db.execute("SELECT sso_sub, sse_sub FROM users WHERE id=?", (uid,)).fetchone()
            new_sso = sso if not (u["sso_sub"] or "").strip() else u["sso_sub"]
            new_sse = sse if not (u["sse_sub"] or "").strip() else u["sse_sub"]
            if new_sso != (u["sso_sub"] or "") or new_sse != (u["sse_sub"] or ""):
                upd.execute(
                    "UPDATE users SET sso_sub=?, sse_sub=? WHERE id=?", (new_sso, new_sse, uid)
                )
                if new_sso != (u["sso_sub"] or ""):
                    applied_sso += 1
                if new_sse != (u["sse_sub"] or ""):
                    applied_sse += 1
        ins_cred = db.cursor()
        inserted = 0
        for uid, mid in creds_todo:
            if uid in has_cred or mid not in creds:
                continue
            ins_cred.execute(
                "INSERT OR IGNORE INTO local_credentials (user_id, password_hash, updated_at) VALUES (?,?,?)",
                (uid, creds[mid], now),
            )
            inserted += ins_cred.rowcount
        # 回填后带上 sse_sub 却不在组织里的用户补齐成员身份（幂等）
        fixed_members = 0
        for uid, _mid in creds_todo:
            if uid not in members:
                db.execute(
                    "INSERT OR IGNORE INTO org_members (org_id, user_id, role, created_at) VALUES (?,?, 'member', ?)",
                    (DEFAULT_ORG_ID, uid, now),
                )
                db.execute(
                    "UPDATE users SET org_id=COALESCE(NULLIF(org_id,''),?) WHERE id=?",
                    (DEFAULT_ORG_ID, uid),
                )
                fixed_members += 1
        db.execute("COMMIT")
        print(f"applied: sso_sub={applied_sso} sse_sub={applied_sse} credentials={inserted} org_members_fixed={fixed_members}")
    except Exception:
        db.execute("ROLLBACK")
        raise

    dup = db.execute(
        "SELECT sso_sub, COUNT(*) c FROM users WHERE sso_sub IS NOT NULL AND TRIM(sso_sub)<>'' GROUP BY sso_sub HAVING c>1"
    ).fetchall()
    if dup:
        print(f"错误：回填后 sso_sub 仍有 {len(dup)} 组重复", file=sys.stderr)
        db.close()
        return 1
    n_sso = db.execute("SELECT COUNT(*) FROM users WHERE sso_sub IS NOT NULL AND TRIM(sso_sub)<>''").fetchone()[0]
    n_sse = db.execute("SELECT COUNT(*) FROM users WHERE sse_sub IS NOT NULL AND TRIM(sse_sub)<>''").fetchone()[0]
    n_cred = db.execute("SELECT COUNT(*) FROM local_credentials").fetchone()[0]
    n_idx = db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='idx_users_sso_sub'").fetchone()[0]
    print(f"validate: unique index={bool(n_idx)} sso_sub={n_sso} sse_sub={n_sse} local_credentials={n_cred}")
    db.close()
    print("done")
    return 0


if __name__ == "__main__":
    sys.exit(main())
