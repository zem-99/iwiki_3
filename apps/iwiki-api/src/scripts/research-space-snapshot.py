from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


SNAPSHOT_VERSION = 1
UPLOAD_PATTERN = re.compile(r"(?:https?://(?:localhost|127\.0\.0\.1):\d+)?/api/uploads/files/([A-Za-z0-9._-]+)")
ROOT_TABLES = (
    "research_professors",
    "research_directions",
    "research_groups",
    "research_meeting_schedules",
    "research_activities",
    "research_projects",
    "research_recruitments",
    "research_team_posts",
    "research_knowledge_refs",
)
TABLE_ORDER = (
    "pages",
    "research_professors",
    "research_directions",
    "research_groups",
    "research_activities",
    "research_projects",
    "research_professor_directions",
    "research_group_professors",
    "research_meeting_schedules",
    "research_project_professors",
    "research_recruitments",
    "research_team_posts",
    "research_team_post_roles",
    "research_professor_document_bindings",
    "research_knowledge_refs",
    "research_managed_sections",
    "research_competition_catalog",
    "research_catalog_import_state",
)
PRIMARY_KEYS = {
    "pages": ("id",),
    "research_professors": ("id",),
    "research_directions": ("id",),
    "research_groups": ("id",),
    "research_meeting_schedules": ("id",),
    "research_activities": ("id",),
    "research_projects": ("id",),
    "research_recruitments": ("id",),
    "research_team_posts": ("id",),
    "research_knowledge_refs": ("id",),
    "research_professor_directions": ("professor_id", "direction_id"),
    "research_group_professors": ("group_id", "professor_id"),
    "research_project_professors": ("project_id", "professor_id"),
    "research_team_post_roles": ("team_post_id", "role_key"),
    "research_professor_document_bindings": ("professor_id",),
    "research_managed_sections": ("id",),
    "research_competition_catalog": ("id",),
    "research_catalog_import_state": ("source_system",),
}
ID_COLUMNS = {
    "research_professor_directions": {"professor_id": "research_professors", "direction_id": "research_directions"},
    "research_group_professors": {"group_id": "research_groups", "professor_id": "research_professors"},
    "research_meeting_schedules": {"group_id": "research_groups", "professor_id": "research_professors"},
    "research_project_professors": {"project_id": "research_projects", "professor_id": "research_professors"},
    "research_recruitments": {
        "professor_id": "research_professors",
        "project_id": "research_projects",
    },
    "research_team_posts": {"project_id": "research_projects"},
    "research_team_post_roles": {"team_post_id": "research_team_posts"},
    "research_professor_document_bindings": {"professor_id": "research_professors", "document_id": "pages"},
    "research_knowledge_refs": {"target_document_id": "pages"},
    "research_managed_sections": {"professor_id": "research_professors", "document_id": "pages"},
    "research_activities": {"page_id": "pages"},
    "research_projects": {"page_id": "pages"},
}


def connect(path: Path, readonly: bool = False) -> sqlite3.Connection:
    resolved = path.resolve()
    if readonly:
        connection = sqlite3.connect(f"file:{resolved.as_posix()}?mode=ro", uri=True)
    else:
        if not resolved.exists():
            raise RuntimeError(f"target database does not exist: {resolved}")
        connection = sqlite3.connect(resolved)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    connection.execute("PRAGMA busy_timeout=10000")
    return connection


def rows(connection: sqlite3.Connection, query: str, values: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
    return [dict(row) for row in connection.execute(query, values)]


def placeholders(values: set[str]) -> str:
    return ",".join("?" for _ in values) or "NULL"


def selected_snapshot(connection: sqlite3.Connection) -> dict[str, Any]:
    professors = rows(connection, "SELECT * FROM research_professors WHERE status='active' ORDER BY sort_order,name,id")
    professor_ids = {str(row["id"]) for row in professors}
    directions = rows(connection, "SELECT * FROM research_directions WHERE is_enabled=1 ORDER BY sort_order,name,id")
    direction_ids = {str(row["id"]) for row in directions}
    professor_directions = rows(
        connection,
        f"SELECT * FROM research_professor_directions WHERE professor_id IN ({placeholders(professor_ids)}) AND direction_id IN ({placeholders(direction_ids)}) ORDER BY professor_id,direction_id",
        tuple(professor_ids) + tuple(direction_ids),
    )
    meetings = rows(connection, "SELECT * FROM research_meeting_schedules WHERE status='active' ORDER BY sort_order,id")
    group_ids = {str(row["group_id"]) for row in meetings}
    groups = rows(connection, f"SELECT * FROM research_groups WHERE id IN ({placeholders(group_ids)}) ORDER BY sort_order,id", tuple(group_ids))
    group_professors = rows(connection, f"SELECT * FROM research_group_professors WHERE group_id IN ({placeholders(group_ids)}) ORDER BY group_id,professor_id", tuple(group_ids))
    activities = rows(
        connection,
        "SELECT * FROM research_activities WHERE status IN ('published','ended') AND source_system!='c16-wechat-source-pending' ORDER BY sort_order,id",
    )
    projects = rows(connection, "SELECT * FROM research_projects WHERE status='active' ORDER BY sort_order,id")
    project_ids = {str(row["id"]) for row in projects}
    project_professors = rows(connection, f"SELECT * FROM research_project_professors WHERE project_id IN ({placeholders(project_ids)}) ORDER BY project_id,professor_id", tuple(project_ids))
    recruitments = rows(connection, f"SELECT * FROM research_recruitments WHERE project_id IN ({placeholders(project_ids)}) AND status='published' ORDER BY id", tuple(project_ids))
    team_posts = rows(connection, "SELECT * FROM research_team_posts WHERE status='open' ORDER BY updated_at DESC,id")
    team_post_ids = {str(row["id"]) for row in team_posts}
    team_post_roles = rows(connection, f"SELECT * FROM research_team_post_roles WHERE team_post_id IN ({placeholders(team_post_ids)}) ORDER BY team_post_id,sort_order,role_key", tuple(team_post_ids))
    bindings = rows(
        connection,
        f"SELECT * FROM research_professor_document_bindings WHERE status='active' AND professor_id IN ({placeholders(professor_ids)}) ORDER BY professor_id",
        tuple(professor_ids),
    )
    knowledge_refs = rows(connection, "SELECT * FROM research_knowledge_refs WHERE is_enabled=1 ORDER BY ref_type,ref_key,id")
    page_ids = {
        str(value)
        for value in (
            [row.get("document_id") for row in bindings]
            + [row.get("page_id") for row in activities]
            + [row.get("page_id") for row in projects]
            + [row.get("target_document_id") for row in knowledge_refs]
        )
        if value
    }
    pages = rows(connection, f"SELECT * FROM pages WHERE id IN ({placeholders(page_ids)}) AND deleted_at IS NULL ORDER BY id", tuple(page_ids))
    if len(pages) != len(page_ids):
        found = {str(row["id"]) for row in pages}
        raise RuntimeError(f"snapshot references missing pages: {sorted(page_ids - found)}")
    managed_sections = rows(
        connection,
        f"SELECT * FROM research_managed_sections WHERE professor_id IN ({placeholders(professor_ids)}) AND document_id IN ({placeholders(page_ids)}) ORDER BY professor_id,section_key",
        tuple(professor_ids) + tuple(page_ids),
    )
    catalog = rows(connection, "SELECT * FROM research_competition_catalog ORDER BY category,group_order,award_order,id")
    catalog_state = rows(connection, "SELECT * FROM research_catalog_import_state ORDER BY source_system")
    tables = {
        "pages": pages,
        "research_professors": professors,
        "research_directions": directions,
        "research_professor_directions": professor_directions,
        "research_groups": groups,
        "research_group_professors": group_professors,
        "research_meeting_schedules": meetings,
        "research_activities": activities,
        "research_projects": projects,
        "research_project_professors": project_professors,
        "research_recruitments": recruitments,
        "research_team_posts": team_posts,
        "research_team_post_roles": team_post_roles,
        "research_professor_document_bindings": bindings,
        "research_knowledge_refs": knowledge_refs,
        "research_managed_sections": managed_sections,
        "research_competition_catalog": catalog,
        "research_catalog_import_state": catalog_state,
    }
    source_space_ids = sorted({str(record["space_id"]) for record in tables["pages"]})
    # Deployment identities belong to the target environment. Keep them out of
    # the committed logical snapshot and substitute them only during apply.
    for table, records in tables.items():
        for record in records:
            if table == "pages":
                record["space_id"] = "__TARGET_SPACE__"
                record["editor_id"] = "__SYNC_ACTOR__"
                record["view_count"] = 0
                record["latest_rev_no"] = 0
            if table == "research_professors" and "user_id" in record:
                record["user_id"] = None
            for actor_column in ("created_by", "updated_by"):
                if actor_column in record:
                    record[actor_column] = "__SYNC_ACTOR__"
    return {
        "schemaVersion": SNAPSHOT_VERSION,
        "sourceSystem": "c16-local-visible-snapshot",
        "sourceSpaceIds": source_space_ids,
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "tables": tables,
        "expectedCounts": {table: len(records) for table, records in tables.items()},
        "excluded": [
            "users and research permission memberships",
            "inactive/cancelled/source-pending records",
            "domain events, sync logs, import history and audit logs",
            "secrets, local database files and unrelated uploads",
        ],
    }


def fingerprint(payload: dict[str, Any]) -> str:
    body = json.dumps(
        {
            "tables": payload["tables"],
            "assets": payload.get("assets", []),
            "sourceSpaceIds": payload.get("sourceSpaceIds", []),
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(body).hexdigest()


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def referenced_assets(payload: dict[str, Any]) -> set[str]:
    names: set[str] = set()
    for records in payload["tables"].values():
        for row in records:
            for value in row.values():
                if isinstance(value, str):
                    names.update(UPLOAD_PATTERN.findall(value))
    return names


def export_snapshot(source_db: Path, output: Path, source_upload: Path | None, asset_output: Path | None) -> None:
    connection = connect(source_db, readonly=True)
    try:
        payload = selected_snapshot(connection)
    finally:
        connection.close()
    asset_names = sorted(referenced_assets(payload))
    assets: list[dict[str, Any]] = []
    if asset_names and (source_upload is None or asset_output is None):
        raise RuntimeError("snapshot contains upload references; --source-upload and --asset-output are required")
    for name in asset_names:
        source = source_upload / name  # type: ignore[operator]
        if not source.is_file():
            raise RuntimeError(f"referenced upload asset is missing: {source}")
        target = asset_output / name  # type: ignore[operator]
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        assets.append({"name": name, "bytes": source.stat().st_size, "sha256": file_sha256(source)})
    payload["assets"] = assets
    payload["sha256"] = fingerprint(payload)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"output": str(output.resolve()), "sha256": payload["sha256"], "expectedCounts": payload["expectedCounts"], "assets": len(assets)}, ensure_ascii=False, indent=2))


def load_snapshot(path: Path) -> dict[str, Any]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    if payload.get("schemaVersion") != SNAPSHOT_VERSION or not isinstance(payload.get("tables"), dict):
        raise RuntimeError("unsupported or malformed research-space snapshot")
    if payload.get("sha256") != fingerprint(payload):
        raise RuntimeError("snapshot checksum mismatch")
    return payload


def table_exists(connection: sqlite3.Connection, table: str) -> bool:
    return connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None


def existing_logical_id(connection: sqlite3.Connection, table: str, row: dict[str, Any]) -> str | int | None:
    if table == "research_knowledge_refs":
        found = connection.execute("SELECT id FROM research_knowledge_refs WHERE ref_type=? AND ref_key=?", (row["ref_type"], row["ref_key"])).fetchone()
        return found[0] if found else None
    if table == "research_competition_catalog":
        found = connection.execute(
            "SELECT id FROM research_competition_catalog WHERE category=? AND group_key=? AND award_order=?",
            (row["category"], row["group_key"], row["award_order"]),
        ).fetchone()
        return found[0] if found else None
    if table in ROOT_TABLES and row.get("external_key"):
        found = connection.execute(
            f"SELECT id FROM {table} WHERE source_system=? AND external_key=?",
            (row.get("source_system"), row.get("external_key")),
        ).fetchone()
        return found[0] if found else None
    return None


def build_id_maps(connection: sqlite3.Connection, tables: dict[str, list[dict[str, Any]]]) -> dict[str, dict[Any, Any]]:
    maps: dict[str, dict[Any, Any]] = {table: {} for table in TABLE_ORDER}
    for table in ROOT_TABLES + ("research_competition_catalog",):
        for row in tables.get(table, []):
            old = row["id"]
            logical = existing_logical_id(connection, table, row)
            maps[table][old] = logical if logical is not None else old
    for row in tables.get("research_knowledge_refs", []):
        old = row["id"]
        logical = existing_logical_id(connection, "research_knowledge_refs", row)
        maps["research_knowledge_refs"][old] = logical if logical is not None else old

    page_map = maps["pages"]
    for row in tables.get("pages", []):
        page_map[row["id"]] = row["id"]
    for binding in tables.get("research_professor_document_bindings", []):
        professor_id = maps["research_professors"].get(binding["professor_id"], binding["professor_id"])
        found = connection.execute("SELECT document_id FROM research_professor_document_bindings WHERE professor_id=?", (professor_id,)).fetchone()
        if found:
            page_map[binding["document_id"]] = found[0]
    for ref in tables.get("research_knowledge_refs", []):
        logical_id = maps["research_knowledge_refs"].get(ref["id"], ref["id"])
        found = connection.execute("SELECT target_document_id FROM research_knowledge_refs WHERE id=?", (logical_id,)).fetchone()
        if found and found[0] and ref.get("target_document_id"):
            page_map[ref["target_document_id"]] = found[0]
    for table in ("research_activities", "research_projects"):
        for row in tables.get(table, []):
            logical_id = maps[table].get(row["id"], row["id"])
            found = connection.execute(f"SELECT page_id FROM {table} WHERE id=?", (logical_id,)).fetchone()
            if found and found[0] and row.get("page_id"):
                page_map[row["page_id"]] = found[0]
    return maps


def transformed_row(table: str, source: dict[str, Any], maps: dict[str, dict[Any, Any]], space_id: str, actor_id: str, source_space_ids: list[str]) -> dict[str, Any]:
    row = dict(source)
    for key, value in row.items():
        if isinstance(value, str):
            rewritten = UPLOAD_PATTERN.sub(lambda match: f"/api/uploads/files/{match.group(1)}", value)
            for source_space_id in source_space_ids:
                rewritten = rewritten.replace(f"/space/{source_space_id}/", f"/space/{space_id}/")
            row[key] = rewritten
    if "id" in row and table in maps:
        row["id"] = maps[table].get(row["id"], row["id"])
    for column, target_table in ID_COLUMNS.get(table, {}).items():
        if row.get(column) is not None:
            row[column] = maps[target_table].get(row[column], row[column])
    if table == "pages":
        row["space_id"] = space_id
        row["editor_id"] = actor_id
        row["parent_id"] = None
        row["deleted_at"] = None
        row["deletion_batch_id"] = None
        row["view_count"] = 0
        # Revision history is operational data and is intentionally not copied.
        # Starting at zero lets the normal editor create a valid rev-1 baseline
        # from the imported canonical page content on the first edit.
        row["latest_rev_no"] = 0
    if table == "research_professors" and row.get("user_id"):
        row["user_id"] = None
    if table == "research_team_posts":
        row["created_by"] = actor_id
        row["updated_by"] = actor_id
    else:
        for column in ("created_by", "updated_by"):
            if column in row:
                row[column] = actor_id
    return row


def upsert(connection: sqlite3.Connection, table: str, row: dict[str, Any]) -> str:
    columns = [str(item[1]) for item in connection.execute(f"PRAGMA table_info({table})")]
    row = {key: value for key, value in row.items() if key in columns}
    keys = PRIMARY_KEYS[table]
    where = " AND ".join(f"{key}=?" for key in keys)
    before = connection.execute(f"SELECT * FROM {table} WHERE {where}", tuple(row[key] for key in keys)).fetchone()
    if before is not None and all(before[key] == value for key, value in row.items()):
        return "unchanged"
    column_names = list(row)
    updates = [column for column in column_names if column not in keys]
    conflict = ",".join(keys)
    update_sql = ",".join(f"{column}=excluded.{column}" for column in updates)
    connection.execute(
        f"INSERT INTO {table} ({','.join(column_names)}) VALUES ({','.join('?' for _ in column_names)}) "
        f"ON CONFLICT({conflict}) DO UPDATE SET {update_sql}",
        tuple(row[column] for column in column_names),
    )
    return "update" if before is not None else "create"


def sync_assets(payload: dict[str, Any], asset_dir: Path | None, upload_dir: Path | None, dry_run: bool) -> dict[str, int]:
    summary = {"create": 0, "update": 0, "unchanged": 0}
    assets = payload.get("assets", [])
    if assets and (asset_dir is None or upload_dir is None):
        raise RuntimeError("snapshot contains upload assets; --asset-dir and --upload-dir are required")
    for asset in assets:
        source = asset_dir / asset["name"]  # type: ignore[operator]
        target = upload_dir / asset["name"]  # type: ignore[operator]
        if not source.is_file() or file_sha256(source) != asset["sha256"]:
            raise RuntimeError(f"asset missing or checksum mismatch: {source}")
        if target.is_file() and file_sha256(target) == asset["sha256"]:
            summary["unchanged"] += 1
            continue
        state = "update" if target.exists() else "create"
        summary[state] += 1
        if not dry_run:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
    return summary


def apply_snapshot(db_path: Path, snapshot_path: Path, space_id: str, actor_id: str, dry_run: bool, asset_dir: Path | None, upload_dir: Path | None) -> dict[str, Any]:
    payload = load_snapshot(snapshot_path)
    asset_summary = sync_assets(payload, asset_dir, upload_dir, dry_run=True)
    connection = connect(db_path)
    try:
        for table in TABLE_ORDER:
            if not table_exists(connection, table):
                raise RuntimeError(f"schema is missing table {table}; initialize the release schema before importing")
        if not connection.execute("SELECT 1 FROM spaces WHERE id=?", (space_id,)).fetchone():
            raise RuntimeError(f"RESEARCH_PROFESSOR_SPACE_ID does not exist in target database: {space_id}")
        if not connection.execute("SELECT 1 FROM users WHERE id=?", (actor_id,)).fetchone():
            raise RuntimeError(f"RESEARCH_SYNC_ACTOR_USER_ID does not exist in target database: {actor_id}")
        tables = payload["tables"]
        maps = build_id_maps(connection, tables)
        summary = {"create": 0, "update": 0, "unchanged": 0}
        connection.execute("BEGIN IMMEDIATE")
        for table in TABLE_ORDER:
            for source in tables.get(table, []):
                result = upsert(
                    connection,
                    table,
                    transformed_row(table, source, maps, space_id, actor_id, payload.get("sourceSpaceIds", [])),
                )
                summary[result] += 1
        if dry_run:
            connection.rollback()
        else:
            connection.commit()
            asset_summary = sync_assets(payload, asset_dir, upload_dir, dry_run=False)
        return {
            "mode": "dry-run" if dry_run else "apply",
            "database": str(db_path.resolve()),
            "snapshotSha256": payload["sha256"],
            "summary": summary,
            "assetSummary": asset_summary,
            "expectedCounts": payload["expectedCounts"],
        }
    except Exception:
        if connection.in_transaction:
            connection.rollback()
        raise
    finally:
        connection.close()


def verify_snapshot(db_path: Path, snapshot_path: Path, space_id: str, actor_id: str, asset_dir: Path | None, upload_dir: Path | None) -> dict[str, Any]:
    result = apply_snapshot(db_path, snapshot_path, space_id, actor_id, dry_run=True, asset_dir=asset_dir, upload_dir=upload_dir)
    result["verified"] = result["summary"]["create"] == 0 and result["summary"]["update"] == 0 and result["assetSummary"]["create"] == 0 and result["assetSummary"]["update"] == 0
    if not result["verified"]:
        raise RuntimeError(f"target differs from snapshot: {result['summary']}")
    return result


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser(description="Export and transactionally apply the visible C16 research-space business snapshot.")
    sub = result.add_subparsers(dest="command", required=True)
    export = sub.add_parser("export")
    export.add_argument("--source-db", type=Path, required=True)
    export.add_argument("--output", type=Path, required=True)
    export.add_argument("--source-upload", type=Path)
    export.add_argument("--asset-output", type=Path)
    for name in ("dry-run", "apply", "verify"):
        command = sub.add_parser(name)
        command.add_argument("--db", type=Path, required=True)
        command.add_argument("--snapshot", type=Path, required=True)
        command.add_argument("--space-id", required=True)
        command.add_argument("--actor-user-id", required=True)
        command.add_argument("--asset-dir", type=Path)
        command.add_argument("--upload-dir", type=Path)
    return result


def main() -> None:
    args = parser().parse_args()
    try:
        if args.command == "export":
            export_snapshot(args.source_db, args.output, args.source_upload, args.asset_output)
            return
        if args.command == "verify":
            output = verify_snapshot(args.db, args.snapshot, args.space_id, args.actor_user_id, args.asset_dir, args.upload_dir)
        else:
            output = apply_snapshot(args.db, args.snapshot, args.space_id, args.actor_user_id, args.command == "dry-run", args.asset_dir, args.upload_dir)
        print(json.dumps(output, ensure_ascii=False, indent=2))
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
