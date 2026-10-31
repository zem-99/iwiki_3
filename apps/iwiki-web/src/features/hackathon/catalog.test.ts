import assert from "node:assert/strict";
import { test } from "node:test";
import type { HackathonProject } from "./catalog";

const catalog = await import("./catalog").catch(() => null);
const projects: HackathonProject[] = [
  {
    slug: "campus-map",
    name: "校园地图",
    summary: "查找教室",
    team: "向北队",
    edition: "2026 秋季",
    category: "校园工具",
    technologies: ["Vue"],
    sections: [],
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

test("search matches team and technology regardless of case and combines filters", () => {
  assert.ok(catalog, "hackathon catalog implementation must exist");
  assert.deepEqual(
    catalog.filterProjects(projects, { q: " PYTHON " }).map((p) => p.slug),
    ["reading"],
  );
  assert.deepEqual(
    catalog
      .filterProjects(projects, {
        q: "向北",
        edition: "2026 秋季",
        category: "校园工具",
      })
      .map((p) => p.slug),
    ["campus-map"],
  );
  assert.deepEqual(
    catalog.filterProjects(projects, { q: "向北", edition: "2025 秋季" }),
    [],
  );
  assert.equal(projects[0].slug, "campus-map");
});

test("links allow https and internal app routes but reject executable and protocol-relative URLs", () => {
  assert.ok(catalog, "hackathon catalog implementation must exist");
  for (const value of [
    "javascript:alert(1)",
    "data:text/html,hi",
    "//evil.example",
    "/\\evil.example",
    "http://example.com",
    "",
    " https://example.com\n",
  ]) {
    assert.equal(catalog.safeLink(value), undefined, value);
  }
  assert.equal(
    catalog.safeLink("https://example.com/demo"),
    "https://example.com/demo",
  );
  assert.equal(
    catalog.safeLink("/space/example/page/notes"),
    "/space/example/page/notes",
  );
});

test("catalog validation rejects duplicate slugs, empty names and unsafe links before publication", () => {
  assert.ok(catalog, "hackathon catalog implementation must exist");
  assert.throws(
    () => catalog.validateProjects([projects[0], projects[0]]),
    /slug/,
  );
  assert.throws(
    () => catalog.validateProjects([{ ...projects[0], name: " " }]),
    /name/,
  );
  assert.throws(
    () =>
      catalog.validateProjects([
        { ...projects[0], demoUrl: "javascript:alert(1)" },
      ]),
    /demoUrl/,
  );
  assert.doesNotThrow(() => catalog.validateProjects(projects));
  assert.doesNotThrow(() => catalog.validateProjects([]));
});

test("video entries reject unsafe destinations, missing captions and oversized collections", () => {
  assert.ok(catalog);
  for (const videos of [
    [{ title: "演示", url: "javascript:alert(1)" }],
    [{ title: "", url: "https://example.com/demo.mp4" }],
    Array(11).fill({ title: "演示", url: "https://example.com/demo.mp4" }),
  ]) assert.throws(() => catalog.validateProjects([{ ...projects[0], videos }]));
});
