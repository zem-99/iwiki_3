import type Database from 'better-sqlite3';

export function initFormSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS form_forms (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      organization_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','collecting','paused','ended')),
      mode TEXT NOT NULL DEFAULT 'collect' CHECK(mode IN ('collect','manage','approval')),
      draft_schema TEXT NOT NULL DEFAULT '[]',
      settings TEXT NOT NULL DEFAULT '{}',
      share_token TEXT NOT NULL UNIQUE,
      published_version INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
      business_type TEXT NOT NULL DEFAULT '',
      business_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_form_forms_owner ON form_forms(owner_id, archived, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_form_forms_business ON form_forms(business_type, business_id);

    CREATE TABLE IF NOT EXISTS form_versions (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL REFERENCES form_forms(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      schema_json TEXT NOT NULL,
      settings_json TEXT NOT NULL,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      UNIQUE(form_id, version)
    );

    CREATE TABLE IF NOT EXISTS form_question_library (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      source_form_id TEXT REFERENCES form_forms(id) ON DELETE SET NULL,
      question_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_form_question_library_owner ON form_question_library(owner_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS form_collaborators (
      form_id TEXT NOT NULL REFERENCES form_forms(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      permissions_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      PRIMARY KEY(form_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS form_responses (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL REFERENCES form_forms(id) ON DELETE CASCADE,
      version_id TEXT NOT NULL REFERENCES form_versions(id),
      answers_json TEXT NOT NULL,
      submitter_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      receipt_hash TEXT NOT NULL UNIQUE,
      query_code_hash TEXT NOT NULL,
      idempotency_key TEXT,
      target_id TEXT,
      match_status TEXT NOT NULL DEFAULT 'none' CHECK(match_status IN ('none','matched','unmatched','duplicate')),
      approval_status TEXT NOT NULL DEFAULT 'none' CHECK(approval_status IN ('none','pending','approved','rejected','returned')),
      current_node INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(form_id, idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS idx_form_responses_form ON form_responses(form_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_form_responses_submitter ON form_responses(submitter_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_form_responses_approval ON form_responses(approval_status, current_node);

    CREATE TABLE IF NOT EXISTS form_response_revisions (
      id TEXT PRIMARY KEY,
      response_id TEXT NOT NULL REFERENCES form_responses(id) ON DELETE CASCADE,
      answers_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS form_management_fields (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL REFERENCES form_forms(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('text','number','single','date')),
      options_json TEXT NOT NULL DEFAULT '[]',
      default_value TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_form_management_fields_form ON form_management_fields(form_id, position);

    CREATE TABLE IF NOT EXISTS form_management_values (
      response_id TEXT NOT NULL REFERENCES form_responses(id) ON DELETE CASCADE,
      field_id TEXT NOT NULL REFERENCES form_management_fields(id) ON DELETE CASCADE,
      value TEXT NOT NULL DEFAULT '',
      updated_by TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL,
      PRIMARY KEY(response_id, field_id)
    );

    CREATE TABLE IF NOT EXISTS form_management_audit (
      id TEXT PRIMARY KEY,
      response_id TEXT NOT NULL REFERENCES form_responses(id) ON DELETE CASCADE,
      field_id TEXT NOT NULL REFERENCES form_management_fields(id) ON DELETE CASCADE,
      actor_id TEXT REFERENCES users(id),
      old_value TEXT NOT NULL DEFAULT '',
      new_value TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_form_management_audit_response ON form_management_audit(response_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS form_targets (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL REFERENCES form_forms(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      student_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(form_id, student_id)
    );
    CREATE INDEX IF NOT EXISTS idx_form_targets_form ON form_targets(form_id, student_id);

    CREATE TABLE IF NOT EXISTS form_approval_nodes (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL REFERENCES form_forms(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      approver_id TEXT NOT NULL REFERENCES users(id),
      position INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_form_approval_nodes_form ON form_approval_nodes(form_id, position);

    CREATE TABLE IF NOT EXISTS form_approval_logs (
      id TEXT PRIMARY KEY,
      response_id TEXT NOT NULL REFERENCES form_responses(id) ON DELETE CASCADE,
      node_id TEXT REFERENCES form_approval_nodes(id) ON DELETE SET NULL,
      node_name TEXT NOT NULL,
      actor_id TEXT REFERENCES users(id),
      action TEXT NOT NULL CHECK(action IN ('submit','approve','reject','return','resubmit')),
      comment TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_form_approval_logs_response ON form_approval_logs(response_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_form_approval_logs_actor ON form_approval_logs(actor_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS form_attachments (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL REFERENCES form_forms(id) ON DELETE CASCADE,
      response_id TEXT REFERENCES form_responses(id) ON DELETE SET NULL,
      question_id TEXT NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      upload_token_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_form_attachments_response ON form_attachments(response_id);
  `);
  const collaboratorColumns = new Set((db.prepare('PRAGMA table_info(form_collaborators)').all() as { name: string }[]).map((column) => column.name));
  if (!collaboratorColumns.has('permissions_json')) db.exec("ALTER TABLE form_collaborators ADD COLUMN permissions_json TEXT NOT NULL DEFAULT '{}'");
}
