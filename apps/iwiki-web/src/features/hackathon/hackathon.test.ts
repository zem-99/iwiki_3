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
] as const) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: name === "window" ? dom : dom[name as keyof Window],
  });
}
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
        "export {default as Gallery} from './HackathonGalleryView.vue'; export {default as Project} from './HackathonProjectView.vue'; export {default as Banner} from './HackathonBanner.vue'",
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
          builder.onResolve({ filter: /^(vue|vue-router)$/ }, (args) => ({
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
async function mount(view: string, path: string, data = projects) {
  const modules = await loadViews();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/home", name: "home", component: { render: () => null } },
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
  const app = createApp(modules[view], { projects: data });
  app.use(router);
  app.mount(host);
  await nextTick();
  return {
    host,
    router,
    stop() {
      app.unmount();
      host.remove();
    },
  };
}

test("banner links to gallery and the real featured project without nested links", async () => {
  const page = await mount("Banner", "/home");
  try {
    assert.equal(
      page.host.querySelector("[data-hackathon-banner]")?.getAttribute("href"),
      "/hackathon",
    );
    assert.equal(
      page.host.querySelector("[data-featured-project]")?.getAttribute("href"),
      "/hackathon/campus-map",
    );
    assert.equal(page.host.querySelector("a a"), null);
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
    assert.equal(page.host.querySelectorAll("[data-project-card]").length, 2);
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

test("detail exposes only available actions, uses internal router links and updates when slug changes", async () => {
  const page = await mount("Project", "/hackathon/campus-map?q=地图");
  try {
    assert.equal(
      page.host.querySelector("[data-gallery-back]")?.getAttribute("href"),
      "/hackathon?q=%E5%9C%B0%E5%9B%BE",
    );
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
    assert.equal(
      page.host.querySelector("[data-gallery-back]")?.getAttribute("href"),
      "/hackathon",
    );
  } finally {
    page.stop();
  }
});
