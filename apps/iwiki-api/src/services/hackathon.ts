import type Database from "better-sqlite3";

export interface HackathonProject {
  slug: string;
  name: string;
  summary: string;
  team: string;
  edition: string;
  category: string;
  technologies: string[];
  award?: string;
  cover?: string;
  screenshots?: { src: string; caption: string }[];
  videos?: { title: string; url: string }[];
  demoUrl?: string;
  sourceUrl?: string;
  documentUrl?: string;
  featured?: boolean;
  sections: { title: string; paragraphs: string[] }[];
}
export type HackathonInput = HackathonProject & {
  status: "draft" | "published" | "archived";
  sortOrder: number;
};
export type HackathonRecord = HackathonInput & {
  version: number;
  createdAt: string;
  updatedAt: string;
};
export class HackathonError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const invalid = (): never => {
  throw new HackathonError(400, "作品字段无效或超出限制");
};
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalid();
  if (Object.keys(value).some((key) => !keys.includes(key))) return invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, required = true): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    /[\u0000]/u.test(value) ||
    (required && !value.trim())
  )
    return invalid();
  return value.trim();
}
function array<T>(
  value: unknown,
  max: number,
  parse: (item: unknown) => T,
): T[] {
  if (!Array.isArray(value) || value.length > max) return invalid();
  return value.map(parse);
}
function url(value: unknown): string {
  const result = text(value, 2048);
  if (
    /[\s\\\u0000-\u001f\u007f]/u.test(result) ||
    /%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/iu.test(result)
  )
    return invalid();
  if (
    result.startsWith("/") &&
    !result.startsWith("//") &&
    !/^\/%2f/iu.test(result)
  )
    return result;
  try {
    const parsed = new URL(result);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password)
      return result;
  } catch {
    /* reject */
  }
  return invalid();
}
const keys = [
  "slug",
  "name",
  "summary",
  "team",
  "edition",
  "category",
  "technologies",
  "award",
  "cover",
  "screenshots",
  "videos",
  "demoUrl",
  "sourceUrl",
  "documentUrl",
  "featured",
  "sections",
  "status",
  "sortOrder",
];
export function parseHackathonInput(
  value: unknown,
  update = false,
): { project: HackathonInput; expectedVersion?: number } {
  const body = object(value, update ? [...keys, "expectedVersion"] : keys);
  const slug = text(body.slug, 100);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return invalid();
  if (
    !["draft", "published", "archived"].includes(body.status as string) ||
    !Number.isSafeInteger(body.sortOrder) ||
    Math.abs(body.sortOrder as number) > 1000000
  )
    return invalid();
  const project: HackathonInput = {
    slug,
    name: text(body.name, 200),
    summary: text(body.summary, 4000),
    team: text(body.team, 200),
    edition: text(body.edition, 100),
    category: text(body.category, 100),
    technologies: array(body.technologies, 50, (item) => text(item, 100)),
    sections: array(body.sections, 30, (item) => {
      const section = object(item, ["title", "paragraphs"]);
      return {
        title: text(section.title, 200),
        paragraphs: array(section.paragraphs, 50, (p) => text(p, 10000)),
      };
    }),
    status: body.status as HackathonInput["status"],
    sortOrder: body.sortOrder as number,
  };
  if (body.award !== undefined) project.award = text(body.award, 500, false);
  for (const key of ["cover", "demoUrl", "sourceUrl", "documentUrl"] as const)
    if (body[key] !== undefined) project[key] = url(body[key]);
  if (body.featured !== undefined) {
    if (typeof body.featured !== "boolean") return invalid();
    project.featured = body.featured;
  }
  if (body.screenshots !== undefined)
    project.screenshots = array(body.screenshots, 30, (item) => {
      const shot = object(item, ["src", "caption"]);
      return { src: url(shot.src), caption: text(shot.caption, 500) };
    });
  if (body.videos !== undefined)
    project.videos = array(body.videos, 10, (item) => {
      const video = object(item, ["title", "url"]);
      return { title: text(video.title, 200), url: url(video.url) };
    });
  if (Buffer.byteLength(JSON.stringify(project), "utf8") > 256 * 1024)
    return invalid();
  if (
    update &&
    (!Number.isSafeInteger(body.expectedVersion) ||
      (body.expectedVersion as number) < 1)
  )
    return invalid();
  return {
    project,
    ...(update ? { expectedVersion: body.expectedVersion as number } : {}),
  };
}
interface Row {
  project_json: string;
  status: HackathonInput["status"];
  sort_order: number;
  version: number;
  created_at: string;
  updated_at: string;
}
function record(row: Row): HackathonRecord {
  return {
    ...JSON.parse(row.project_json),
    status: row.status,
    sortOrder: row.sort_order,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
export function createHackathonService(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS hackathon_projects (
    organization_id TEXT NOT NULL, slug TEXT NOT NULL, project_json TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('draft','published','archived')), sort_order INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(organization_id,slug)
  ); CREATE INDEX IF NOT EXISTS hackathon_projects_listing ON hackathon_projects(organization_id,status,sort_order,slug);`);
  const get = (org: string, slug: string): HackathonRecord | undefined => {
    const row = db
      .prepare(
        "SELECT * FROM hackathon_projects WHERE organization_id=? AND slug=?",
      )
      .get(org, slug) as Row | undefined;
    return row ? record(row) : undefined;
  };
  return {
    get,
    list(org: string, manage = false): HackathonRecord[] {
      return (
        db
          .prepare(
            `SELECT * FROM hackathon_projects WHERE organization_id=? ${manage ? "" : "AND status='published'"} ORDER BY sort_order ASC,slug ASC`,
          )
          .all(org) as Row[]
      ).map(record);
    },
    create(org: string, input: unknown): HackathonRecord {
      const { project } = parseHackathonInput(input);
      const now = new Date().toISOString();
      try {
        db.prepare(
          "INSERT INTO hackathon_projects (organization_id,slug,project_json,status,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
        ).run(
          org,
          project.slug,
          JSON.stringify(project),
          project.status,
          project.sortOrder,
          now,
          now,
        );
      } catch (error) {
        if (
          (error as { code?: string }).code === "SQLITE_CONSTRAINT_PRIMARYKEY"
        )
          throw new HackathonError(409, "作品标识已存在");
        throw error;
      }
      return get(org, project.slug)!;
    },
    update(org: string, slug: string, input: unknown): HackathonRecord {
      const { project, expectedVersion } = parseHackathonInput(input, true);
      if (project.slug !== slug)
        throw new HackathonError(400, "作品标识不可修改");
      return db.transaction(() => {
        const result = db
          .prepare(
            "UPDATE hackathon_projects SET project_json=?,status=?,sort_order=?,version=version+1,updated_at=? WHERE organization_id=? AND slug=? AND version=?",
          )
          .run(
            JSON.stringify(project),
            project.status,
            project.sortOrder,
            new Date().toISOString(),
            org,
            slug,
            expectedVersion,
          );
        if (!result.changes)
          throw new HackathonError(
            get(org, slug) ? 409 : 404,
            get(org, slug) ? "作品已被修改，请重新读取" : "作品不存在",
          );
        return get(org, slug)!;
      })();
    },
  };
}
