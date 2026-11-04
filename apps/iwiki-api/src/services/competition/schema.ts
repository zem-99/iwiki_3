import type Database from "better-sqlite3";

/**
 * 竞赛组队板块表结构：组队帖 / 入队申请（问卷提交后落库）/ 板块内消息。
 * 命名沿用 party 的 camelCase 列风格；路由工厂启动时幂等初始化。
 */
export function initCompetitionSchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS competition_posts(
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      grade TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      rolesNeeded TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      signupMode TEXT NOT NULL DEFAULT 'contact' CHECK(signupMode IN ('contact','form')),
      formId TEXT REFERENCES form_forms(id),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('draft','open','completed')),
      version INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS competition_posts_user ON competition_posts(userId,createdAt);
    CREATE INDEX IF NOT EXISTS competition_posts_status ON competition_posts(status,createdAt);
    CREATE TABLE IF NOT EXISTS competition_applications(
      id TEXT PRIMARY KEY,
      postId TEXT NOT NULL REFERENCES competition_posts(id),
      formId TEXT NOT NULL REFERENCES form_forms(id),
      responseId TEXT NOT NULL UNIQUE REFERENCES form_responses(id),
      userId TEXT REFERENCES users(id),
      applicantName TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS competition_applications_post ON competition_applications(postId,createdAt);
    CREATE INDEX IF NOT EXISTS competition_applications_user ON competition_applications(userId,createdAt);
    CREATE TABLE IF NOT EXISTS competition_messages(
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id),
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      linkType TEXT,
      linkId TEXT,
      readAt TEXT,
      createdAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS competition_messages_user ON competition_messages(userId,createdAt);
  `);
}
