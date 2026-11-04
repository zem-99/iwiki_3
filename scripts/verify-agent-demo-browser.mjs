import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire('/root/SSE_Market/iWiki/browser-e2e/driver.mjs');
const { chromium } = require('playwright-core');
const output = '/tmp/iwiki-agent-demo-e2e'; mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox','--disable-dev-shm-usage','--lang=zh-CN'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
const page = await context.newPage(); const errors = []; const requests = []; let watchNetwork = false;
page.on('pageerror', e => errors.push(e.message));
page.on('request', r => { if (watchNetwork && /\/iwiki-api\/|\/api\//.test(r.url())) requests.push(new URL(r.url()).pathname); });
const results = [];
const passed = name => { results.push(name); console.log('PASS ' + name); };
async function done() { await page.locator('.aw-run-strip').waitFor({ state: 'hidden', timeout: 30000 }); await page.locator('.aw-answer-foot').last().waitFor(); }
async function reset() { await page.getByRole('button', { name: '清空当前会话', exact: true }).click(); }
async function fill(text) { await page.getByRole('textbox', { name: '向 Agent 提问' }).fill(text); await page.getByRole('button', { name: '发送消息', exact: true }).click(); }
try {
  await page.goto('https://test.iwiki.ssemarket.cn/login?demo=agents', { waitUntil: 'networkidle', timeout: 60000 });
  await page.locator('.aw').waitFor(); watchNetwork = true;
  assert.equal(await page.locator('.aw-agent-card').count(), 4);
  assert.equal(await page.locator('.aw-mode-switch button.active').innerText(), '多 Agent 协作');
  await page.screenshot({ path: output + '/welcome.png', fullPage: true }); passed('默认弹窗、四个 Agent、桌面三栏');
  await page.locator('.aw-scenario').nth(0).click();
  await page.waitForTimeout(2400); await page.screenshot({ path: output + '/running.png' });
  assert.equal(await page.locator('.aw-graph-node.is-searching').count(), 3);
  assert.equal(await page.locator('.aw-graph-node.is-unused').count(), 1);
  await done(); assert.match(await page.locator('.aw-answer').innerText(), /你的 AI 科研入门路线/);
  assert.equal(await page.locator('.aw-result').count(), 4); passed('三个领域并行、未调用节点、结构化报告、流式完成');
  await page.screenshot({ path: output + '/completed.png' });
  await page.locator('.aw-preview-button').first().click(); await page.locator('.aw-preview').waitFor();
  assert.match(await page.locator('.aw-preview-notice').innerText(), /Demo 跳转占位/);
  await page.keyboard.press('Escape'); assert.equal(await page.locator('.aw-preview').count(), 0);
  assert.equal(await page.locator('.aw').count(), 1);
  await page.locator('.aw-source').first().click(); assert.equal(await page.locator('.aw-detail').count(), 1); passed('资料预览、Esc 分层关闭、来源 Agent 详情');
  await page.getByRole('button', { name: '单 Agent 模式', exact: true }).click();
  assert.equal(await page.locator('.aw-message-user').count(), 1); assert.equal(await page.locator('.aw-graph').count(), 0);
  await reset(); assert.equal(await page.getByRole('button', { name: '发送消息', exact: true }).isDisabled(), true);
  for (let i=0; i<4; i++) { await page.locator('.aw-agent-card').nth(i).click(); assert.equal(await page.locator('.aw-agent-card.selected').count(), 1); }
  await fill('帮我找数据结构的历年真题。'); await done();
  assert.match(await page.locator('.aw-answer').innerText(), /多 Agent 协作/); assert.equal(await page.locator('.aw-thinking-tasks').count(), 0); passed('切换保留消息、四个单 Agent、超范围不调用');
  await reset(); await page.locator('.aw-agent-card').nth(0).click(); await fill('帮我找数据结构的历年真题。'); await done();
  assert.equal(await page.locator('.aw-thinking-tasks li').count(), 1); assert.match(await page.locator('.aw-thinking-tasks').innerText(), /课程资料/); passed('单 Agent 独立执行');
  await page.getByRole('button', { name: '多 Agent 协作', exact: true }).click(); await reset();
  await page.locator('.aw-scenario').nth(1).click(); await done();
  assert.equal(await page.locator('.aw-graph-node.is-empty').count(), 1); assert.equal(await page.locator('.aw-graph-node.is-returned').count(), 1);
  assert.match(await page.locator('.aw-answer').innerText(), /虚构演示信息/); passed('反诈比赛跨领域接力、未找到状态与通知演示声明');
  await reset(); await page.locator('.aw-scenario').nth(2).click(); await page.waitForTimeout(1800);
  await page.getByRole('button', { name: '停止任务', exact: true }).click();
  const events = await page.locator('.aw-timeline-entry').count(); await page.waitForTimeout(4000);
  assert.equal(await page.locator('.aw-timeline-entry').count(), events); assert.match(await page.locator('.aw-cancelled').innerText(), /任务已中止/); passed('停止任务且无残留事件');
  await reset(); await page.getByRole('button', { name: /演示选项/ }).click(); await page.locator('.aw-demo-options input').check();
  await page.locator('.aw-scenario').nth(2).click(); await done();
  assert.equal(await page.locator('.aw-graph-node.is-failed').count(), 1); assert.equal(await page.locator('.aw-result').count(), 0);
  await page.locator('.aw-answer-foot button').last().click(); await done();
  assert.equal(await page.locator('.aw-graph-node.is-failed').count(), 0); assert.equal(await page.locator('.aw-graph-node.is-returned').count(), 1); passed('失败无伪造结果、重试恢复');
  await page.getByRole('button', { name: '关闭工作台', exact: true }).click();
  await page.getByRole('button', { name: /重新体验 AI 协作/ }).click();
  assert.equal(await page.locator('.aw-message').count(), 0); assert.equal(await page.locator('.aw-timeline-entry').count(), 0);
  assert.equal(await page.locator('.aw-graph-node.is-idle').count(), 4); passed('关闭重新打开清空所有会话状态');
  await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: output + '/mobile.png' });
  assert.ok(await page.locator('.aw').evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('button', { name: '切换协作面板', exact: true }).click(); await page.locator('.aw-graph').waitFor({ state: 'visible' });
  await page.screenshot({ path: output + '/mobile-graph.png' }); passed('390px 窄屏无横向溢出、网络折叠可操作');
  await page.setViewportSize({ width: 820, height: 1000 }); await page.getByRole('button', { name: '返回聊天', exact: true }).click();
  await page.screenshot({ path: output + '/tablet.png' }); passed('平板压缩导航与协作面板切换');
  await page.emulateMedia({ reducedMotion: 'reduce' }); await reset();
  assert.equal(await page.locator('.aw').evaluate(el => getComputedStyle(el).animationName), 'none'); passed('减少动态效果设置');
  assert.deepEqual(requests, []); assert.deepEqual(errors, []); passed('工作台操作零 API 请求、零未捕获前端错误');
  writeFileSync(output + '/report.json', JSON.stringify({ passed: results, errors, apiRequestsDuringDemo: requests }, null, 2));
} catch (e) { await page.screenshot({ path: output + '/failure.png', fullPage: true }); console.error(e); console.log('URL ' + page.url()); console.log((await page.locator('body').innerText()).slice(-4000)); process.exitCode=1; }
finally { await browser.close(); }
