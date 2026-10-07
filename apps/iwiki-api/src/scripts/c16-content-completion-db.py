from __future__ import annotations

import argparse
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[4]
CONTENT_FILE = REPO_ROOT / "docs" / "research-space" / "data" / "c16-content-completion-2026-10-06" / "content.json"
DEFAULT_SPACE_ID = "space-CqdJzB6r"
DEFAULT_EDITOR_ID = "user-oauth-826"


def main() -> None:
    parser = argparse.ArgumentParser(description="Apply the C16 visible content completion data to an iWiki database.")
    parser.add_argument("--db", required=True, help="Path to the running iWiki SQLite database")
    args = parser.parse_args()

    payload = json.loads(CONTENT_FILE.read_text(encoding="utf-8"))
    now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    today = now[:10]
    connection = sqlite3.connect(Path(args.db).resolve())
    connection.execute("PRAGMA foreign_keys=ON")

    project = payload["smartBed"]
    connection.execute(
        """UPDATE research_projects
           SET title=?, summary=?, details=?, status='active', starts_on='2026-06-01', ends_on='2026-09-30',
               version=version+1, updated_at=?, updated_by=?
           WHERE id=?""",
        (project["title"], project["summary"], project["details"], now, DEFAULT_EDITOR_ID, project["projectId"]),
    )
    connection.execute(
        """UPDATE pages
           SET title=?, content=?, editor_mode='markdown', page_config='{}', published=1,
               visibility='public', page_type='universal', deleted_at=NULL, updated_at=?, editor_id=?
           WHERE id=?""",
        (project["title"], project["pageMarkdown"], today, DEFAULT_EDITOR_ID, project["pageId"]),
    )
    project_version = connection.execute(
        "SELECT version FROM research_projects WHERE id=?", (project["projectId"],)
    ).fetchone()[0]
    professor_ids = connection.execute(
        "SELECT professor_id FROM research_project_professors WHERE project_id=? ORDER BY professor_id",
        (project["projectId"],),
    ).fetchall()
    for (professor_id,) in professor_ids:
        event_id = f"research-event-c16-smart-bed-v{project_version}-{professor_id}"
        event_payload = {
            "id": event_id,
            "type": "project.updated",
            "aggregateType": "project",
            "aggregateId": project["projectId"],
            "aggregateVersion": project_version,
            "professorId": professor_id,
            "operation": "content-completion",
            "occurredAt": now,
        }
        connection.execute(
            """INSERT OR IGNORE INTO research_domain_events
               (id,event_type,aggregate_type,aggregate_id,aggregate_version,professor_id,
                operation,payload_json,status,attempt_count,available_at,created_at)
               VALUES (?,?,?,?,?,?,?,?,'pending',0,?,?)""",
            (
                event_id, "project.updated", "project", project["projectId"], project_version,
                professor_id, "content-completion", json.dumps(event_payload, ensure_ascii=False), now, now,
            ),
        )

    for activity in payload["activities"]:
        page_id = activity["pageId"]
        connection.execute(
            """INSERT INTO pages
               (id,space_id,parent_id,title,content,visibility,editor_id,view_count,updated_at,allow_all_edit,
                published,editor_mode,permission_mode,deleted_at,deletion_batch_id,page_type,page_config,latest_rev_no,collab_mode)
               VALUES (?,?,NULL,?,?, 'public',?,0,?,0,1,'markdown','custom',NULL,NULL,'universal','{}',0,'collab')
               ON CONFLICT(id) DO UPDATE SET
                 title=excluded.title, content=excluded.content, visibility='public', editor_id=excluded.editor_id,
                 updated_at=excluded.updated_at, published=1, editor_mode='markdown', page_type='universal',
                 page_config='{}', deleted_at=NULL""",
            (page_id, DEFAULT_SPACE_ID, activity["title"], activity["pageMarkdown"], DEFAULT_EDITOR_ID, today),
        )
        values = (
            activity["activityId"], activity["title"], activity["activityType"], activity["sourceName"],
            activity["summary"], activity["pageMarkdown"], activity["detailUrl"], page_id,
            activity.get("startsAt"), activity.get("endsAt"), "published", now, 0,
            "c16-content-completion", activity["externalKey"], 1, now, now, DEFAULT_EDITOR_ID, DEFAULT_EDITOR_ID,
        )
        connection.execute(
            """INSERT INTO research_activities
               (id,title,activity_type,source_name,summary,details,detail_url,page_id,starts_at,ends_at,status,
                published_at,sort_order,source_system,external_key,version,created_at,updated_at,created_by,updated_by)
               VALUES (?,?,?,?,?,?,?,?,?,?,?, ?,?,?,?,?,?,?,?,?)
               ON CONFLICT(id) DO UPDATE SET
                 title=excluded.title, activity_type=excluded.activity_type, source_name=excluded.source_name,
                 summary=excluded.summary, details=excluded.details, detail_url=excluded.detail_url,
                 page_id=excluded.page_id, starts_at=excluded.starts_at, ends_at=excluded.ends_at,
                 status='published', published_at=COALESCE(research_activities.published_at,excluded.published_at),
                 source_system=excluded.source_system, external_key=excluded.external_key,
                 version=research_activities.version+1, updated_at=excluded.updated_at, updated_by=excluded.updated_by""",
            values,
        )

    connection.commit()
    counts = {
        "project": connection.execute("SELECT COUNT(*) FROM research_projects WHERE id=?", (project["projectId"],)).fetchone()[0],
        "projectSyncEvents": connection.execute(
            "SELECT COUNT(*) FROM research_domain_events WHERE id LIKE 'research-event-c16-smart-bed-v%'"
        ).fetchone()[0],
        "activities": connection.execute(
            "SELECT COUNT(*) FROM research_activities WHERE source_system='c16-content-completion'"
        ).fetchone()[0],
        "pages": connection.execute(
            "SELECT COUNT(*) FROM pages WHERE id IN ({})".format(",".join("?" for _ in payload["activities"])),
            tuple(item["pageId"] for item in payload["activities"]),
        ).fetchone()[0],
    }
    connection.close()
    print(json.dumps(counts, ensure_ascii=True))


if __name__ == "__main__":
    main()
