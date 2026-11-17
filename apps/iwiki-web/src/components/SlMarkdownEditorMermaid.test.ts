import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { build } from "esbuild";
import { Window } from "happy-dom";

const dom = new Window({ url: "https://iwiki.ssemarket.cn/space/s1/page/p1" });
for (const name of [
  "window",
  "document",
  "localStorage",
  "Node",
  "Document",
  "Element",
  "HTMLElement",
  "SVGElement",
  "Event",
  "MouseEvent",
  "KeyboardEvent",
  "location",
  "navigator",
  "history",
  "getSelection",
] as const) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: name === "window" ? dom : dom[name as keyof Window],
  });
}

const { createApp, nextTick } = await import("vue");
const { compileScript, parse } = await import("@vue/compiler-sfc");

const uiSrc = resolve(process.cwd(), "packages/sse-ui/src");

const {
  defaultCodeBlockMarkdown,
  editableHtmlToMarkdown,
  markdownToEditableHtml,
} = await import(resolve(uiSrc, "markdown/md-html.ts"));
const { handleCodeCopyClick } = await import(resolve(uiSrc, "utils/code-copy.ts"));
const { highlightGlossaryHtml } = await import(resolve(uiSrc, "markdown/glossary-highlight.ts"));
const require = createRequire(import.meta.url);

const SAMPLE_MERMAID = [
  "flowchart TD",
  "  A[用户启动 / 命令] --> B{操作类型}",
  "  B -->|新建| C[create_chat<br/>分配 cN / aN]",
  "  C --> D[写入 JSON]",
].join("\n");

test("markdownToEditableHtml renders ```mermaid as .sl-md-diagram without codeblock gutter and round-trips losslessly", () => {
  const md = `前文段落。\n\n\`\`\`mermaid\n${SAMPLE_MERMAID}\n\`\`\`\n\n后文段落。\n`;
  const html = markdownToEditableHtml(md);

  const host = document.createElement("div");
  host.innerHTML = html;

  const diagram = host.querySelector("figure.sl-md-diagram.sl-md-mermaid-block");
  assert.ok(diagram, `expected .sl-md-diagram.sl-md-mermaid-block, got: ${html}`);
  assert.equal(host.querySelector(".sl-md-codeblock"), null, "mermaid fence must not render as .sl-md-codeblock");
  assert.equal(host.querySelector(".sl-md-codeblock__gutter"), null, "mermaid fence must not render line-number gutter");
  assert.ok(diagram.querySelector(".sl-mermaid"), "expected .sl-mermaid SVG mount container");
  assert.equal(diagram.classList.contains("is-editing"), false);

  const roundTrip = editableHtmlToMarkdown(host as unknown as HTMLElement);
  assert.equal(roundTrip, md);
});

test("empty ```mermaid fence enters editing mode and preserves empty round-trip", () => {
  const html = markdownToEditableHtml(defaultCodeBlockMarkdown("mermaid"));
  const host = document.createElement("div");
  host.innerHTML = html;

  const diagram = host.querySelector("figure.sl-md-diagram.sl-md-mermaid-block");
  assert.ok(diagram, "expected mermaid block for empty fence");
  assert.equal(diagram.classList.contains("is-editing"), true);
  const pre = diagram.querySelector("pre");
  assert.ok(pre && pre.getAttribute("contenteditable") === "true");
  assert.equal(editableHtmlToMarkdown(host as unknown as HTMLElement), "```mermaid\n\n```\n");
});

test("code-copy and glossary-highlight handle .sl-md-diagram cleanly", async () => {
  const html = markdownToEditableHtml(`\`\`\`mermaid\n${SAMPLE_MERMAID}\n\`\`\`\n`);
  const highlighted = highlightGlossaryHtml(html, [
    { id: "g1", term: "mermaid", definition: "图表" },
    { id: "g2", term: "flowchart", definition: "流程图" },
    { id: "g3", term: "流程图", definition: "流程图" },
  ]);
  assert.equal(highlighted.includes("iwiki-glossary"), false, "glossary must skip inside .sl-md-diagram");

  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.appendChild(host);
  let copiedText = "";
  Object.defineProperty(globalThis.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        copiedText = text;
      },
    },
  });
  Object.defineProperty(dom, "isSecureContext", { configurable: true, value: true });

  try {
    const copyBtn = host.querySelector(".sl-md-copy[data-copy-code]");
    assert.ok(copyBtn, "expected copy button inside .sl-md-diagram");
    const handled = await handleCodeCopyClick(copyBtn);
    assert.equal(handled, true);
    assert.equal(copiedText, SAMPLE_MERMAID);
  } finally {
    host.remove();
  }
});

test("SlMarkdownEditor mounts mermaid SVG preview and toggles source editing", async () => {
  const renderedSources: string[] = [];
  const bundle = await build({
    stdin: {
      contents: `export { default } from ${JSON.stringify(resolve(uiSrc, "components/SlMarkdownEditor.vue"))};`,
      resolveDir: resolve(uiSrc, "components"),
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    plugins: [
      {
        name: "mock-vue-and-mermaid",
        setup(b) {
          b.onResolve({ filter: /^vue$/ }, (a) => ({ path: pathToFileURL(require.resolve(a.path)).href, external: true }));
          b.onResolve({ filter: /^mermaid$/ }, () => ({ path: "mermaid", namespace: "mock-mermaid" }));
          b.onLoad({ filter: /.*/, namespace: "mock-mermaid" }, () => ({
            contents: [
              "export default {",
              "  initialize() {},",
              "  async render(id, text) {",
              "    globalThis.__mermaidCalls.push(text);",
              "    return { svg: \"<svg data-mock-mermaid=\\\"1\\\"><text>\" + id + \"</text></svg>\" };",
              "  }",
              "};",
            ].join("\n"),
            loader: "js",
          }));
          b.onLoad({ filter: /\.vue$/, }, (args) => {
            const { descriptor } = parse(readFileSync(args.path, "utf8"), { filename: args.path });
            const compiled = compileScript(descriptor, { id: args.path, inlineTemplate: true });
            return { contents: compiled.content, loader: "ts", resolveDir: dirname(args.path) };
          });
          b.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
        },
      },
    ],
  });

  (globalThis as Record<string, unknown>).__mermaidCalls = renderedSources;
  const mod = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0]!.text).toString("base64"));
  const SlMarkdownEditor = mod.default;

  const container = document.createElement("div");
  document.body.appendChild(container);
  let latestMd = `\`\`\`mermaid\n${SAMPLE_MERMAID}\n\`\`\`\n`;

  const app = createApp(SlMarkdownEditor, {
    modelValue: latestMd,
    "onUpdate:modelValue": (v: string) => {
      latestMd = v;
    },
  });
  app.mount(container);

  try {
    await nextTick();
    await new Promise((r) => setTimeout(r, 150));

    const diagram = container.querySelector("figure.sl-md-diagram.sl-md-mermaid-block") as HTMLElement | null;
    assert.ok(diagram, "expected rendered mermaid figure inside SlMarkdownEditor");
    const svg = diagram.querySelector(".sl-mermaid svg[data-mock-mermaid]");
    assert.ok(svg, "expected mermaid.render SVG inside .sl-mermaid");
    assert.ok(renderedSources.length >= 1, "expected mermaid.render to be called");

    const toggleBtn = diagram.querySelector("[data-mermaid-toggle]") as HTMLButtonElement | null;
    assert.ok(toggleBtn, "expected source toggle button");
    toggleBtn.click();
    await nextTick();
    assert.equal(diagram.classList.contains("is-editing"), true);

    const codeEl = diagram.querySelector("pre code") as HTMLElement;
    codeEl.textContent = "flowchart LR\n  X[开始] --> Y[结束]";
    toggleBtn.click();
    await nextTick();
    await new Promise((r) => setTimeout(r, 150));

    assert.equal(diagram.classList.contains("is-editing"), false);
    assert.ok(latestMd.includes("X[开始] --> Y[结束]"), `expected updated markdown, got: ${latestMd}`);
    assert.ok(
      renderedSources.some((s) => s.includes("X[开始]")),
      "expected mermaid.render to re-run after editing source"
    );
  } finally {
    app.unmount();
    container.remove();
  }
});
