import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { build } from "esbuild";
import { Window } from "happy-dom";
import type { HackathonProject } from "./catalog";

const dom = new Window();
for (const name of [
  "window",
  "document",
  "Node",
  "Document",
  "Element",
  "HTMLElement",
  "SVGElement",
  "Event",
  "location",
  "navigator",
  "history",
  "localStorage",
  "sessionStorage",
] as const) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: name === "window" ? dom : dom[name as keyof Window],
  });
}
const { createPinia } = await import("pinia");
const { createApp, nextTick } = await import("vue");
const { createMemoryHistory, createRouter } = await import("vue-router");
const { compileScript, parse } = await import("@vue/compiler-sfc");
const root = resolve("apps/iwiki-web/src/features/hackathon");
let views: Record<string, any> | undefined;
async function loadViews() {
  assert.ok(
    existsSync(resolve(root, "HackathonGalleryView.vue")),
    "gallery implementation must exist",
  );
  if (views) return views;
  const result = await build({
    stdin: {
      contents:
        (existsSync(resolve(root, "HackathonManageView.vue"))
          ? "export {default as Manage} from './HackathonManageView.vue'; "
          : "") +
        "export {useAuthStore} from '@/stores/auth'; export {default as Gallery} from './HackathonGalleryView.vue'; export {default as Project} from './HackathonProjectView.vue'; export {default as Banner} from './HackathonBanner.vue'",
      resolveDir: root,
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    alias: { "@": resolve("apps/iwiki-web/src") },
    define: { "import.meta.env": "{}" },
    plugins: [
      {
        name: "hackathon-views",
        setup(builder) {
          builder.onResolve({ filter: /^@sse\/ui$/ }, () => ({
            path: "sse",
            namespace: "stub",
          }));
          builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
            contents: `export const setFileBasePath = () => {}; export {parseVideoReference, videoEmbedIframeHtml} from ${JSON.stringify(resolve("packages/sse-ui/src/markdown/video-embed.ts"))};`,
            loader: "js",
            resolveDir: resolve("."),
          }));
          builder.onResolve({ filter: /^(vue|vue-router|pinia)$/ }, (args) => ({
            path: import.meta.resolve(args.path),
            external: true,
          }));
          builder.onLoad({ filter: /\.vue$/ }, (args) => {
            const { descriptor } = parse(readFileSync(args.path, "utf8"), {
              filename: args.path,
            });
            return {
              contents: compileScript(descriptor, {
                id: args.path,
                inlineTemplate: true,
              }).content,
              loader: "ts",
              resolveDir: dirname(args.path),
            };
          });
          builder.onLoad({ filter: /\.css$/ }, () => ({
            contents: "",
            loader: "js",
          }));
        },
      },
    ],
  });
  views = await import(
    "data:text/javascript;base64," +
      Buffer.from(result.outputFiles[0].text).toString("base64")
  );
  return views!;
}
const projects: HackathonProject[] = [
  {
    slug: "campus-map",
    name: "校园地图",
    summary: "查找教室",
    team: "向北队",
    edition: "2026 秋季",
    category: "校园工具",
    technologies: ["Vue"],
    cover: "/missing.png",
    featured: true,
    demoUrl: "https://example.com/demo",
    documentUrl: "/space/example/page/notes",
    sections: [{ title: "项目介绍", paragraphs: ["帮助同学找到教室。"] }],
  },
  {
    slug: "reading",
    name: "阅读助手",
    summary: "整理阅读笔记",
    team: "启明队",
    edition: "2025 秋季",
    category: "AI 应用",
    technologies: ["Python"],
    sections: [],
  },
];
async function mount(
  view: string,
  path: string,
  data: HackathonProject[] | null = projects,
) {
  const modules = await loadViews();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/home", name: "home", component: { render: () => null } },
      {
        path: "/hackathon/manage",
        name: "hackathon-manage",
        component: { render: () => null },
      },
      { path: "/hackathon", name: "hackathon", component: modules.Gallery },
      {
        path: "/hackathon/:slug",
        name: "hackathon-project",
        component: modules.Project,
      },
      {
        path: "/space/:spaceId/page/:pageId",
        name: "page",
        component: { render: () => null },
      },
    ],
  });
  await router.push(path);
  const host = document.createElement("div");
  document.body.append(host);
  const app = createApp(modules[view], data === null || view === "Banner" ? {} : { projects: data });
  app.use(router);
  const pinia = createPinia();
  app.use(pinia);
  app.mount(host);
  await nextTick();
  return {
    host,
    router,
    auth: modules.useAuthStore(pinia),
    stop() {
      app.unmount();
      host.remove();
    },
  };
}

test("compact banner opens the gallery without a project preview or filler description", async () => {
  const page = await mount("Banner", "/home");
  try {
    assert.equal(
      page.host.querySelector("[data-hackathon-banner]")?.getAttribute("href"),
      "/hackathon",
    );
    assert.equal(page.host.querySelector("[data-featured-project], img"), null);
    assert.doesNotMatch(page.host.textContent!, /作品预览|看见同学们的创意|正在加载推荐作品/);
    assert.equal(page.host.querySelectorAll("a").length, 1);
  } finally {
    page.stop();
  }
});

test("gallery searches, persists filters in URL and restores them on returning from detail", async () => {
  const page = await mount("Gallery", "/hackathon?q=向北&edition=2026%20秋季");
  try {
    assert.equal(page.host.querySelectorAll("[data-project-card]").length, 1);
    const link = page.host.querySelector("[data-project-card] a")!;
    const detailUrl = new URL(
      link.getAttribute("href")!,
      "https://example.test",
    );
    assert.equal(detailUrl.pathname, "/hackathon/campus-map");
    assert.equal(detailUrl.searchParams.get("q"), "向北");
    const input = page.host.querySelector(
      "input[type=search]",
    ) as unknown as HTMLInputElement;
    input.value = "不存在";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    await nextTick();
    assert.equal(page.router.currentRoute.value.query.q, "不存在");
    assert.equal(page.host.querySelectorAll("[data-project-card]").length, 0);
    const reset = page.host.querySelector(
      "[data-reset-filters]",
    ) as unknown as HTMLButtonElement;
    reset.click();
    await new Promise((r) => setTimeout(r, 20));
    await nextTick();
    assert.equal(page.router.currentRoute.value.query.edition, "2026 秋季");
    assert.equal(page.host.querySelectorAll("[data-project-card]").length, 1);
  } finally {
    page.stop();
  }
});

test("empty gallery explains collection state and never shows fixture projects", async () => {
  const page = await mount("Gallery", "/hackathon", []);
  try {
    assert.match(page.host.textContent!, /作品.*整理中/);
    assert.equal(page.host.querySelector("input[type=search]"), null);
    assert.equal(page.host.querySelectorAll("[data-project-card]").length, 0);
  } finally {
    page.stop();
  }
});

test("gallery removes the event sidebar while posters still link to details", async () => {
  const page = await mount("Gallery", "/hackathon?view=works");
  try {
    assert.equal(page.host.querySelectorAll("aside").length, 0);
    assert.equal(page.host.querySelector('nav[aria-label="赛事"]'), null);
    assert.equal(page.host.querySelector(".gallery-back")!.getAttribute("href"), "/hackathon");
    assert.equal(page.host.querySelector('nav[aria-label="章节目录"]'), null);
    assert.equal(page.host.querySelector(".archive-document-nav"), null);
    assert.equal(page.host.querySelector(".archive-topbar"), null);
    assert.equal(page.host.querySelectorAll("[data-project-card]").length, 2);
    assert.equal(
      page.host.querySelector("[data-project-card] a")?.getAttribute("href"),
      "/hackathon/campus-map?view=works",
    );
  } finally {
    page.stop();
  }
  const detail = await mount("Project", "/hackathon/campus-map");
  try {
    assert.equal(detail.host.querySelector('nav[aria-label="章节目录"]'), null);
  } finally {
    detail.stop();
  }
});

test("detail removes event navigation and preserves a return to the collection", async () => {
  const detail = await mount("Project", "/hackathon/campus-map?edition=2026%20秋季");
  try {
    assert.equal(detail.host.querySelector('nav[aria-label="赛事"]'), null);
    assert.equal(detail.host.querySelector("aside"), null);
    const back = new URL(detail.host.querySelector(".gallery-detail-back")!.getAttribute("href")!, "https://example.test");
    assert.equal(back.pathname, "/hackathon");
    assert.equal(back.searchParams.get("edition"), "2026 秋季");
  } finally { detail.stop(); }
});

test("detail exposes only available actions, uses internal router links and updates when slug changes", async () => {
  const page = await mount("Project", "/hackathon/campus-map?q=地图");
  try {
    assert.equal(
      page.host.querySelector("[data-demo-link]")?.getAttribute("href"),
      "https://example.com/demo",
    );
    assert.equal(page.host.querySelector("[data-source-link]"), null);
    assert.equal(
      page.host.querySelector("[data-document-link]")?.getAttribute("href"),
      "/space/example/page/notes",
    );
    assert.match(page.host.textContent!, /帮助同学找到教室/);
    const image = page.host.querySelector("img")!;
    image.dispatchEvent(new Event("error"));
    await nextTick();
    assert.equal(page.host.querySelector("img"), null);
    assert.ok(page.host.querySelector("[data-cover-fallback]"));
    await page.router.push("/hackathon/reading");
    await nextTick();
    assert.match(page.host.querySelector("h1")!.textContent!, /阅读助手/);
    assert.equal(page.host.querySelector("[data-demo-link]"), null);
    await page.router.push("/hackathon/missing");
    await nextTick();
    assert.match(page.host.textContent!, /未找到.*作品/);
  } finally {
    page.stop();
  }
});

test("detail plays uploaded videos and reuses the marketplace embed without autoplay or stale players", async () => {
  const data = [{ ...projects[0], videos: [
    { title: "功能演示", url: "/api/uploads/files/demo.mp4" },
    { title: "Skill 演示", url: "https://ssemarket.cn/new/video/8?from=iwiki" },
  ] }, projects[1]];
  const page = await mount("Project", "/hackathon/campus-map", data);
  try {
    const video = page.host.querySelector("video");
    assert.ok(video, "uploaded demonstrations need an inline player");
    assert.match(video.getAttribute("src")!, /\/uploads\/files\/demo\.mp4$/);
    assert.equal(video.hasAttribute("controls"), true);
    assert.equal(video.hasAttribute("autoplay"), false);
    assert.equal(video.getAttribute("preload"), "none");
    const iframe = page.host.querySelector("#project-videos iframe")!;
    assert.equal(iframe.getAttribute("src"), "https://ssemarket.cn/embed/video/8");
    assert.match(iframe.getAttribute("allow")!, /fullscreen/);
    assert.ok(iframe.hasAttribute("sandbox"));
    video.dispatchEvent(new Event("error"));
    await nextTick();
    assert.match(page.host.querySelector("#project-videos")!.textContent!, /无法播放/);
    assert.ok(page.host.querySelector('#project-videos a[href$="/uploads/files/demo.mp4"]'));
    await page.router.push("/hackathon/reading");
    await nextTick();
    assert.equal(page.host.querySelector("#project-videos"), null);
    assert.equal(page.host.querySelector("video, iframe"), null);
  } finally { page.stop(); }
});

const record = {
  ...projects[0],
  status: "published",
  sortOrder: 0,
  version: 3,
  createdAt: "2026-10-30",
  updatedAt: "2026-10-30",
};
const flush = async () => {
  await new Promise((r) => setTimeout(r, 20));
  await nextTick();
};
function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
test("existing gallery and detail deep links scroll after API content loads", async () => {
  const originalFetch = globalThis.fetch;
  const prototype = dom.HTMLElement.prototype;
  const originalScroll = prototype.scrollIntoView;
  const scrolled: string[] = [];
  prototype.scrollIntoView = function () {
    scrolled.push(this.id);
  };
  try {
    for (const [view, path, target] of [
      ["Project", "/hackathon/campus-map#project-document", "project-document"],
      ["Gallery", "/hackathon#gallery-works", "gallery-works"],
    ] as const) {
      scrolled.length = 0;
      const pending = new Map<string, (response: Response) => void>();
      globalThis.fetch = (input: unknown) =>
        new Promise<Response>((resolve) => {
          pending.set(String(input), resolve);
        });
      const page = await mount(view, path, null);
      try {
        for (const [url, resolve] of pending) {
          resolve(
            respond(
              url.endsWith("/hackathon/projects/campus-map")
                ? record
                : { projects: [record], canManage: false },
            ),
          );
        }
        await flush();
        assert.equal(scrolled.at(-1), target);
      } finally {
        page.stop();
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
    prototype.scrollIntoView = originalScroll;
  }
});

test("runtime gallery loads the API, separates failure from empty and retries with manager access", async () => {
  const original = globalThis.fetch;
  let attempt = 0;
  globalThis.fetch = async (url) => {
    assert.ok(String(url).endsWith("/hackathon/projects"));
    return ++attempt === 1
      ? respond({ error: "暂时不可用" }, 503)
      : respond({ projects: [record], canManage: true });
  };
  const page = await mount("Gallery", "/hackathon?view=works", null);
  try {
    await flush();
    assert.match(page.host.textContent!, /暂时不可用/);
    assert.doesNotMatch(page.host.textContent!, /作品正在整理中/);
    (
      page.host.querySelector("[data-retry]") as unknown as HTMLButtonElement
    ).click();
    await flush();
    assert.match(page.host.textContent!, /校园地图/);
    assert.equal(
      page.host.querySelector("[data-manage-link]")?.getAttribute("href"),
      "/hackathon/manage",
    );
  } finally {
    page.stop();
    globalThis.fetch = original;
  }
});
test("runtime member gallery shows projects and hides management", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    respond({ projects: [record], canManage: false });
  const gallery = await mount("Gallery", "/hackathon?view=works", null);
  try {
    await flush();
    assert.match(gallery.host.textContent!, /校园地图/);
    assert.equal(gallery.host.querySelector("[data-manage-link]"), null);
  } finally {
    gallery.stop();
    globalThis.fetch = original;
  }
});
test("runtime detail requests the slug, distinguishes 404 and ignores late previous slug responses", async () => {
  const original = globalThis.fetch;
  let resolveOld: (value: Response) => void = () => {};
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("campus-map"))
      return new Promise<Response>((resolve) => {
        resolveOld = resolve;
      });
    if (String(url).endsWith("reading"))
      return respond({ error: "详情加载失败" }, 503);
    return respond({ error: "不存在" }, 404);
  };
  const page = await mount("Project", "/hackathon/campus-map", null);
  try {
    assert.match(page.host.textContent!, /加载/);
    await page.router.push("/hackathon/reading");
    await flush();
    resolveOld(respond(record));
    await flush();
    assert.match(page.host.textContent!, /详情加载失败/);
    assert.doesNotMatch(page.host.textContent!, /未找到这件作品/);
    await page.router.push("/hackathon/missing");
    await flush();
    assert.match(page.host.textContent!, /未找到这件作品/);
  } finally {
    page.stop();
    globalThis.fetch = original;
  }
});

function field(host: Element, name: string) {
  const element = host.querySelector(`[data-field="${name}"]`);
  assert.ok(element, `form field ${name}`);
  return element as unknown as HTMLInputElement;
}
async function input(host: Element, name: string, value: string) {
  const element = field(host, name);
  element.value = value;
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
  await nextTick();
}
test("management denies members before exposing editable data", async () => {
  const modules = await loadViews();
  assert.ok(modules.Manage, "management view must exist");
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.ok(String(url).endsWith("/hackathon/access"));
    return respond({ canManage: false });
  };
  const page = await mount("Manage", "/hackathon/manage", null);
  try {
    await flush();
    assert.match(page.host.textContent!, /没有.*管理权限/);
    assert.equal(page.host.querySelector("form"), null);
  } finally {
    page.stop();
    globalThis.fetch = original;
  }
});
test("manager edits full record with expectedVersion and resolves conflict by rereading latest", async () => {
  const modules = await loadViews();
  assert.ok(modules.Manage, "management view must exist");
  const original = globalThis.fetch;
  let latest = { ...record };
  let saved: any;
  let conflict = false;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/access")) return respond({ canManage: true });
    if (init?.method === "PUT") {
      saved = JSON.parse(String(init.body));
      assert.ok(String(url).endsWith("/projects/campus-map"));
      if (conflict) {
        latest = { ...latest, version: 8, name: "其他管理员的新名称" };
        return respond({ error: "版本冲突" }, 409);
      }
      latest = { ...latest, ...saved, version: 4 };
      delete (latest as any).expectedVersion;
      return respond(latest);
    }
    assert.ok(String(url).endsWith("/projects?manage=1"));
    return respond({ projects: [latest], canManage: true });
  };
  const page = await mount("Manage", "/hackathon/manage", null);
  try {
    await flush();
    (
      page.host.querySelector(
        "[data-edit-project]",
      ) as unknown as HTMLButtonElement
    ).click();
    await nextTick();
    assert.equal(field(page.host, "slug").disabled, true);
    await input(page.host, "name", "校园导航");
    await input(page.host, "status", "archived");
    await input(page.host, "sortOrder", "12");
    await input(page.host, "technologies", "Vue\nTypeScript");
    const addVideo = page.host.querySelector("[data-add-video]");
    assert.ok(addVideo, "administrators need to maintain project videos");
    (addVideo as unknown as HTMLButtonElement).click();
    await nextTick();
    await input(page.host, "video-title-0", "功能演示");
    await input(page.host, "video-url-0", "/api/uploads/files/demo.mp4");
    page.host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    assert.equal(saved.expectedVersion, 3);
    assert.equal(saved.status, "archived");
    assert.equal(saved.sortOrder, 12);
    assert.deepEqual(saved.technologies, ["Vue", "TypeScript"]);
    assert.equal(saved.name, "校园导航");
    assert.deepEqual(saved.videos, [{ title: "功能演示", url: "/api/uploads/files/demo.mp4" }]);
    assert.deepEqual(saved.sections, [
      { title: "项目介绍", paragraphs: ["帮助同学找到教室。"] },
    ]);
    assert.match(page.host.textContent!, /已保存/);
    conflict = true;
    await input(page.host, "name", "未提交的名称");
    page.host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    assert.equal(saved.expectedVersion, 4);
    assert.match(page.host.textContent!, /其他管理员|版本冲突/);
    assert.equal(field(page.host, "name").value, "未提交的名称");
    (
      page.host.querySelector(
        "[data-reload-latest]",
      ) as unknown as HTMLButtonElement
    ).click();
    await flush();
    assert.equal(field(page.host, "name").value, "其他管理员的新名称");
    assert.match(page.host.textContent!, /版本 8/);
  } finally {
    page.stop();
    globalThis.fetch = original;
  }
});
test("manager creates a draft using structured section and screenshot controls", async () => {
  const modules = await loadViews();
  assert.ok(modules.Manage, "management view must exist");
  const original = globalThis.fetch;
  let saved: any;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/access")) return respond({ canManage: true });
    if (init?.method === "POST") {
      saved = JSON.parse(String(init.body));
      return respond(
        { ...saved, version: 1, createdAt: "now", updatedAt: "now" },
        201,
      );
    }
    return respond({ projects: [], canManage: true });
  };
  const page = await mount("Manage", "/hackathon/manage", null);
  try {
    await flush();
    (
      page.host.querySelector(
        "[data-new-project]",
      ) as unknown as HTMLButtonElement
    ).click();
    await nextTick();
    for (const [key, value] of Object.entries({
      slug: "new-project",
      name: "新作品",
      team: "创作队",
      edition: "2026",
      category: "工具",
      summary: "真实简介",
    }))
      await input(page.host, key, value);
    (
      page.host.querySelector(
        "[data-add-section]",
      ) as unknown as HTMLButtonElement
    ).click();
    await nextTick();
    await input(page.host, "section-title-0", "介绍");
    await input(page.host, "section-paragraphs-0", "第一段\n\n第二段");
    (
      page.host.querySelector(
        "[data-add-screenshot]",
      ) as unknown as HTMLButtonElement
    ).click();
    await nextTick();
    await input(
      page.host,
      "screenshot-src-0",
      "https://example.com/screen.png",
    );
    await input(page.host, "screenshot-caption-0", "首页");
    page.host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    assert.equal(saved.status, "draft");
    assert.equal(saved.expectedVersion, undefined);
    assert.deepEqual(saved.sections, [
      { title: "介绍", paragraphs: ["第一段", "第二段"] },
    ]);
    assert.deepEqual(saved.screenshots, [
      { src: "https://example.com/screen.png", caption: "首页" },
    ]);
    assert.match(page.host.textContent!, /已保存/);
  } finally {
    page.stop();
    globalThis.fetch = original;
  }
});

test("banner stays available across organization changes without loading project data", async () => {
  const original = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return respond({ error: "作品服务暂不可用" }, 503);
  };
  const page = await mount("Banner", "/home", null);
  try {
    await flush();
    page.auth.user = {
      id: "other-user",
      name: "其他账号",
      organizationId: "other-org",
    };
    await flush();
    assert.equal(requests, 0);
    assert.equal(page.host.querySelector("[data-hackathon-banner]")?.getAttribute("href"), "/hackathon");
    assert.doesNotMatch(page.host.textContent!, /加载|不可用|校园地图|阅读助手/);
  } finally {
    page.stop();
    globalThis.fetch = original;
  }
});


test("all competitions opens the honor hall and each exhibit enters its own collection", async () => {
  const page = await mount("Gallery", "/hackathon");
  try {
    assert.ok(page.host.querySelector("[data-competition-hall]"));
    assert.equal(page.host.querySelector("h1")!.textContent, "优秀赛事作品展");
    assert.ok(page.host.querySelector('.exhibition-header img[alt="中山大学软件工程学院"]'));
    assert.equal(page.host.querySelector("aside"), null);
    assert.doesNotMatch(page.host.textContent!, /赛事荣誉陈列|让每一次探索|以创意为起点|记录探索/);
    assert.equal(page.host.querySelectorAll("[data-competition-exhibit]").length, 2);
    assert.equal(page.host.querySelectorAll("[data-project-card]").length, 0);
    const link = page.host.querySelector(".honor-visit")!;
    const target = new URL(link.getAttribute("href")!, "https://example.test");
    assert.equal(target.searchParams.get("edition"), "2026 秋季");
    await page.router.push(target.pathname + target.search);
    await nextTick();
    assert.equal(page.host.querySelector("[data-competition-hall]"), null);
    assert.equal(page.host.querySelectorAll("[data-project-card]").length, 1);
    assert.match(page.host.textContent!, /校园地图/);
    const all = page.host.querySelector(".gallery-back")!;
    await page.router.push(all.getAttribute("href")!);
    await nextTick();
    assert.equal(page.router.currentRoute.value.query.edition, undefined);
    assert.ok(page.host.querySelector("[data-competition-hall]"));
  } finally { page.stop(); }
});

test("all works remains searchable and detail links retain the works view", async () => {
  const page = await mount("Gallery", "/hackathon?view=works");
  try {
    assert.equal(page.host.querySelectorAll("[data-project-card]").length, 2);
    assert.ok(page.host.querySelector("input[type=search]"));
    const target = new URL(page.host.querySelector("[data-project-card] a")!.getAttribute("href")!, "https://example.test");
    assert.equal(target.searchParams.get("view"), "works");
  } finally { page.stop(); }
});

test("the two curated exhibits use confirmed names and link to their corresponding works", async () => {
  const data = [
    { ...projects[0], edition: '2026 中山大学“人工智能+未来商业”创意挑战赛' },
    { ...projects[1], edition: '2026 火山杯 Agent 创新赛·中大站' },
  ];
  const page = await mount("Gallery", "/hackathon", data);
  try {
    const exhibits = [...page.host.querySelectorAll("[data-competition-exhibit]")];
    assert.equal(exhibits.length, 2);
    assert.match(exhibits[0].textContent!, /AI \+ 商业创意挑战赛/);
    assert.match(exhibits[1].textContent!, /2026火山杯Agent创新大赛（中大站）/);
    assert.equal(exhibits[0].querySelector(".honor-article")!.getAttribute("href"), 'https://mp.weixin.qq.com/s/fHsWPISBZGmGFYAlptlsHA');
    assert.equal(exhibits[1].querySelector(".honor-article")!.getAttribute("href"), 'https://mp.weixin.qq.com/s/tcrJ1FxIyRiPV4FLq5Jafw');
    assert.equal(exhibits[0].querySelector("time")!.textContent, '2026 年');
    assert.equal(exhibits[0].querySelector(".honor-frame img"), null);
    assert.equal(new URL(exhibits[0].querySelector(".honor-visit")!.getAttribute("href")!, 'https://example.test').searchParams.get('edition'), data[0].edition);
  } finally { page.stop(); }
});


test("category navigation counts only the current competition and clearing filters preserves it", async () => {
  const data = [projects[0], projects[1], {
    ...projects[1], slug: "campus-ai", name: "校园AI", edition: "2026 秋季",
  }];
  const page = await mount("Gallery", "/hackathon?edition=2026%20秋季", data);
  try {
    assert.equal(page.host.querySelector(".gallery-inline-results")!.textContent!.trim(), "2 件作品");
    const buttons = [...page.host.querySelectorAll(".hackathon-categories button")];
    assert.equal(buttons[0].querySelector(".gallery-category-count")!.textContent, "2");
    const ai = buttons.find(button => button.textContent!.includes("AI 应用"))!;
    assert.equal(ai.querySelector(".gallery-category-count")!.textContent, "1");
    assert.equal(page.host.querySelector(".gallery-clear-filters"), null);
    assert.doesNotMatch(page.host.textContent!, /探索作品|件创意，等你发现/);
    assert.ok(page.host.querySelector('nav[aria-label="赛事作品导航"]'));
    await page.router.push("/hackathon?edition=2026%20秋季&q=校园AI&category=AI%20应用");
    await nextTick();
    assert.equal(page.host.querySelectorAll("[data-project-card]").length, 1);
    (page.host.querySelector(".gallery-clear-filters") as unknown as HTMLButtonElement).click();
    await new Promise(r => setTimeout(r, 20)); await nextTick();
    assert.equal(page.router.currentRoute.value.query.edition, "2026 秋季");
    assert.equal(page.router.currentRoute.value.query.q, undefined);
    assert.equal(page.router.currentRoute.value.query.category, undefined);
    assert.equal(page.host.querySelectorAll("[data-project-card]").length, 2);
  } finally { page.stop(); }
});
