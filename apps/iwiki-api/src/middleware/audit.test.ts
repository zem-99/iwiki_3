import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";

const tempDataDir = mkdtempSync(join(tmpdir(), "iwiki-audit-test-"));
process.env.IWIKI_DATA_DIR = tempDataDir;

const { db, initSchema } = await import("../db/init.js");
const { auditMiddleware, summarizeBody } = await import("./audit.js");

initSchema();

test.after(() => {
  try {
    db.close();
  } finally {
    rmSync(tempDataDir, { recursive: true, force: true });
  }
});

test("summarizeBody skips Buffer/TypedArray/ArrayBuffer without enumerating byte indices", () => {
  const buf = Buffer.alloc(1024 * 1024, 0x41);
  const started = Date.now();
  const summary = summarizeBody(buf);
  const elapsedMs = Date.now() - started;

  assert.equal(summary, `binary<${buf.byteLength}B>`);
  assert.ok(!summary.includes("0<number>"), `unexpected byte index enumeration: ${summary}`);
  assert.ok(elapsedMs < 100, `summarizeBody(Buffer) took too long: ${elapsedMs}ms`);

  const view = new Uint8Array(4096);
  assert.equal(summarizeBody(view), "binary<4096B>");

  const ab = new ArrayBuffer(2048);
  assert.equal(summarizeBody(ab), "binary<2048B>");
});

test("summarizeBody preserves field summary, secret masking, and caps huge plain objects", () => {
  const normal = summarizeBody({
    title: "测试文档",
    password: "secret-value",
    content: "hello",
    tags: ["a", "b"],
  });
  assert.equal(
    normal,
    "title=测试文档, password=<已隐藏>, content<string>, tags<array>"
  );

  const huge: Record<string, number> = {};
  for (let i = 0; i < 500; i += 1) huge[`k${i}`] = i;
  const capped = summarizeBody(huge);
  assert.ok(capped.length <= 500, `expected <= 500 chars, got ${capped.length}`);
  assert.ok(capped.includes("k0<number>"));
  assert.ok(!capped.includes("k100<number>"), "expected huge object enumeration to stop early");
});

test("auditMiddleware handles express.raw upload without enumerating Buffer bytes", async () => {
  const app = express();
  app.use("/api", auditMiddleware);
  app.post(
    "/api/uploads/file",
    express.raw({ type: () => true, limit: "10mb" }),
    (_req, res) => {
      res.status(201).json({ ok: true });
    }
  );

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    const payload = Buffer.alloc(512 * 1024, 0x25);
    const res = await fetch(`http://127.0.0.1:${port}/api/uploads/file`, {
      method: "POST",
      headers: { "Content-Type": "application/pdf" },
      body: payload,
    });
    assert.equal(res.status, 201);

    await new Promise((r) => setTimeout(r, 30));
    const row = db
      .prepare("SELECT action, path, status, detail FROM audit_logs ORDER BY created_at DESC LIMIT 1")
      .get() as { action: string; path: string; status: number; detail: string } | undefined;

    assert.ok(row, "expected audit_logs row to be inserted");
    assert.equal(row.action, "上传文件");
    assert.equal(row.path, "/api/uploads/file");
    assert.equal(row.status, 201);
    assert.equal(row.detail, `binary<${payload.byteLength}B>`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
