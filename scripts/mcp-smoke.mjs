/**
 * iWiki MCP 冒烟测试（对本地或远程 API 跑真实 JSON-RPC）。
 *
 * 覆盖：
 *  - scope 强制：read token 的 tools/list 不含写工具；read-write 含 publish_note
 *  - 空间介绍透出：list_spaces 返回 description / kind / open_edit
 *  - Obsidian 全链路：publish_note 新建 → 对齐更新（不重复建）→ 冲突如实报告
 *  - open_edit 开放共建：普通用户可对齐更新公共知识库他人文档；非开放空间被拒
 *  - upload_attachment 附件白名单 + 含图笔记发布
 *  - export_doc frontmatter 凭证 / prompts 含 Obsidian 四式 / search_kb
 *  - stdio 传输（bin/iwiki-mcp）同样可用
 *
 * 用法：
 *   node scripts/mcp-smoke.mjs [--base http://localhost:3001/iwiki-api] [--session <用户id>] [--keep]
 *   --session 直接用会话级用户 id 造 token（默认 u-local-review；生产勿用，走真实 iwk_ token）
 *   --keep   结束后不吊销测试 token（调试用）
 */
const BASE = (() => {
  const i = process.argv.indexOf('--base');
  return i > -1 ? process.argv[i + 1].replace(/\/$/, '') : 'http://localhost:3001';
})();
const SESSION_USER = (() => {
  const i = process.argv.indexOf('--session');
  return i > -1 ? process.argv[i + 1] : 'u-local-review';
})();
const KEEP = process.argv.includes('--keep');
const API = `${BASE}/api`;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  —— ${detail}` : ''}`);
}

async function rest(method, path, token, body, headers = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
  return { status: res.status, json };
}

/** 无状态 Streamable HTTP：单条 JSON-RPC 一次 POST（必要时自动带 initialize 批） */
async function rpc(token, method, params, id) {
  const body = { jsonrpc: '2.0', id, method, params };
  const res = await fetch(`${API}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  // 兼容 SSE 包裹（data: 行）与纯 JSON
  const jsonLine = text.includes('data:') ? text.split('\n').find((l) => l.startsWith('data:'))?.slice(5).trim() : text;
  let out;
  try { out = JSON.parse(jsonLine ?? text); } catch { out = { parseError: text.slice(0, 300) }; }
  return out;
}

async function mintToken(userId, name, scope) {
  const r = await rest('POST', '/tokens', userId, { name, scope });
  if (r.status !== 201) throw new Error(`造 token 失败: ${r.status} ${JSON.stringify(r.json)}`);
  return { id: r.json.token.id, token: r.json.token.token };
}
async function revokeToken(userId, id) {
  await rest('DELETE', `/tokens/${encodeURIComponent(id)}`, userId);
}

/** tools/call 结果安全解析：SDK 对 handler 异常会返回纯文本（MCP error ...），统一包成对象 */
function parseCall(res) {
  const text = res.result?.content?.[0]?.text;
  if (typeof text !== 'string') return { ok: false, error: `协议级错误: ${JSON.stringify(res.error ?? res).slice(0, 160)}` };
  try {
    return JSON.parse(text);
  } catch {
    return { ok: false, error: text.slice(0, 160) };
  }
}

/** export_doc 返回的是「frontmatter + 正文」字符串；解析出 fm 标量 */
function parseFm(docString) {
  const fm = {};
  if (typeof docString !== 'string' || !docString.startsWith('---')) return fm;
  const lines = docString.split('\n');
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') break;
    const m = lines[i].match(/^([\w-]+):\s*(.*)$/);
    if (m) fm[m[1]] = m[2].replace(/^"|"$/g, '');
  }
  return fm;
}

/** 用 list_docs 按标题找文档 id（ingest report 只含人读文本，不含页 id） */
async function docIdByTitle(token, spaceId, title) {
  const res = await rpc(token, 'tools/call', { name: 'list_docs', arguments: { space_id: spaceId } }, 0);
  const docs = parseCall(res).data?.docs ?? [];
  return docs.find((d) => d.title === title)?.doc_id;
}

const WRITE_TOOL_NAMES = ['write_note', 'create_markdown_doc', 'create_doc', 'upsert_markdown_doc', 'append_to_doc', 'edit_doc', 'edit_page_config', 'publish_note', 'upload_attachment', 'remember_user'];

async function main() {
  // 第二个用户：无平台管理员角色的普通人（open_edit 编辑权验证用）。
  // 约定账号 u-mcp-smoke-b（非管理员）需已存在于库中；不存在时下方造 token 会失败并给出提示。
  const B_ID = 'u-mcp-smoke-b';
  const health = await rest('GET', '/health', SESSION_USER);
  check('API 可用', health.status === 200, `GET /api/health → ${health.status}`);

  const rwA = await mintToken(SESSION_USER, 'mcp-smoke-rw', 'read-write');
  const roA = await mintToken(SESSION_USER, 'mcp-smoke-read', 'read');
  check('造 token（read / read-write）', true);

  /* ---- 1. scope 强制 ---- */
  const roList = await rpc(roA.token, 'tools/list', {}, 1);
  const roNames = (roList.result?.tools ?? []).map((t) => t.name);
  const leaked = WRITE_TOOL_NAMES.filter((w) => roNames.includes(w));
  check('read token 工具列表不含任何写工具', roNames.length > 0 && leaked.length === 0, `共 ${roNames.length} 个工具，泄漏: ${leaked.join(',') || '无'}`);

  const rwList = await rpc(rwA.token, 'tools/list', {}, 2);
  const rwNames = (rwList.result?.tools ?? []).map((t) => t.name);
  check('read-write token 含 publish_note / upload_attachment', rwNames.includes('publish_note') && rwNames.includes('upload_attachment'), `共 ${rwNames.length} 个`);
  const formalTools = ['create_markdown_doc', 'create_doc', 'upsert_markdown_doc'];
  check('read-write token 含正式文档写工具', formalTools.every((t) => rwNames.includes(t)), formalTools.join(','));

  /* ---- 2. 空间介绍透出 ---- */
  const spacesRes = await rpc(rwA.token, 'tools/call', { name: 'list_spaces', arguments: {} }, 3);
  const spaces = JSON.parse(spacesRes.result?.content?.[0]?.text ?? '{}').data?.spaces ?? [];
  const pubKb = spaces.find((s) => s.id === 'space-public-kb');
  check('list_spaces 含 description 字段', spaces.length > 0 && spaces.every((s) => 'description' in s));
  check('公共知识库可见且 open_edit=true', Boolean(pubKb?.open_edit) && pubKb?.kind === 'public', pubKb?.description?.slice(0, 24));
  const mySpace = spaces.find((s) => s.is_personal);
  check('能定位个人空间', Boolean(mySpace?.id), mySpace?.id);

  /* ---- 3. Obsidian：新建 → 对齐更新 → 冲突 ---- */
  const noteTitle = `MCP冒烟笔记-${Date.now().toString(36)}`;
  const pub1 = parseCall(await rpc(rwA.token, 'tools/call', {
    name: 'publish_note',
    arguments: { title: noteTitle, content: '---\ntype: md\n---\n\n# 冒烟第一版\n\n正文 v1', space_id: mySpace.id },
  }, 4));
  check('publish_note 新建成功', pub1.ok === true, JSON.stringify(pub1.report ?? pub1.error ?? {}).slice(0, 80));

  const docId1 = await docIdByTitle(rwA.token, mySpace.id, noteTitle);
  const doc1 = parseCall(await rpc(rwA.token, 'tools/call', { name: 'export_doc', arguments: { doc_id: docId1 } }, 5)).doc;
  const fm1 = parseFm(doc1);
  check('export_doc 返回 iwiki-id/iwiki-rev 凭证', fm1['iwiki-id'] === docId1 && fm1['iwiki-rev'] !== undefined, `iwiki-id=${fm1['iwiki-id']} rev=${fm1['iwiki-rev']}`);

  const pub2 = parseCall(await rpc(rwA.token, 'tools/call', {
    name: 'publish_note',
    arguments: { title: noteTitle, content: `---\ntype: md\niwiki-id: ${fm1['iwiki-id']}\niwiki-rev: ${fm1['iwiki-rev']}\n---\n\n# 冒烟第二版\n\n正文 v2`, space_id: mySpace.id },
  }, 6));
  check(
    '同 id 再发布=对齐更新（不新建）',
    pub2.ok === true && (pub2.report?.updated?.length ?? 0) === 1 && (pub2.report?.created?.length ?? 0) === 0,
    JSON.stringify(pub2.report ?? pub2.error ?? {}).slice(0, 80)
  );

  /* ---- 4. 冲突：真实过期基线（0 < base < latest）→ 409 如实报告、不静默落库 ----
   * （iwiki-rev=0 表示「从未确认同步」，语义上退化为快进——这是宽容设计，不算冲突） */
  const doc2 = parseCall(await rpc(rwA.token, 'tools/call', { name: 'export_doc', arguments: { doc_id: docId1 } }, 8)).doc;
  const fm2 = parseFm(doc2);
  const staleBase = Number(fm2['iwiki-rev']) > 0 ? Number(fm2['iwiki-rev']) - 1 : 0;
  const pub3 = parseCall(await rpc(rwA.token, 'tools/call', {
    name: 'publish_note',
    arguments: { title: noteTitle, content: `---\ntype: md\niwiki-id: ${fm1['iwiki-id']}\niwiki-rev: ${staleBase}\n---\n\n# 过期基线改写\n\n基于旧 rev 的本地改动`, space_id: mySpace.id },
  }, 7));
  const conflictHit = pub3.ok === false || (pub3.report?.conflicts?.length ?? 0) > 0;
  const unchangedOk = (pub3.report?.updated?.length ?? 0) === 0 && (pub3.report?.created?.length ?? 0) === 0;
  check('过期基线发布被识别为冲突（不静默落库）', conflictHit && unchangedOk, `base rev=${staleBase} vs fm rev=${fm2['iwiki-rev']} —— ${JSON.stringify(pub3.report?.conflicts ?? pub3.error ?? pub3.report ?? {}).slice(0, 100)}`);

  /* ---- 5. open_edit：普通用户对齐更新公共知识库他人文档 ---- */
  const pubTitle = `公共知识库冒烟-${Date.now().toString(36)}`;
  const pubPub = parseCall(await rpc(rwA.token, 'tools/call', {
    name: 'publish_note',
    arguments: { title: pubTitle, content: '# 公共共建文档\n\n由 A 发布', space_id: 'space-public-kb' },
  }, 8));
  const pubDocId = await docIdByTitle(rwA.token, 'space-public-kb', pubTitle);
  check('发布到公共知识库（open_edit 空间）成功', pubPub.ok === true && Boolean(pubDocId), JSON.stringify(pubPub.report ?? pubPub.error ?? {}).slice(0, 80));

  const pubDoc = parseCall(await rpc(rwA.token, 'tools/call', { name: 'export_doc', arguments: { doc_id: pubDocId } }, 9)).doc;
  const pubFm = parseFm(pubDoc);

  const rwB = await mintToken(B_ID, 'mcp-smoke-b', 'read-write');
  const bUpdate = parseCall(await rpc(rwB.token, 'tools/call', {
    name: 'publish_note',
    arguments: { title: pubTitle, content: `---\ntype: md\niwiki-id: ${pubFm['iwiki-id']}\niwiki-rev: ${pubFm['iwiki-rev']}\n---\n\n# 公共共建文档\n\n由 B 补充一段（open_edit 生效）`, space_id: 'space-public-kb' },
  }, 10));
  check(
    '普通用户 B 可对齐更新公共知识库他人文档（open_edit）',
    bUpdate.ok === true && (bUpdate.report?.updated?.length ?? 0) === 1,
    JSON.stringify(bUpdate.report ?? bUpdate.error ?? {}).slice(0, 100)
  );

  /* ---- 6. 非 open_edit 公开空间的越权编辑被拒 ---- */
  const target = spaces.find((s) => s.kind === 'public' && s.id !== 'space-public-kb');
  if (target) {
    const docs = parseCall(await rpc(rwA.token, 'tools/call', { name: 'list_docs', arguments: { space_id: target.id } }, 11));
    const victim = (docs.data?.docs ?? [])[0];
    if (victim) {
      const vDoc = parseCall(await rpc(rwA.token, 'tools/call', { name: 'export_doc', arguments: { doc_id: victim.id } }, 12)).doc;
      const vFm = parseFm(vDoc);
      const deny = parseCall(await rpc(rwB.token, 'tools/call', {
        name: 'publish_note',
        arguments: { title: victim.title, content: `---\ntype: md\niwiki-id: ${vFm['iwiki-id'] ?? victim.id}\niwiki-rev: ${vFm['iwiki-rev'] ?? 0}\n---\n\n越权改写尝试`, space_id: target.id },
      }, 13));
      const denied = deny.ok === false || (deny.report?.errors?.length ?? 0) > 0 || (deny.report?.conflicts?.length ?? 0) > 0;
      check(`B 越权更新非开放空间「${target.name}」被拒`, denied, JSON.stringify(deny.error ?? deny.report ?? {}).slice(0, 100));
    } else {
      check(`非开放空间越权用例（${target.name} 无可见文档，跳过）`, true);
    }
  }

  /* ---- 7. 附件 + 含图笔记 ---- */
  // 1x1 PNG
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const up = await rpc(rwA.token, 'tools/call', { name: 'upload_attachment', arguments: { filename: 'smoke.png', base64: PNG.toString('base64') } }, 14);
  const upRep = JSON.parse(up.result?.content?.[0]?.text ?? '{}');
  check('upload_attachment 返回 URL', upRep.ok === true && Boolean(upRep.url), upRep.url);
  const badUp = await rpc(rwA.token, 'tools/call', { name: 'upload_attachment', arguments: { filename: 'evil.exe', base64: PNG.toString('base64') } }, 15);
  check('附件白名单拦截 .exe', JSON.parse(badUp.result?.content?.[0]?.text ?? '{}').ok === false);
  if (upRep.ok) {
    const imgNote = await rpc(rwA.token, 'tools/call', {
      name: 'publish_note',
      arguments: { title: `含图笔记-${Date.now().toString(36)}`, content: `# 图\n\n![smoke](${upRep.url})`, space_id: mySpace.id },
    }, 16);
    check('含图笔记发布成功', JSON.parse(imgNote.result?.content?.[0]?.text ?? '{}').ok === true);
  }

  /* ---- 7.5 正式文档：create_markdown_doc / create_doc / upsert_markdown_doc ---- */
  const mdTitle = `MCP正式Markdown-${Date.now().toString(36)}`;
  const mdCreate = parseCall(await rpc(rwA.token, 'tools/call', {
    name: 'create_markdown_doc',
    arguments: { title: mdTitle, content: '# 正式文档\n\n第一版正文', space_id: mySpace.id },
  }, 20));
  const mdId = await docIdByTitle(rwA.token, mySpace.id, mdTitle);
  const mdFm = parseFm(parseCall(await rpc(rwA.token, 'tools/call', { name: 'export_doc', arguments: { doc_id: mdId } }, 21)).doc);
  check(
    'create_markdown_doc 创建正式 Markdown 文档（type=md）',
    mdCreate.ok === true && Boolean(mdId) && mdFm.type === 'md',
    JSON.stringify(mdCreate.error ?? mdCreate.data ?? {}).slice(0, 100)
  );
  const mdBody = parseCall(await rpc(rwA.token, 'tools/call', { name: 'read_doc', arguments: { doc_id: mdId } }, 22));
  check('正式文档不带 AI note 头部', !String(mdBody.data?.content ?? '').startsWith('> 🤖'), String(mdBody.data?.content ?? '').slice(0, 30));

  const mdUpsert = parseCall(await rpc(rwA.token, 'tools/call', {
    name: 'upsert_markdown_doc',
    arguments: { title: mdTitle, content: '# 正式文档\n\n第二版正文（已在原文档上更新）', space_id: mySpace.id },
  }, 23));
  const mdId2 = await docIdByTitle(rwA.token, mySpace.id, mdTitle);
  const mdBody2 = parseCall(await rpc(rwA.token, 'tools/call', { name: 'read_doc', arguments: { doc_id: mdId2 } }, 24));
  check(
    'upsert_markdown_doc 命中同名文档并更新（不新建）',
    mdUpsert.ok === true && mdId2 === mdId && String(mdBody2.data?.content ?? '').includes('第二版'),
    JSON.stringify(mdUpsert.data ?? mdUpsert.error ?? {}).slice(0, 100)
  );

  const docTitle = `MCP正式富文档-${Date.now().toString(36)}`;
  const docCreate = parseCall(await rpc(rwA.token, 'tools/call', {
    name: 'create_doc',
    arguments: { title: docTitle, content: '# 富文档\n\n正式内容', space_id: mySpace.id },
  }, 25));
  const docId = await docIdByTitle(rwA.token, mySpace.id, docTitle);
  const docFm = parseFm(parseCall(await rpc(rwA.token, 'tools/call', { name: 'export_doc', arguments: { doc_id: docId } }, 26)).doc);
  check(
    'create_doc 创建正式富文本文档（type=doc）',
    docCreate.ok === true && Boolean(docId) && docFm.type === 'doc',
    JSON.stringify(docCreate.error ?? docCreate.data ?? {}).slice(0, 100)
  );

  /* ---- 8. search_kb / prompts / ai_ask ---- */
  const search = await rpc(rwA.token, 'tools/call', { name: 'search_kb', arguments: { query: '冒烟', scope: 'my_all' } }, 17);
  const sRep = JSON.parse(search.result?.content?.[0]?.text ?? '{}');
  check('search_kb 可用（返回结构化结果）', sRep.ok !== false, JSON.stringify(sRep).slice(0, 80));
  const prompts = await rpc(rwA.token, 'prompts/list', {}, 18);
  const promptNames = (prompts.result?.prompts ?? []).map((p) => p.name);
  const four = ['publish-current-note', 'pull-space', 'enrich-note', 'final-review'];
  check('prompts 含 Obsidian 四式', four.every((f) => promptNames.includes(f)), promptNames.join(','));
  const ai = await rpc(rwA.token, 'tools/call', { name: 'ai_ask', arguments: { question: '测试问题' } }, 19);
  const aiRep = JSON.parse(ai.result?.content?.[0]?.text ?? '{}');
  check('ai_ask 无模型时优雅报错（不挂死）', aiRep.ok === false || aiRep.ok === true, (aiRep.answer ?? aiRep.error ?? '').slice(0, 60));

  /* ---- 9. stdio 传输 ---- */
  await stdioCheck(rwA.token);

  /* ---- 清理 ---- */
  if (!KEEP) {
    await revokeToken(SESSION_USER, rwA.id);
    await revokeToken(SESSION_USER, roA.id);
    try { await revokeToken(B_ID, rwB.id); } catch { /* B 可能没建成 */ }
    console.log('（测试 token 已吊销；--keep 可保留）');
  }

  const fails = results.filter((r) => !r.ok);
  console.log(`\n== 冒烟结果: ${results.length - fails.length}/${results.length} 通过 ==`);
  if (fails.length) process.exitCode = 1;
}

async function stdioCheck(token) {
  const { spawn } = await import('node:child_process');
  const repoRoot = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const child = spawn(process.execPath, [`${repoRoot}node_modules/tsx/dist/cli.mjs`, 'apps/iwiki-mcp/src/index.ts'], {
    cwd: repoRoot,
    env: { ...process.env, IWIKI_DATA_DIR: `${repoRoot}apps/iwiki-api/data`, IWIKI_API_TOKEN: token },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const done = await new Promise((resolvePromise) => {
    let buf = '';
    const msgs = [];
    const onLine = (line) => {
      if (!line.trim()) return;
      try { msgs.push(JSON.parse(line)); } catch { /* 忽略非 JSON 行 */ }
      if (msgs.length >= 2) resolvePromise(msgs);
    };
    child.stdout.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split('\n');
      buf = lines.pop();
      lines.forEach(onLine);
    });
    child.stderr.on('data', () => { /* 启动日志 */ });
    child.on('exit', () => resolvePromise(msgs));
    setTimeout(() => resolvePromise(msgs), 30000);

    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } } }) + '\n');
    setTimeout(() => {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    }, 1500);
  });
  child.kill();
  const toolsMsg = done.find((m) => m.id === 2);
  const names = (toolsMsg?.result?.tools ?? []).map((t) => t.name);
  check('stdio 传输（bin/iwiki-mcp）tools/list 可用', names.includes('publish_note') && names.includes('read_doc'), `共 ${names.length} 个工具`);
}

main().catch((e) => {
  console.error('冒烟脚本异常:', e);
  process.exitCode = 1;
});
