import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  linkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import { HeritageAccess } from "./access.js";
const directory = realpathSync(mkdtempSync(join(tmpdir(), "heritage-http-")));
process.env.IWIKI_DATA_DIR = directory;
const { db, initSchema } = await import("../../db/init.js");
initSchema();
const { authMiddleware } = await import("../../middleware/auth.js");
const { createSession } = await import("../session.js");
const { ensureUserInOrganization } = await import("../organization.js");
const { DEFAULT_ORG_ID } = await import("../../constants/organization.js");
const { isPlatformAdmin } = await import("../platform-admin.js");
const routes = await import("../../routes/heritage.js").catch(() => null);
const tokens: Record<string, string> = {};
const personRef=(id:string)=>new HeritageAccess(db).personRef(id);
for (const id of [
  "admin",
  "leader",
  "dept",
  "member",
  "peer",
  "outsider",
  "teacher",
]) {
  db.prepare("INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)").run(
    id,
    id,
    id === "admin" ? "admin-oauth" : id,
  );
  ensureUserInOrganization(id, DEFAULT_ORG_ID);
  tokens[id] = createSession(id);
}
db.prepare(
  "INSERT INTO platform_admins(oauth_id,added_at) VALUES ('admin-oauth',datetime('now'))",
).run();
test("real sessions, scoped approvals, document privacy and durable organization workflow", async (t) => {
  assert.ok(routes, "Heritage router implementation is required");
  const app = express();
  app.use(
    "/api/heritage",
    routes.createHeritageRouter({
      db,
      privateRoot: join(directory, "private"),
      authMiddleware,
      isAdmin: isPlatformAdmin,
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/heritage`;
  const call = (
    path: string,
    actor = "member",
    method = "GET",
    body?: unknown,
  ) =>
    fetch(base + path, {
      method,
      headers: {
        Authorization: `Bearer ${tokens[actor] ?? actor}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const json = async (
    path: string,
    actor = "member",
    method = "GET",
    body?: unknown,
  ) => {
    const r = await call(path, actor, method, body);
    const b = await r.json();
    assert.ok(r.ok, `${method} ${path}: ${r.status} ${JSON.stringify(b)}`);
    return b;
  };
  try {
    await t.test("opaque sessions and server assigned roles", async () => {
      assert.equal((await fetch(base + "/bootstrap")).status, 401);
      assert.equal((await fetch(base + "/applications/pending-count")).status,401);
      assert.deepEqual(await json("/applications/pending-count"),{count:0});
      assert.equal((await call("/bootstrap", "member-id")).status, 401);
      const boot = await json("/bootstrap");
      assert.equal(boot.memberships.length, 0);
      assert.equal(boot.permissions.isTeacher, false);
      assert.ok(boot.organizations.some((o: any) => o.name === "Blue Hub"));
      assert.equal(
        (
          await call("/admin/grants", "member", "POST", {
            userId: "member",
            role: "teacher",
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await call("/applications", "member", "POST", {
            organizationId: "blue-hub",
            role: "teacher",
          })
        ).status,
        400,
      );
    });
    const boot = await json("/bootstrap");
    const org = boot.organizations.find((o: any) => o.name === "Blue Hub").id;
    const other = boot.organizations.find(
      (o: any) => o.name === "图灵科竞协会",
    ).id;
    const leaderApplication=await json("/applications", "leader", "POST", {
      role: "organization_leader",
      organizationId: org,
      departmentId:null,
      applicantName:'实名leader',
      admissionYear:2025,
    });
    await json(`/applications/${leaderApplication.id}/decision`,"admin","POST",{decision:'approved',expectedVersion:1});
    await json("/admin/grants", "admin", "POST", {
      userId: personRef("teacher"),
      role: "teacher",
    });
    const dep = await json("/departments", "leader", "POST", {
      organizationId: org,
      name: "策划部",
      parentId: null,
    });
    const sibling = await json("/departments", "leader", "POST", {
      organizationId: org,
      name: "技术部",
      parentId: null,
    });
    const apply = (
      user: string,
      departmentId: string | null,
      role = "member",
      organizationId = org,
    ) =>
      json("/applications", user, "POST", {
        organizationId,
        departmentId,
        role,
        applicantName:`实名${user}`,
        admissionYear:2025,
      });
    const approve = (id: string, user = "leader") =>
      json(`/applications/${id}/decision`, user, "POST", {
        decision: "approved",
        expectedVersion: 1,
      });
    const dl = await apply("dept", dep.id, "department_leader");
    await approve(dl.id,"admin");
    await t.test(
      "approval scope, self approval, duplicate and multi appointments",
      async () => {
        const a = await apply("member", dep.id);
        assert.deepEqual(await json('/applications/pending-count','leader'),{count:1});
        assert.deepEqual(await json('/applications/pending-count','dept'),{count:1});
        assert.deepEqual(await json('/applications/pending-count','member'),{count:0});
        assert.equal(
          (
            await call(`/applications/${a.id}/decision`, "member", "POST", {
              decision: "approved",
              expectedVersion: 1,
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await call("/applications", "member", "POST", {
              admissionYear:2025,
              organizationId: org,
              departmentId: dep.id,
              role: "member",
            })
          ).status,
          409,
        );
        await approve(a.id, "dept");
        assert.deepEqual(await json('/applications/pending-count','leader'),{count:0});
        assert.equal((await json('/bootstrap','leader')).pendingApprovalCount,0);
        assert.equal(
          (
            await call(`/applications/${a.id}/decision`, "leader", "POST", {
              decision: "approved",
              expectedVersion: 1,
            })
          ).status,
          409,
        );
        const b = await apply("peer", sibling.id);
        assert.deepEqual(await json('/applications/pending-count','leader'),{count:1});
        assert.deepEqual(await json('/applications/pending-count','dept'),{count:0});
        assert.equal(
          (
            await call(`/applications/${b.id}/decision`, "dept", "POST", {
              decision: "approved",
              expectedVersion: 1,
            })
          ).status,
          403,
        );
        await approve(b.id);
        const c = await apply("member", sibling.id, "department_leader");
        assert.equal(
          (
            await call(`/applications/${c.id}/decision`, "dept", "POST", {
              decision: "approved",
              expectedVersion: 1,
            })
          ).status,
          403,
        );
        await approve(c.id,"admin");
        const d = await apply("outsider", null, "member", other);
        assert.equal(
          (
            await call(`/applications/${d.id}/decision`, "leader", "POST", {
              decision: "approved",
              expectedVersion: 1,
            })
          ).status,
          403,
        );
        assert.equal((await json("/bootstrap")).memberships.length, 2);
        const self = await apply("leader", dep.id);
        assert.equal(
          (
            await call(`/applications/${self.id}/decision`, "leader", "POST", {
              decision: "approved",
              expectedVersion: 1,
            })
          ).status,
          403,
        );
        const users = await json("/admin/users?q=member", "admin");
        assert.deepEqual(Object.keys(users[0]).sort(), ["id", "name"]);
      },
    );
    await t.test("structure cycles and department scope", async () => {
      const child = await json("/departments", "leader", "POST", {
        organizationId: org,
        name: "小组",
        parentId: dep.id,
      });
      assert.equal(
        (
          await call(`/departments/${dep.id}`, "leader", "PUT", {
            name: "策划",
            parentId: child.id,
            expectedVersion: 1,
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await call(`/departments/${sibling.id}`, "dept", "PUT", {
            name: "越权",
            parentId: null,
            expectedVersion: 1,
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await call(
            `/departments/${dep.id}?expectedVersion=1`,
            "leader",
            "DELETE",
          )
        ).status,
        409,
      );
      // 改名不移动：省略 parentId 必须保持原层级（回归：此前省略会被解释成移到根级）。
      const renamedChild = await json(`/departments/${child.id}`, "leader", "PUT", {
        name: "小组改名",
        expectedVersion: 1,
      });
      assert.equal(renamedChild.name, "小组改名");
      assert.equal(renamedChild.parentId, dep.id);
      const promotedChild = await json(`/departments/${child.id}`, "leader", "PUT", {
        parentId: null, expectedVersion: renamedChild.version,
      });
      assert.equal(promotedChild.parentId, null);
      assert.equal(promotedChild.name, "小组改名");
      // 部门负责人给自己（非根）部门改名同样只改名、不动层级、不再 403。
      const subgroup = await json("/departments", "dept", "POST", {
        organizationId: org,
        name: "宣传组",
        parentId: dep.id,
      });
      const subApp = await apply("dept", subgroup.id, "department_leader");
      const subApproved = await json(
        `/applications/${subApp.id}/decision`,
        "admin",
        "POST",
        { decision: "approved", expectedVersion: subApp.version },
      );
      assert.equal(subApproved.status, "approved");
      const renamedSub = await json(`/departments/${subgroup.id}`, "dept", "PUT", {
        name: "宣传组改名",
        expectedVersion: 1,
      });
      assert.equal(renamedSub.name, "宣传组改名");
      assert.equal(renamedSub.parentId, dep.id);
    });
    const activity = await json("/activities", "dept", "POST", {
      organizationId: org,
      departmentId: dep.id,
      title: "迎新活动",
      content: "活动公共上下文",
      date: "2026-10-18",
    });
    const orgActivity = await json("/activities", "leader", "POST", {
      organizationId: org,
      departmentId: null,
      title: "全组织活动",
      content: "主文档",
      date: "2026-10-18",
    });
    const memberships = (await json("/bootstrap")).memberships;
    const appointment = memberships.find((m: any) => m.departmentId === dep.id);
    let privateRecord: any, orgRecord: any, publicRecord: any, fileId: string;
    await t.test(
      "activity choices require membership and leader scope",
      async () => {
        assert.equal(
          (
            await call("/activities", "peer", "POST", {
              organizationId: org,
              departmentId: sibling.id,
              title: "越权",
              content: "",
              date: "2026-10-18",
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await call("/activities", "dept", "POST", {
              organizationId: org,
              departmentId: sibling.id,
              title: "越权",
              content: "",
              date: "2026-10-18",
            })
          ).status,
          403,
        );
        assert.ok(
          !(await json("/activities", "peer")).some(
            (a: any) => a.id === activity.id,
          ),
        );
        assert.equal(
          (
            await call("/records", "peer", "POST", {
              membershipId: (await json("/bootstrap", "peer")).memberships[0]
                .id,
              activityId: activity.id,
              title: "越权",
              content: "",
              reflection: "",
              visibility: "public",
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await call("/records", "outsider", "POST", {
              membershipId: appointment.id,
              activityId: activity.id,
              title: "冒名",
              content: "",
              reflection: "",
              visibility: "public",
            })
          ).status,
          403,
        );
      },
    );
    for (const visibility of ["private", "organization", "public"]) {
      const r = await json("/records", "member", "POST", {
        membershipId: appointment.id,
        activityId: activity.id,
        title: visibility,
        content: `${visibility}-secret`,
        reflection: `${visibility}-reflection`,
        visibility,
      });
      if (visibility === "private") privateRecord = r;
      else if (visibility === "organization") orgRecord = r;
      else publicRecord = r;
    }
    const upload = (id: string, actor = "member") =>
      fetch(base + `/records/${id}/files`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokens[actor]}`,
          "Content-Type": "application/octet-stream",
          "X-Filename": encodeURIComponent("记录.txt"),
        },
        body: Buffer.from("private-file"),
      });
    const uploaded = await upload(privateRecord.id);
    assert.equal(uploaded.status, 201);
    fileId = (await uploaded.json()).id;
    await t.test(
      "private data never leaks through detail lists contributions reflections files or teacher",
      async () => {
        for (const actor of [
          "teacher",
          "leader",
          "dept",
          "peer",
          "outsider",
          "admin",
        ]) {
          assert.equal(
            (await call(`/records/${privateRecord.id}`, actor)).status,
            404,
          );
          assert.equal((await call(`/files/${fileId}`, actor)).status, 404);
          for (const path of [
            "/records",
            "/library",
            "/reflections",
            ...(actor === "outsider" || actor === "admin"
              ? []
              : [`/activities/${activity.id}`]),
          ]) {
            const r = await call(path, actor);
            if (r.status === 403 || r.status === 404) continue;
            const str = await r.text();
            assert.ok(!str.includes("private-secret"));
            assert.ok(!str.includes("private-reflection"));
            assert.ok(!str.includes(fileId));
          }
        }
        assert.equal((await call(`/files/${fileId}`)).status, 200);
        assert.equal(
          (await call(`/records/${orgRecord.id}`, "outsider")).status,
          404,
        );
        assert.equal(
          (await call(`/records/${orgRecord.id}`, "peer")).status,
          200,
        );
        assert.equal(
          (await call(`/members/${personRef("member")}/timeline?organizationId=${org}`, "peer"))
            .status,
          403,
        );
        const timeline = await json(
          `/members/${personRef("member")}/timeline?organizationId=${org}`,
          "dept",
        );
        assert.equal(timeline.length, 2);
        assert.ok(
          !(await json("/reflections", "teacher")).some(
            (r: any) => r.id === orgRecord.id,
          ),
        );
        assert.equal(
          (await json(`/organizations/${org}`, "peer")).members.find(
            (m: any) => m.userId === personRef("member"),
          ).canViewTimeline,
          false,
        );
      },
    );
    await t.test(
      "alternate history filters cannot bypass department or ordinary member scope",
      async () => {
        const otherAppointment = memberships.find(
          (m: any) => m.departmentId === sibling.id,
        );
        const otherRecord = await json("/records", "member", "POST", {
          membershipId: otherAppointment.id,
          activityId: orgActivity.id,
          title: "技术工作",
          content: "sibling-sensitive-history",
          reflection: "",
          visibility: "organization",
        });
        assert.equal(
          (await call(`/records?membershipId=${appointment.id}`, "peer"))
            .status,
          403,
        );
        assert.equal(
          (await call(`/records?organizationId=${org}&userId=${personRef("member")}`, "peer"))
            .status,
          403,
        );
        const limited = await json(
          `/records?organizationId=${org}&userId=${personRef("member")}`,
          "dept",
        );
        assert.ok(!limited.some((r: any) => r.id === otherRecord.id));
        assert.equal(
          (await call(`/records?membershipId=${otherAppointment.id}`, "dept"))
            .status,
          403,
        );
      },
    );
    await t.test(
      "same source revocation, concurrency and soft deletion",
      async () => {
        const patch = {
          title: "已修改",
          content: "新正文",
          reflection: "新复盘",
          visibility: "organization",
          expectedVersion: 1,
        };
        const rs = await Promise.all([
          call(`/records/${publicRecord.id}`, "member", "PUT", patch),
          call(`/records/${publicRecord.id}`, "member", "PUT", patch),
        ]);
        assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
        assert.ok(
          !(await json("/library", "outsider")).some(
            (r: any) => r.id === publicRecord.id,
          ),
        );
        assert.ok(
          !(await json("/reflections", "outsider")).some(
            (r: any) => r.id === publicRecord.id,
          ),
        );
        const activityView = await json(`/activities/${activity.id}`, "leader");
        assert.equal(
          activityView.contributions.find((r: any) => r.id === publicRecord.id)
            .content,
          "新正文",
        );
        assert.equal(
          (
            await call(
              `/records/${privateRecord.id}?expectedVersion=1`,
              "member",
              "DELETE",
            )
          ).status,
          200,
        );
        assert.equal((await call(`/files/${fileId}`)).status, 404);
        assert.equal(
          (
            await call(`/records/${orgRecord.id}`, "teacher", "PUT", {
              ...patch,
              expectedVersion: 1,
            })
          ).status,
          403,
        );
      },
    );
    await t.test(
      "applicant display names and bounded document tags persist without granting identity",
      async () => {
        const application = await json("/applications", "outsider", "POST", {
          admissionYear:2025,
          organizationId: org,
          departmentId: dep.id,
          role: "member",
          applicantName: "张同学",
        });
        assert.equal(application.userId, "outsider");
        assert.equal(application.applicantName, "张同学");
        await approve(application.id);
        const summary = (
          await json(`/organizations/${org}`, "leader")
        ).members.find((m: any) => m.userId === personRef("outsider"));
        assert.equal(summary.name, "张同学");
        const tagged = await json("/records", "member", "POST", {
          membershipId: appointment.id,
          activityId: activity.id,
          title: "带标签记录",
          content: "策划",
          reflection: "复盘",
          visibility: "public",
          tags: ["策划案", "活动纪实"],
        });
        assert.deepEqual(tagged.tags, ["策划案", "活动纪实"]);
        // 书房只收有附件的记录；带复盘无附件的记录改在复盘池按标签可见。
        assert.ok(
          (
            await json(
              "/reflections?tag=" + encodeURIComponent("策划案"),
              "outsider",
            )
          ).some((r: any) => r.id === tagged.id),
        );
        assert.ok(
          !(
            await json(
              "/reflections?tag=" + encodeURIComponent("报销"),
              "outsider",
            )
          ).some((r: any) => r.id === tagged.id),
        );
        assert.equal(
          (
            await call(`/records/${tagged.id}`, "member", "PUT", {
              title: "带标签记录",
              content: "",
              reflection: "",
              visibility: "public",
              tags: ["x".repeat(31)],
              expectedVersion: 1,
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await call("/applications", "outsider", "POST", {
              organizationId: org,
              departmentId: sibling.id,
              role: "member",
              applicantName: "",
              userId: personRef("leader"),
            })
          ).status,
          400,
        );
      },
    );
    await t.test(
      "teacher evaluations bind appointment period and server role",
      async () => {
        const draft = {
          membershipId: appointment.id,
          periodStart: appointment.startedAt.slice(0,10),
          periodEnd: new Date(Date.parse(appointment.startedAt)+86_400_000).toISOString().slice(0,10),
          rating: "优秀",
          comment: "工作认真",
        };
        assert.equal(
          (await call("/evaluations", "leader", "POST", draft)).status,
          403,
        );
        assert.equal(
          (
            await call("/evaluations", "teacher", "POST", {
              ...draft,
              rating: "A",
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await call("/evaluations", "teacher", "POST", {
              ...draft,
              periodEnd: new Date(Date.parse(appointment.startedAt)-86_400_000).toISOString().slice(0,10),
            })
          ).status,
          400,
        );
        const ev = await json("/evaluations", "teacher", "POST", draft);
        assert.equal(ev.membershipId, appointment.id);
        assert.equal((await json("/evaluations")).length, 1);
        assert.equal((await json("/evaluations", "peer")).length, 0);
        assert.equal(
          (await call("/evaluations", "teacher", "POST", draft)).status,
          409,
        );
        await json("/evaluations", "teacher", "POST", {
          ...draft,
          comment: "复核",
          expectedVersion: 1,
        });
        await json("/admin/grants", "admin", "POST", {
          userId: personRef("teacher"),
          role: "teacher",
          enabled: false,
        });
        assert.equal(
          (
            await call("/evaluations", "teacher", "POST", {
              ...draft,
              expectedVersion: 2,
            })
          ).status,
          403,
        );
      },
    );
    await t.test(
      "validation, authenticated attachments, quotas and filesystem boundaries",
      async () => {
        for (const path of [
          "/bootstrap",
          "/library",
          "/reflections",
          "/records",
          "/activities",
          "/applications",
          "/evaluations",
          `/records/${orgRecord.id}`,
          `/organizations/${org}`,
          `/files/${fileId}`,
        ]) {
          assert.equal((await fetch(base + path)).status, 401, path);
        }
        for (const query of [
          "limit=101",
          "limit=0",
          "limit=x",
          "offset=-1",
          "unknown=x",
          "search=x&search=y",
          "tag=",
        ]) {
          assert.equal((await call("/records?" + query)).status, 400, query);
        }
        assert.equal(
          (
            await call(`/records/${orgRecord.id}`, "member", "PUT", {
              userId: personRef("leader"),
              title: "x",
              content: "",
              reflection: "",
              visibility: "public",
              expectedVersion: 1,
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await call(
              `/records/${orgRecord.id}?expectedVersion=0`,
              "member",
              "DELETE",
            )
          ).status,
          400,
        );
        assert.equal((await upload(orgRecord.id, "peer")).status, 403);
        const valid = await upload(orgRecord.id);
        assert.equal(valid.status, 201);
        const attachment = await valid.json();
        const downloaded = await call(`/files/${attachment.id}`);
        assert.equal(await downloaded.text(), "private-file");
        assert.equal(
          downloaded.headers.get("content-type"),
          "application/octet-stream",
        );
        assert.equal(
          downloaded.headers.get("cache-control"),
          "private, no-store",
        );
        assert.equal(
          (await call(`/files/${attachment.id}`, "outsider")).status,
          200,
        ); // Now an approved member.
        const invalid = await fetch(base + `/records/${orgRecord.id}/files`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokens.member}`,
            "X-Filename": "..%2Fevil",
          },
          body: Buffer.from("x"),
        });
        assert.equal(invalid.status, 400);
        const diskFile = join(directory, "private", attachment.id);
        const external = join(directory, "external");
        writeFileSync(external, "private-file");
        unlinkSync(diskFile);
        symlinkSync(external, diskFile);
        assert.equal((await call(`/files/${attachment.id}`)).status, 404);
        unlinkSync(diskFile);
        linkSync(external, diskFile);
        assert.equal((await call(`/files/${attachment.id}`)).status, 404);
        unlinkSync(diskFile);
        writeFileSync(diskFile, "private-file");
        for (let i = 1; i < 50; i++)
          assert.equal((await upload(orgRecord.id)).status, 201);
        assert.equal((await upload(orgRecord.id)).status, 413);
        const { HeritageFiles } = await import("./files.js");
        const { HeritageAccess } = await import("./access.js");
        const access = new HeritageAccess(db, isPlatformAdmin);
        assert.throws(
          () =>
            new HeritageFiles(access, join(directory, "public", "private"), [
              join(directory, "public"),
            ]),
        );
        const linkRoot = join(directory, "linked");
        symlinkSync(join(directory, "private"), linkRoot);
        assert.throws(() => new HeritageFiles(access, linkRoot));
      },
    );
    await t.test(
      "structure edits and revoked leader grants apply on the next request",
      async () => {
        const empty = await json("/departments", "leader", "POST", {
          organizationId: org,
          parentId: null,
          name: "临时",
        });
        const renamed = await json(
          `/departments/${empty.id}`,
          "leader",
          "PUT",
          { name: "改名", parentId: null, expectedVersion: 1 },
        );
        assert.equal(renamed.name, "改名");
        assert.equal(renamed.version, 2);
        assert.equal(
          (
            await call(
              `/departments/${empty.id}?expectedVersion=1`,
              "leader",
              "DELETE",
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await call(
              `/departments/${empty.id}?expectedVersion=2`,
              "leader",
              "DELETE",
            )
          ).status,
          200,
        );
        const renamedOrg = await json(
          `/organizations/${org}`,
          "leader",
          "PUT",
          { name: "Blue Hub", description: "真实组织说明", expectedVersion: 1 },
        );
        assert.equal(renamedOrg.description, "真实组织说明");
        await json("/admin/grants", "admin", "POST", {
          userId: personRef("leader"),
          role: "organization_leader",
          organizationId: org,
          enabled: false,
        });
        assert.equal(
          (
            await call("/departments", "leader", "POST", {
              organizationId: org,
              parentId: null,
              name: "撤销后越权",
            })
          ).status,
          403,
        );
        const renewed=await json("/applications", "leader", "POST", {
          role: "organization_leader",
          organizationId: org,
          departmentId:null,
          applicantName:'实名leader',
          admissionYear:2025,
        });
        await approve(renewed.id,'admin');
      },
    );
    await t.test("member placement endpoint authenticates and preserves old appointments", async () => {
      db.prepare("INSERT INTO users(id,name,oauth_id) VALUES ('placement-http','待分配同学','placement-http')").run();
      db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('placement-http','placement-http',?,NULL,'member','2026-10-01')").run(org);
      const path = `/organizations/${org}/members/placement-http/department`;
      const body = {kind:'membership', departmentId:dep.id, expectedDepartmentId:null};
      assert.equal((await fetch(base+path,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).status,401);
      assert.equal((await call(path,'teacher','PUT',body)).status,403);
      assert.equal((await call(path,'member','PUT',body)).status,403);
      const moved = await json(path,'leader','PUT',body);
      assert.equal(moved.departmentId,dep.id);
      assert.ok((db.prepare("SELECT endedAt FROM heritage_memberships WHERE id='placement-http'").get() as any).endedAt);
      assert.equal((await call(path,'leader','PUT',body)).status,409);
      const roster = await json(`/organizations/${org}`,'leader');
      assert.ok(roster.members.some((m:any)=>m.userId===personRef('placement-http') && m.departmentId===dep.id));
    });
    await t.test("restart preserves documents and grants", async () => {
      const Database = (await import("better-sqlite3")).default;
      const reopened = new Database(db.name);
      try {
        routes.createHeritageRouter({
          db: reopened,
          privateRoot: join(directory, "private"),
          authMiddleware,
          isAdmin: isPlatformAdmin,
        });
        assert.equal(
          (
            reopened
              .prepare("SELECT title FROM heritage_records WHERE id=?")
              .get(publicRecord.id) as any
          ).title,
          "已修改",
        );
      } finally {
        reopened.close();
      }
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test("auth failures are no-store, granting a missing user is 404", async () => {
  assert.ok(routes, "Heritage router implementation is required");
  const app = express();
  app.use(
    "/api/heritage",
    routes.createHeritageRouter({
      db,
      privateRoot: join(directory, "private"),
      authMiddleware,
      isAdmin: isPlatformAdmin,
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/heritage`;
  const call = (
    path: string,
    actor: string,
    method = "GET",
    body?: unknown,
  ) =>
    fetch(base + path, {
      method,
      headers: {
        Authorization: `Bearer ${tokens[actor] ?? actor}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  try {
    // 无 token 的 401 也必须带 private, no-store：认证失败响应同样不可被共享缓存存储。
    const anonymous = await fetch(base + "/bootstrap");
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.headers.get("cache-control"), "private, no-store");
    // 引用不存在的目标用户是 404「用户不存在」，不能误报成 401「登录状态失效」。
    const ghost = await call("/admin/grants", "admin", "POST", {
      userId: "ghost-user",
      role: "teacher",
    });
    assert.equal(ghost.status, 404);
    assert.equal((await ghost.json()).error, "人物引用不存在");
    // 已存在用户的正常授权不受影响。
    assert.equal(
      (
        await call("/admin/grants", "admin", "POST", {
          userId: personRef("peer"),
          role: "teacher",
        })
      ).status,
      200,
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test('historical archive HTTP requires real sessions and scoped access without creating accounts', async () => {
  const {HeritageArchive}=await import('./archive.js');
  const {HeritageAccess}=await import('./access.js');
  const archive=new HeritageArchive(new HeritageAccess(db,isPlatformAdmin));
  archive.importBatch('admin',{
    batchId:'archive-http',
    people:[{id:'archived-http-person',name:'历史同学',organizationId:'student-union',departmentId:'union-3',contextLabel:'文件分工'}],
    entries:[{id:'archived-http-entry',personId:'archived-http-person',title:'历史分工',date:null,dateLabel:'日期未注明',evidenceKind:'planned',content:'计划工作，尚待确认',sources:[{file:'策划.docx',sha256:'a'.repeat(64),locator:'分工表'}]}],
  });
  const app=express();
  app.use('/api/heritage',routes!.createHeritageRouter({db,privateRoot:join(directory,'private'),authMiddleware,isAdmin:isPlatformAdmin}));
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(r=>server.once('listening',r));
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/heritage`;
  const call=(path:string,actor?:string,method='GET',body?:unknown)=>fetch(base+path,{method,headers:{...(actor?{Authorization:`Bearer ${tokens[actor]}`}:{ }),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  try {
    for(const path of ['/archives?organizationId=student-union','/archives/archived-http-person']) {
      const anonymous=await call(path);
      assert.equal(anonymous.status,401);
      assert.equal(anonymous.headers.get('cache-control'),'private, no-store');
    }
    const list=await call('/archives?organizationId=student-union','admin');
    assert.equal(list.status,200);
    assert.equal((await list.json())[0].name,'历史同学');
    assert.equal((await call('/archives?organizationId=student-union','outsider')).status,403);
    assert.equal((await call('/archives/archived-http-person','outsider')).status,404);
    assert.equal((await call('/archives?organizationId=student-union&unknown=x','admin')).status,400);
    assert.equal(db.prepare("SELECT 1 FROM users WHERE id='archived-http-person'").get(),undefined);
    assert.equal((await call('/archives/archived-http-person/accounts?q=me','outsider')).status,200);
    const candidates=await call('/archives/archived-http-person/accounts?q=member','admin');
    assert.equal(candidates.status,200);
    assert.deepEqual(await candidates.json(),[]);
    assert.equal((await call('/archives/archived-http-person/binding','outsider','POST',{userId:'member',expectedVersion:1})).status,403);
    assert.equal((await call('/archives/archived-http-person/binding','admin','POST',{userId:'member',expectedVersion:1})).status,403);
    // Existing reviewed appointment confirms the real name before owner-side claim.
    db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,displayName,role,startedAt) VALUES ('reviewed-archive-member','member','student-union','union-3','历史同学','member','2026-10-01')").run();
    db.prepare("INSERT INTO heritage_profiles(userId,realName) VALUES ('member','历史同学') ON CONFLICT(userId) DO UPDATE SET realName=excluded.realName").run();
    const linked=await call('/archives/archived-http-person/binding','member','POST',{expectedVersion:1});
    assert.equal(linked.status,200);
    assert.equal(linked.headers.get('cache-control'),'private, no-store');
    assert.equal((await linked.json()).linkedUserId,undefined);
    assert.equal((await call('/archives/archived-http-person','member')).status,200);
    assert.equal((await call('/archives/archived-http-person/binding','admin','POST',{userId:'outsider',expectedVersion:1})).status,403);

  } finally {
    server.closeAllConnections();
    await new Promise<void>(r=>server.close(()=>r()));
  }
});
test('archive planning documents: sources jump to documents, originals stay private and verified', async () => {
  const { createHash } = await import('node:crypto');
  const { HeritageArchive } = await import('./archive.js');
  const { HeritageAccess } = await import('./access.js');
  const app=express();
  app.use('/api/heritage',routes!.createHeritageRouter({db,privateRoot:join(directory,'private-archive-docs'),authMiddleware,isAdmin:isPlatformAdmin}));
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(r=>server.once('listening',r));
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/heritage`;
  const call=(path:string,actor?:string,method='GET',body?:unknown)=>fetch(base+path,{method,headers:{...(actor?{Authorization:`Bearer ${tokens[actor]}`}:{ }),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const citedSha='a'.repeat(64); // 上一测试 archived-http-entry 的来源校验值：应自动建立跳转
  const bytes=Buffer.from('planning!!!');
  const realSha=createHash('sha256').update(bytes).digest('hex'); // 真实原件字节对应的校验值
  new HeritageArchive(new HeritageAccess(db,isPlatformAdmin)).importBatch('admin',{
    batchId:'archive-doc-http',
    people:[],
    entries:[{id:'archived-http-entry-2',personId:'archived-http-person',title:'晚会执行复盘',date:null,dateLabel:'日期未注明',evidenceKind:'planned',content:'按策划书执行',sources:[{file:'学生会主席团/2024毕业晚会策划书-v13.docx',sha256:realSha,locator:'流程表'}]}],
  });
  try {
    const anonymous=await call('/archives/documents?organizationId=student-union');
    assert.equal(anonymous.status,401);
    assert.equal(anonymous.headers.get('cache-control'),'private, no-store');
    const denied=await call('/admin/archive-documents','member','POST',{batchId:'x',documents:[]});
    assert.equal(denied.status,403);
    const invalid=await call('/admin/archive-documents','admin','POST',{batchId:'bad',documents:[{organizationId:'student-union',departmentId:'union-3',title:'校验失败',content:'内容',fileKind:'docx',fileName:'x.docx',sha256:'nothex',sizeBytes:2,note:''}]});
    assert.equal(invalid.status,400);
    const docA={organizationId:'student-union',departmentId:'union-3',title:'2024毕业晚会策划书',content:'# 晚会流程\n\n开场后按节目单推进。',fileKind:'docx',fileName:'学生会主席团/2024毕业晚会策划书-v13.docx',sha256:citedSha,sizeBytes:11,note:'整理自原策划书'};
    const docB={...docA,title:'乒乓球赛策划书',fileKind:'pdf' as const,fileName:'学生会文体部/2023年人工软工乒乓球赛策划书.pdf',sha256:realSha,sizeBytes:bytes.length,note:''};
    const imported=await call('/admin/archive-documents','admin','POST',{batchId:'docs-http',documents:[docA,docB]});
    assert.equal(imported.status,201);
    assert.equal((await imported.json()).documentsInserted,2);
    const again=await call('/admin/archive-documents','admin','POST',{batchId:'docs-http',documents:[docA]});
    assert.equal((await again.json()).documentsInserted,0); // sha256 幂等：重复导入零新增
    const conflict=await call('/admin/archive-documents','admin','POST',{batchId:'docs-http',documents:[{...docA,title:'被篡改的标题'}]});
    assert.equal(conflict.status,409); // 同一校验值不同内容：整批拒绝
    const list=await call('/archives/documents?organizationId=student-union','member');
    assert.equal(list.status,200);
    const listed=(await list.json()) as any[];
    const citedDoc=listed.find((d:any)=>d.sha256===citedSha);
    const realDoc=listed.find((d:any)=>d.sha256===realSha);
    assert.equal(citedDoc.citedEntries,1); // archived-http-entry 引用了这个校验值
    assert.equal((await call('/library/archives')).status,401);
    const shelf=await call('/library/archives?organizationId=student-union&tag='+encodeURIComponent('策划案'),'member');
    assert.equal(shelf.status,200);
    assert.equal(shelf.headers.get('cache-control'),'private, no-store');
    assert.deepEqual((await shelf.json() as any[]).map(doc=>doc.id).sort(),listed.map(doc=>doc.id).sort());
    assert.deepEqual(await (await call('/library/archives?organizationId=student-union','outsider')).json(),[]);
    const searchShelf=await call('/library/archives?search='+encodeURIComponent('节目单'),'member');
    assert.equal((await searchShelf.json() as any[]).length,2);
    assert.equal((await call('/library/archives?userId=member','member')).status,400);
    assert.equal((await call('/archives/documents?organizationId=student-union','outsider')).status,403);
    const timeline=await call('/archives/archived-http-person','member');
    assert.equal(timeline.status,200);
    const entries=(await timeline.json()).entries as any[];
    const linkedSource=entries.flatMap(e=>e.sources).find((s:any)=>s.sha256===citedSha);
    assert.equal(linkedSource.documentId,citedDoc.id); // 档案来源自动携带文稿 ID，前端据此跳转
    const read=await call(`/archives/documents/${linkedSource.documentId}`,'member');
    assert.equal(read.status,200);
    const detailBody=await read.json();
    assert.equal(detailBody.title,'2024毕业晚会策划书');
    assert.equal(detailBody.citations.length,1);
    assert.equal(detailBody.citations[0].personName,'历史同学');
    assert.equal((await call(`/archives/documents/${linkedSource.documentId}`,'outsider')).status,403);
    assert.equal((await call('/archives/documents/doc-missing','member')).status,404);
    // 原件：校验值不符被拒；一致后认证下载，逐字节一致；未上传的原件 404。
    const wrong=await fetch(`${base}/admin/archive-documents/${realDoc.id}/original`,{method:'POST',headers:{Authorization:`Bearer ${tokens.admin}`,'Content-Type':'application/octet-stream'},body:Buffer.from('wrong-bytes')});
    assert.equal(wrong.status,400);
    const noOriginal=await call(`/archives/documents/${citedDoc.id}/original`,'member');
    assert.equal(noOriginal.status,404); // 登记了文稿但原件还没上传
    const upload=await fetch(`${base}/admin/archive-documents/${realDoc.id}/original`,{method:'POST',headers:{Authorization:`Bearer ${tokens.admin}`,'Content-Type':'application/octet-stream'},body:bytes});
    assert.equal(upload.status,201);
    const anonRead=await fetch(`${base}/archives/documents/${realDoc.id}/original`);
    assert.equal(anonRead.status,401);
    const outsiderRead=await call(`/archives/documents/${realDoc.id}/original`,'outsider');
    assert.equal(outsiderRead.status,403);
    const download=await fetch(`${base}/archives/documents/${realDoc.id}/original`,{headers:{Authorization:`Bearer ${tokens.member}`}});
    assert.equal(download.status,200);
    assert.ok(Buffer.from(await download.arrayBuffer()).equals(bytes));
    assert.match(download.headers.get('content-disposition')!,/filename\*=UTF-8''/);
    assert.equal(download.headers.get('cache-control'),'private, no-store');
  } finally {
    server.closeAllConnections();
    await new Promise<void>(r=>server.close(()=>r()));
  }
});
test('archived person evaluation: teachers rate, upsert is idempotent, viewers read results', async () => {
  assert.ok(routes, 'Heritage router implementation is required');
  const app=express();
  app.use('/api/heritage',routes.createHeritageRouter({db,privateRoot:join(directory,'private-archive-docs'),authMiddleware,isAdmin:isPlatformAdmin}));
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(r=>server.once('listening',r));
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/heritage`;
  const call=(path:string,actor?:string,method='GET',body?:unknown)=>fetch(base+path,{method,headers:{...(actor?{Authorization:`Bearer ${tokens[actor]}`}:{ }),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  db.prepare("INSERT INTO heritage_teachers(userId,grantedBy) VALUES ('teacher','admin')").run();
  try {
    // archived-http-person 已在档案名录测试中绑定 member：member 可读，outsider 不可读。
    assert.equal((await call('/archives/archived-http-person/evaluation')).status,401);
    assert.equal((await call('/archives/archived-http-person/evaluation','outsider')).status,404);
    const initial=await call('/archives/archived-http-person/evaluation','member');
    assert.equal(initial.status,200);
    assert.deepEqual((await initial.json()).evaluations,[]);
    const denied=await call('/archives/archived-http-person/evaluation','member','POST',{rating:'优秀'});
    assert.equal(denied.status,403); // 非教师不能评级
    assert.equal((await denied.json()).error,'仅指导教师可以评级');
    const invalid=await call('/archives/archived-http-person/evaluation','teacher','POST',{rating:'合格'});
    assert.equal(invalid.status,400);
    const first=await call('/archives/archived-http-person/evaluation','teacher','POST',{rating:'优秀'});
    assert.equal(first.status,200);
    const firstBody=await first.json();
    assert.equal(firstBody.canRate,true);
    assert.equal(firstBody.mine.rating,'优秀');
    assert.equal(firstBody.evaluations.length,1);
    const again=await call('/archives/archived-http-person/evaluation','teacher','POST',{rating:'称职'});
    assert.equal(again.status,200);
    const againBody=await again.json();
    assert.equal(againBody.mine.rating,'称职'); // 同一教师重复评价即覆盖
    assert.equal(againBody.evaluations.length,1);
    assert.equal(againBody.evaluations[0].teacherName,'未填写实名');
    const viewer=await call('/archives/archived-http-person/evaluation','member');
    assert.equal((await viewer.json()).evaluations[0].rating,'称职'); // 可读时间轴者可见结果
    const rows=db.prepare('SELECT rating FROM heritage_archived_evaluations WHERE personId=?').all('archived-http-person') as any[];
    assert.equal(rows.length,1);
    assert.equal(rows[0].rating,'称职');
    // 批量评级（评测记录页）：名录级门禁，评级仅对可读时间轴者可见。
    assert.equal((await call('/archives/ratings','teacher')).status,400);
    assert.equal((await call('/archives/ratings?organizationId=student-union','outsider')).status,403);
    const bulkTeacher=await call('/archives/ratings?organizationId=student-union','teacher');
    assert.equal(bulkTeacher.status,200);
    const bulkTeacherBody=await bulkTeacher.json();
    assert.equal(bulkTeacherBody.canRate,true);
    const teacherRow=bulkTeacherBody.ratings.find((r:any)=>r.personId==='archived-http-person');
    assert.ok(teacherRow,'教师看到全组织档案评级');
    assert.equal(teacherRow.mine.rating,'称职');
    assert.equal(teacherRow.evaluations.length,1);
    const bulkMember=await call('/archives/ratings?organizationId=student-union','member');
    assert.equal(bulkMember.status,200);
    const bulkMemberBody=await bulkMember.json();
    assert.equal(bulkMemberBody.canRate,false);
    // member 已绑定 archived-http-person：只看到自己这份，未绑定档案不出现在列表里。
    assert.deepEqual(bulkMemberBody.ratings.map((r:any)=>r.personId),['archived-http-person']);
    assert.equal(bulkMemberBody.ratings[0].evaluations[0].rating,'称职');
  } finally {
    db.prepare("DELETE FROM heritage_teachers WHERE userId='teacher'").run();
    db.prepare("DELETE FROM heritage_archived_evaluations WHERE personId='archived-http-person'").run();
    server.closeAllConnections();
    await new Promise<void>(r=>server.close(()=>r()));
  }
});
test("test-account switching swaps real role rows and restores originals exactly", async () => {
  assert.ok(routes, "Heritage router implementation is required");
  // 专属测试账号：自然身份=教师（grantedBy=admin），无任职；名单内才可切换。
  db.prepare("INSERT INTO users(id,name,oauth_id) VALUES ('switcher','switcher','switcher-oauth')").run();
  ensureUserInOrganization("switcher", DEFAULT_ORG_ID);
  const switcherToken = createSession("switcher");
  db.prepare("INSERT INTO heritage_teachers(userId,grantedBy) VALUES ('switcher','admin')").run();
  db.prepare("INSERT INTO heritage_test_accounts(userId,note,createdAt) VALUES ('switcher','ui e2e',?)").run(new Date().toISOString());
  const app = express();
  app.use(
    "/api/heritage",
    routes.createHeritageRouter({
      db,
      privateRoot: join(directory, "private"),
      authMiddleware,
      isAdmin: isPlatformAdmin,
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/heritage`;
  const call = (path: string, actor: string, method = "GET", body?: unknown) =>
    fetch(base + path, {
      method,
      headers: {
        Authorization: `Bearer ${actor === "switcher" ? switcherToken : (tokens[actor] ?? actor)}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  try {
    // bootstrap 只给名单内账号 testAccount 标记。
    const boot = await (await call("/bootstrap", "switcher")).json();
    assert.equal(boot.permissions.testAccount, true);
    assert.equal(boot.permissions.isTeacher, true);
    const other = await (await call("/bootstrap", "peer")).json();
    assert.equal(other.permissions.testAccount, false);
    // 名单外一律 403，读和写都不行。
    assert.equal((await call("/test/roles", "peer")).status, 403);
    assert.equal((await call("/test/roles", "peer", "POST", { target: "teacher" })).status, 403);
    assert.equal((await call("/test/roles", "admin")).status, 403);
    // 切换为图灵科竞协会负责人：真实任职行生效，教师行被托管摘除。
    const leader = await (await call("/test/roles", "switcher", "POST", { target: "leader:turing" })).json();
    assert.equal(leader.current, "leader:turing");
    const asLeader = await (await call("/bootstrap", "switcher")).json();
    assert.equal(asLeader.permissions.isTeacher, false);
    assert.ok(asLeader.memberships.some((m: any) => m.organizationId === "turing" && m.role === "organization_leader" && !m.endedAt));
    // 负责人视图真实可用：组织详情 200，能看到审批台数据契约。
    assert.equal((await call("/organizations/turing", "switcher")).status, 200);
    assert.equal((await call("/organizations/student-union", "switcher")).status, 403);
    // 切为体育队成员：负责人行归还，教师保持摘除，成员行生效。
    const member = await (await call("/test/roles", "switcher", "POST", { target: "member:sports" })).json();
    assert.equal(member.current, "member:sports");
    const asMember = await (await call("/bootstrap", "switcher")).json();
    assert.ok(!asMember.memberships.some((m: any) => m.organizationId === "turing"));
    assert.ok(asMember.memberships.some((m: any) => m.organizationId === "sports" && m.role === "member" && !m.endedAt));
    // 未知组织 / 未知目标 400/404，不产生半状态。
    assert.equal((await call("/test/roles", "switcher", "POST", { target: "leader:ghost-org" })).status, 404);
    assert.equal((await call("/test/roles", "switcher", "POST", { target: "wizard:mode" })).status, 400);
    // 恢复真实身份：教师行原样写回（grantedBy=admin），任职行清空，台账全部闭合。
    const restored = await (await call("/test/roles", "switcher", "POST", { target: "clear" })).json();
    assert.equal(restored.current, "clear");
    const natural = await (await call("/bootstrap", "switcher")).json();
    assert.equal(natural.permissions.isTeacher, true);
    assert.equal(natural.memberships.length, 0);
    const teacherRow = db.prepare("SELECT userId,grantedBy FROM heritage_teachers WHERE userId='switcher'").get() as any;
    assert.deepEqual(teacherRow, { userId: "switcher", grantedBy: "admin" });
    assert.equal((db.prepare("SELECT COUNT(*) AS c FROM heritage_test_role_log WHERE userId='switcher' AND active=1").get() as any).c, 0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    db.prepare("DELETE FROM heritage_test_role_log WHERE userId='switcher'").run();
    db.prepare("DELETE FROM heritage_test_accounts WHERE userId='switcher'").run();
    db.prepare("DELETE FROM heritage_teachers WHERE userId='switcher'").run();
    db.prepare("DELETE FROM heritage_memberships WHERE userId='switcher'").run();
    db.prepare("DELETE FROM users WHERE id='switcher'").run();
  }
});
test.after(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});
