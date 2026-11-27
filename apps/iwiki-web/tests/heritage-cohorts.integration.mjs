import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { build } from "esbuild";
import { Window } from "happy-dom";
const dom = new Window();
for (const key of ["window", "document", "localStorage", "Node", "Document", "Element", "HTMLElement", "SVGElement", "ShadowRoot", "Event", "KeyboardEvent", "location", "navigator", "history"]) Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom : dom[key] });
localStorage.setItem("iwiki-token", "atlas-test");
const resizeObservers = new Set();
globalThis.ResizeObserver = class {
  targets = new Set();
  constructor(callback) {
    this.callback = callback;
    resizeObservers.add(this);
  }
  observe(target) {
    this.targets.add(target);
  }
  unobserve(target) {
    this.targets.delete(target);
  }
  disconnect() {
    resizeObservers.delete(this);
    this.targets.clear();
  }
  fire(target) {
    if (this.targets.has(target)) this.callback([{ target }], this);
  }
};
const { createApp, nextTick, h } = await import("vue");
const { createRouter, createMemoryHistory, RouterView } = await import("vue-router");
const { parse, compileScript } = await import("@vue/compiler-sfc");
const bundle = await build({ stdin: { contents: "export {default as Atlas} from './features/bluehub/BlueHubAtlas.vue'; export {useHeritageSession} from './features/bluehub/store.ts';", resolveDir: resolve("apps/iwiki-web/src") }, bundle: true, write: false, tsconfigRaw: {}, alias: { "@": resolve("apps/iwiki-web/src") }, platform: "node", format: "esm", define: { "import.meta.env": "{}" }, plugins: [{ name: "vue", setup(b) {
  b.onResolve({ filter: /^(vue|vue-router)$/ }, (a) => ({ path: import.meta.resolve(a.path), external: true }));
  b.onLoad({ filter: /\.vue$/ }, (a) => ({ contents: compileScript(parse(readFileSync(a.path, "utf8"), { filename: a.path }).descriptor, { id: a.path, inlineTemplate: true }).content, loader: "ts", resolveDir: dirname(a.path) }));
} }] });
const components = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const currentYear = (new Date()).getFullYear() - ((new Date()).getMonth() < 8 ? 1 : 0);
const org = { id: "org", name: "A组织", description: "组织介绍", version: 1 };
const depts = [{ id: "a", name: "A部门", parentId: null }, { id: "b", name: "B部门", parentId: "a" }, { id: "c", name: "C部门", parentId: "a" }, { id: "deep", name: "深层部门", parentId: "b" }].map((d) => ({ ...d, organizationId: "org", version: 2 }));
const member = (id, name, admissionYear = null, departmentId = "a", role = "member") => ({ id, userId: `person-${id}`, displayName: name, name, admissionYear, departmentId, role, organizationId: "org", startedAt: "2024-09-01", endedAt: null, canViewTimeline: true, version: 1, positionTitle: role === "member" ? "干事" : "负责人" });
const baseRoster = [member("lead", "A负责人", 2025, "a", "department_leader"), member("g", "G", 2025), member("h", "H", 2025), member("d", "D", 2024), member("e", "E", 2024), member("f", "F", 2024)];
let calls = [], roster = [], archiveFixtures = [], structurePermission;
globalThis.fetch = async (url, options = {}) => {
  url = String(url);
  calls.push({ url, options });
  let body = [];
  if (url.includes("/bootstrap")) body = { user: { id: "self", name: "自己" }, permissions: { isTeacher: false, isPlatformAdmin: false }, organizations: [org], departments: depts, memberships: components.useHeritageSession().state.memberships, applications: [] };
  else if (url.includes("/archives/") && options.method === "PUT") {
    const input = JSON.parse(options.body);
    const person = { ...archiveFixtures.find((x) => url.endsWith("/" + x.id)), ...input, version: 2 };
    archiveFixtures = archiveFixtures.map((x) => x.id === person.id ? person : x);
    body = person;
  } else if (url.includes("/departments")) body = { ...depts[0], id: "created", deleted: true };
  else if (url.includes("/organizations/org")) {
    const year = Number(new URL(url, "http://test").searchParams.get("academicYear")) || currentYear;
    body = { organization: org, departments: depts, members: roster, structureAcademicYear: year, structureCanManage: structurePermission, structureYears: [1999, 2024, 2025, currentYear] };
  } else if (url.includes("/archives?")) body = archiveFixtures;
  return { ok: true, status: 200, json: async () => body, headers: { get: () => null } };
};
async function settle() {
  await new Promise((r) => setTimeout(r, 0));
  await nextTick();
}
async function wait(check) {
  for (let i = 0; i < 80; i++) {
    if (check()) return;
    await settle();
  }
  throw Error("UI did not settle");
}
async function mount(path = "/atlas/org?department=a", role = "organization_leader", people = [], extraMembers = [], permission = void 0) {
  calls = [];
  roster = [...baseRoster, ...extraMembers];
  archiveFixtures = people;
  structurePermission = permission;
  const s = components.useHeritageSession().state;
  Object.assign(s, { loaded: true, loading: false, user: { id: "self", name: "自己" }, organizations: [org], departments: depts, memberships: [member("self", "自己", null, role === "department_leader" ? "a" : null, role)], isTeacher: false, isPlatformAdmin: false, currentOrganizationId: "org" });
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/atlas/:orgId", name: "bluehub-atlas", component: components.Atlas }, { path: "/people/:userId", name: "bluehub-person", component: { template: "<div>个人足迹</div>" } }, { path: "/join", name: "bluehub-join", component: { template: "<div>加入</div>" } }, { path: "/archives/:personId", name: "bluehub-archive-person", component: { template: "<div>档案</div>" } }] });
  await router.push(path);
  const host = document.createElement("div");
  document.body.append(host);
  const app = createApp({ render: () => h(RouterView) });
  app.use(router);
  app.mount(host);
  await wait(() => host.querySelector(".scope-panel"));
  await settle();
  return { host, router, text: () => host.textContent, button: (label) => [...host.querySelectorAll("button")].find((b) => b.textContent.trim() === label), async stop() {
    await settle();
    app.unmount();
    host.remove();
    await settle();
  } };
}
const setValue = (element, value, event = "input") => {
  assert.ok(element, "expected form field");
  element.value = value;
  element.dispatchEvent(new dom.Event(event, { bubbles: true }));
};
const submit = (p) => p.host.querySelector(".dialog-form").dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }));
const writes = () => calls.filter((c) => c.options.method && c.options.method !== "GET");
test("A下B/C及2025级G/H和2024级D/E/F为四片叶子，负责人仍在根节点", async () => {
  const p = await mount();
  try {
    const leaves = [...p.host.querySelectorAll('[data-tree-level="2"]')];
    assert.equal(leaves.length, 4);
    assert.deepEqual(leaves.map((x) => x.dataset.departmentId || x.dataset.admissionYear), ["b", "c", "2025", "2024"]);
    assert.deepEqual([...leaves[2].querySelectorAll("[data-member-id]")].map((x) => x.dataset.memberId), ["g", "h"]);
    assert.deepEqual([...leaves[3].querySelectorAll("[data-member-id]")].map((x) => x.dataset.memberId), ["d", "e", "f"]);
    assert.ok(p.host.querySelector('[data-tree-level="1"]').textContent.includes("A负责人"));
    assert.equal(p.host.querySelectorAll('[data-tree-level="3"]').length, 0);
    p.host.querySelector('[data-member-id="g"]').click();
    await nextTick();
    assert.ok(p.host.querySelector('[aria-label="成员详情"]').textContent.includes("G"));
    p.host.querySelector('[aria-label="关闭成员详情"]').click();
    p.host.querySelector('[aria-label="进入 B部门"]').click();
    await wait(() => p.router.currentRoute.value.query.department === "b" && p.text().includes("深层部门"));
    assert.equal(p.host.querySelectorAll('[data-tree-level="2"]').length, 1);
  } finally {
    await p.stop();
  }
});
test("缺失年级最后单独成组，不从任职学年推断", async () => {
  const p = await mount(void 0, void 0, [], [member("unknown", "未知年级")]);
  try {
    const leaves = [...p.host.querySelectorAll('[data-tree-level="2"]')];
    assert.equal(leaves.length, 5);
    assert.ok(leaves.at(-1).textContent.includes("未填写年级"));
    assert.ok(leaves.at(-1).querySelector('[data-member-id="unknown"]'));
    assert.equal(leaves.at(-1).querySelectorAll("[data-member-id]").length, 1);
  } finally {
    await p.stop();
  }
});
test("总负责人历史学年可增改移删部门，写请求全部带所选学年且隐藏全局介绍和任职修改", async () => {
  const p = await mount("/atlas/org?department=a&academicYear=2025");
  try {
    assert.ok(p.button("进入编辑模式"), "总负责人应能维护历史结构");
    p.button("进入编辑模式").click();
    await nextTick();
    assert.equal(p.button("编辑组织介绍"), void 0);
    assert.equal(p.button("新增实名人员"), void 0);
    p.host.querySelector('[data-member-id="g"]').click();
    await nextTick();
    for (const label of ["编辑岗位与权限", "调整所属部门", "结束此任职", "移出当前部门分支"]) assert.equal(p.button(label), void 0);
    p.host.querySelector('[aria-label="关闭成员详情"]').click();
    for (const action of ["新增", "重命名", "移动", "删除"]) {
      const label = action === "新增" ? "在 A部门 下新增子部门" : action + " A部门";
      p.host.querySelector(`[aria-label="${label}"]`).click();
      await nextTick();
      if (action === "新增" || action === "重命名") setValue(p.host.querySelector(".dialog-form input"), "历史部门");
      if (action === "移动") setValue(p.host.querySelector(".dialog-form select"), "c", "change");
      submit(p);
      await wait(() => !p.host.querySelector(".dialog-form"));
    }
    const changes = writes().filter((c) => c.url.includes("/departments"));
    assert.equal(changes.length, 4);
    for (const change of changes) {
      if (change.options.method === "DELETE") {
        assert.equal(new URL(change.url, "http://test").searchParams.get("academicYear"), "2025");
        assert.equal(new URL(change.url, "http://test").searchParams.get("expectedVersion"), "2");
      } else assert.equal(JSON.parse(change.options.body).academicYear, 2025);
    }
    assert.ok([...p.host.querySelector('[aria-label="筛选学年"]').options].some((x) => x.value === "1999"));
  } finally {
    await p.stop();
  }
});
test("部门负责人只维护当前分支，显式当前学年仍可编辑，历史年与服务端拒绝均不可编辑", async () => {
  for (const [year, permission, expected] of [[currentYear, void 0, true], [2025, void 0, false], [currentYear, false, false]]) {
    const p = await mount(`/atlas/org?department=a&academicYear=${year}`, "department_leader", [], [], permission);
    try {
      assert.equal(!!p.button("进入编辑模式"), expected, `year=${year} permission=${permission}`);
    } finally {
      await p.stop();
    }
  }
});
test("默认当前学年修改结构明确发送服务端返回的当前结构学年", async () => {
  const p = await mount();
  try {
    p.button("进入编辑模式").click();
    await nextTick();
    p.host.querySelector('[aria-label="重命名 A部门"]').click();
    await nextTick();
    setValue(p.host.querySelector(".dialog-form input"), "当前改名");
    submit(p);
    await wait(() => writes().some((c) => c.url.includes("/departments/a")));
    assert.equal(JSON.parse(writes().find((c) => c.url.includes("/departments/a")).options.body).academicYear, currentYear);
  } finally {
    await p.stop();
  }
});
test("历史实名名录可以补录入学年级，保存后归入对应组，保留档案和任职版本", async () => {
  const profile = { id: "archive", name: "旧实名", organizationId: "org", departmentId: "a", roleTitle: "干事", termLabel: "2025—2026 学年", contextLabel: "往届", admissionYear: null, version: 7, canManage: true, canViewTimeline: true, canRevokeAccess: true };
  const p = await mount("/atlas/org?department=a&academicYear=2025", "organization_leader", [profile]);
  try {
    assert.ok(p.button("进入编辑模式"), "历史名录补录需要编辑模式");
    p.button("进入编辑模式").click();
    await nextTick();
    p.host.querySelector('[data-member-id="archive"]').click();
    await nextTick();
    p.button("编辑实名名录").click();
    await nextTick();
    const field = p.host.querySelector('[aria-label="入学年级"]');
    assert.ok(field, "实名名录提供独立入学年级字段");
    assert.equal(field.value, "");
    setValue(field, "2024", "change");
    submit(p);
    await wait(() => !p.host.querySelector(".dialog-form"));
    const edit = writes().find((c) => c.url.includes("/archives/archive"));
    assert.deepEqual(JSON.parse(edit.options.body), { admissionYear: 2024, expectedVersion: 7 });
    assert.equal(p.host.querySelector('[aria-label="真实姓名"]'), null);
    assert.equal(p.host.querySelector('[aria-label="目标部门"]'), null);
    const group = p.host.querySelector('[data-admission-year="2024"]');
    assert.ok(group.querySelector('[data-member-id="archive"]'));
    assert.equal(writes().filter((c) => /members|revocation|appointment/.test(c.url)).length, 0);
  } finally {
    await p.stop();
  }
});
test("390px长卡连线只落在四个外层叶子，组卡尺寸变化后重新测量", async () => {
  const p = await mount();
  try {
    const tree = p.host.querySelector(".connected-tree"), root = p.host.querySelector(".tree-root-wrap");
    const leaves = [...p.host.querySelectorAll('[data-tree-level="2"]')];
    const rectangle = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {
      return this;
    } });
    tree.getBoundingClientRect = () => rectangle(0, 0, 390, 1100);
    root.getBoundingClientRect = () => rectangle(45, 0, 300, 100);
    let lastTop = 724;
    leaves.forEach((leaf, index) => {
      leaf.getBoundingClientRect = () => rectangle(20, index === 3 ? lastTop : [140, 278, 416][index], 370, index === 2 ? 270 : 100);
    });
    window.dispatchEvent(new dom.Event("resize"));
    await wait(() => p.host.querySelectorAll(".tree-connections path").length === 10);
    assert.ok([...p.host.querySelectorAll(".tree-connections path")].some((x) => x.getAttribute("d") === "M 205 706 V 724"));
    assert.equal(p.host.querySelectorAll(".cohort-members [data-tree-level]").length, 0);
    lastTop = 800;
    for (const observer of resizeObservers) observer.fire(leaves[2]);
    await wait(() => [...p.host.querySelectorAll(".tree-connections path")].some((x) => x.getAttribute("d") === "M 205 782 V 800"));
    assert.equal(p.host.querySelectorAll(".tree-connections path").length, 10);
  } finally {
    await p.stop();
  }
});
