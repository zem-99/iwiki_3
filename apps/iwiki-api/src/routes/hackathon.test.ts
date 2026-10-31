import assert from "node:assert/strict";
import { test, after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import Database from "better-sqlite3";
const dir = mkdtempSync(join(tmpdir(), "hackathon-"));
process.env.IWIKI_DATA_DIR = dir;
const { db, initSchema } = await import("../db/init.js");
initSchema();
const { createOrganization, addOrganizationMember } =
  await import("../services/organization.js");
const { createSession } = await import("../services/session.js");
const { createApiToken } = await import("../services/api-token.js");
const { createHackathonRouter } = await import("./hackathon.js");
const { createHackathonService } = await import("../services/hackathon.js");
for (const id of ["admin", "member", "outsider", "platform"])
  db.prepare("INSERT INTO users (id,name) VALUES (?,?)").run(id, id);
const org = createOrganization({
  name: "Test",
  slug: "test",
  createdBy: "admin",
  createRootSpace: false,
}).organization;
const other = createOrganization({
  name: "Other",
  slug: "other",
  createdBy: "admin",
  createRootSpace: false,
}).organization;
addOrganizationMember(org.id, "member", "member");
addOrganizationMember(org.id, "platform", "member");
db.prepare("UPDATE users SET oauth_id=? WHERE id=?").run(
  "platform-test",
  "platform",
);
db.prepare("INSERT INTO platform_admins (oauth_id,added_at) VALUES (?,?)").run(
  "platform-test",
  new Date().toISOString(),
);
const platform = createSession("platform", { orgId: org.id });
const admin = createSession("admin", { orgId: org.id });
const member = createSession("member", { orgId: org.id });
const otherAdmin = createSession("admin", { orgId: other.id });
const outsider = createSession("outsider");
const read = createApiToken("admin", "readonly", "read").token;
const app = express();
app.use("/api/hackathon", createHackathonRouter({ db }));
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/hackathon`;
async function request(
  path: string,
  token = admin,
  method = "GET",
  body?: unknown,
) {
  return fetch(base + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const project = {
  slug: "alpha",
  name: "作品",
  summary: "简介",
  team: "团队",
  edition: "2026",
  category: "工具",
  technologies: [],
  sections: [],
  status: "draft",
  sortOrder: 0,
};
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
test("real authentication, organization requirement and token scope", async () => {
  assert.equal((await request("/access", "bogus")).status, 401);
  assert.equal((await request("/access", outsider)).status, 403);
  assert.equal((await request("/projects", read, "POST", project)).status, 403);
  assert.deepEqual(await (await request("/access", member)).json(), {
    canManage: false,
  });
});
test("members cannot manage; drafts hidden; tenant scoped slug and ordering; optimistic update", async () => {
  assert.equal(
    (await request("/projects", member, "POST", project)).status,
    403,
  );
  assert.equal(
    (
      await request("/projects/alpha", member, "PUT", {
        ...project,
        expectedVersion: 1,
      })
    ).status,
    403,
  );
  assert.equal((await request("/projects?manage=1", member)).status, 403);
  assert.equal(
    (await request("/projects", admin, "POST", project)).status,
    201,
  );
  assert.equal((await request("/projects/alpha", member)).status, 404);
  assert.equal(
    (await request("/projects", admin, "POST", project)).status,
    409,
  );
  assert.equal(
    (
      await request("/projects", otherAdmin, "POST", {
        ...project,
        status: "published",
        name: "Other",
      })
    ).status,
    201,
  );
  assert.equal(
    ((await (await request("/projects/alpha", otherAdmin)).json()) as any).name,
    "Other",
  );
  assert.equal(
    (
      await request("/projects/alpha", admin, "PUT", {
        ...project,
        status: "published",
        expectedVersion: 1,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request("/projects/alpha", admin, "PUT", {
        ...project,
        expectedVersion: 1,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await request("/projects/alpha", admin, "PUT", {
        ...project,
        slug: "changed",
        expectedVersion: 2,
      })
    ).status,
    400,
  );
  await request("/projects", admin, "POST", {
    ...project,
    slug: "beta",
    status: "published",
    sortOrder: -1,
  });
  const list = (await (await request("/projects", member)).json()) as any;
  assert.deepEqual(
    list.projects.map((p: any) => p.slug),
    ["beta", "alpha"],
  );
  assert.equal(
    ((await (await request("/projects?manage=1")).json()) as any).canManage,
    true,
  );
  assert.equal(
    (
      await request("/projects/alpha", admin, "PUT", {
        ...project,
        status: "archived",
        expectedVersion: 2,
      })
    ).status,
    200,
  );
  assert.equal((await request("/projects/alpha", member)).status, 404);
  assert.equal((await request("/projects/alpha", platform)).status, 200);
  assert.equal(
    (
      await request("/projects/alpha", platform, "PUT", {
        ...project,
        status: "published",
        expectedVersion: 3,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request("/projects/missing", admin, "PUT", {
        ...project,
        slug: "missing",
        expectedVersion: 1,
      })
    ).status,
    404,
  );
});
test("strict bounded fields and safe URLs", async () => {
  for (const patch of [
    { organizationId: other.id },
    { name: "" },
    { name: "x".repeat(201) },
    { technologies: Array(51).fill("x") },
    { cover: "javascript:alert(1)" },
    { cover: "//evil.com" },
    { cover: "/\\evil.com" },
    { cover: "https://user:pass@example.com" },
    { sections: [{ title: "a", paragraphs: [3] }] },
    { sortOrder: 1.5 },
    { featured: "yes" },
    { expectedVersion: 1 },
  ]) {
    assert.equal(
      (
        await request("/projects", admin, "POST", {
          ...project,
          slug: "invalid",
          ...patch,
        })
      ).status,
      400,
      JSON.stringify(patch),
    );
  }
  assert.equal(
    (
      await request("/projects", admin, "POST", {
        ...project,
        slug: "safe",
        cover: "/api/uploads/files/test.png",
        demoUrl: "https://example.com",
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await request("/projects", admin, "POST", {
        ...project,
        summary: "x".repeat(300000),
      })
    ).status,
    413,
  );
});
test("independent schema initializes idempotently and persists after reopening", () => {
  const file = join(dir, "persistence.db");
  let local = new Database(file);
  let service = createHackathonService(local);
  service.create("org", project);
  createHackathonService(local);
  local.close();
  local = new Database(file);
  service = createHackathonService(local);
  assert.equal(service.get("org", "alpha")?.name, "作品");
  assert.equal(service.get("other", "alpha"), undefined);
  local.close();
});

test("project videos persist through member reads and versioned edits with bounded safe fields", async () => {
  const videos = [
    { title: "功能演示", url: "/api/uploads/files/demo.mp4" },
    { title: "Skill 演示", url: "https://ssemarket.cn/video/8" },
  ];
  const input = { ...project, slug: "with-videos", status: "published", videos };
  assert.equal((await request("/projects", member, "POST", input)).status, 403);
  assert.equal((await request("/projects", admin, "POST", input)).status, 201);
  assert.deepEqual((await (await request("/projects/with-videos", member)).json() as any).videos, videos);
  assert.equal((await request("/projects/with-videos", otherAdmin)).status, 404);
  assert.equal((await request("/projects/with-videos", admin, "PUT", {
    ...input, videos: [videos[1]], expectedVersion: 1,
  })).status, 200);
  assert.deepEqual((await (await request("/projects/with-videos", member)).json() as any).videos, [videos[1]]);
  for (const invalid of [
    [{ title: "", url: videos[0].url }],
    [{ title: "演示", url: "javascript:alert(1)" }],
    [{ title: "演示", url: "https://user:pass@example.com/a.mp4" }],
    [{ title: "演示", url: "//evil.example/a.mp4" }],
    [{ title: "演示", url: "/%2fevil.example/a.mp4" }],
    [{ ...videos[0], html: "<iframe>" }],
    Array(11).fill(videos[0]),
  ]) assert.equal((await request("/projects", admin, "POST", {
    ...input, slug: "invalid-video", videos: invalid,
  })).status, 400);
});
