import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const require = createRequire('/root/SSE_Market/iWiki/browser-e2e/driver.mjs');
const { chromium } = require('playwright-core');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage(); const errors = []; const requests = []; let observing = false;
page.on('pageerror', e => errors.push(e.message));
page.on('request', r => { if (observing && /\/iwiki-api\/|\/api\//.test(r.url())) requests.push(r.url()); });
const screenshotDir = '/tmp/iwiki-agent-thinking'; mkdirSync(screenshotDir, { recursive: true });
async function submit(text) { await page.getByRole('textbox', { name: '向 Agent 提问' }).fill(text); await page.getByRole('button', { name: '发送消息', exact: true }).click(); }
async function expectAllFour() {
  const carousel = page.locator('.aw-thinking-carousel').last();
  await carousel.waitFor({ state: 'visible', timeout: 5000 });
  const seen = new Set();
  for (let i=0; i<14; i++) { seen.add(await carousel.getAttribute('data-current-agent')); await page.waitForTimeout(190); }
  assert.deepEqual(seen, new Set(['courses', 'research', 'growth', 'organization']));
  return carousel;
}
async function done() { await page.locator('.aw-run-strip').waitFor({ state: 'hidden', timeout: 25000 }); }
try {
  await page.goto('https://test.iwiki.ssemarket.cn/login?demo=agents', { waitUntil: 'networkidle', timeout: 60000 });
  await page.locator('.aw').waitFor(); observing = true;
  await submit('帮我找数据结构的历年真题。'); const carousel = await expectAllFour();
  await page.screenshot({ path: screenshotDir + '/thinking.png' });
  await done();
  assert.equal(await page.locator('.aw-graph-node.is-returned').count(), 1);
  assert.equal(await page.locator('.aw-graph-node.is-unused').count(), 3);
  assert.equal(await carousel.getAttribute('data-state'), 'completed');
  await page.locator('.aw-thinking-tasks summary').last().click();
  assert.equal(await page.locator('.aw-thinking-tasks li').count(), 1);
  console.log('PASS 四个领域轮播与真实单领域调度分离；完成后显示实际任务');
  await page.getByRole('button', { name: '清空当前会话', exact: true }).click();
  await submit('你好'); await expectAllFour(); await done();
  assert.equal(await page.locator('.aw-graph-node.is-unused').count(), 4);
  console.log('PASS 普通问候也轮播全部 Agent，不强制调用');
  await page.getByRole('button', { name: '清空当前会话', exact: true }).click();
  await page.getByRole('button', { name: '单 Agent 模式', exact: true }).click();
  await page.locator('.aw-agent-card').first().click(); await submit('课程 PPT'); await expectAllFour();
  await page.getByRole('button', { name: '停止任务', exact: true }).click();
  const stopped = page.locator('.aw-thinking-carousel').last();
  const current = await stopped.getAttribute('data-current-agent');
  await page.waitForTimeout(1100);
  assert.equal(await stopped.getAttribute('data-current-agent'), current);
  assert.equal(await stopped.getAttribute('data-state'), 'cancelled');
  assert.equal(await stopped.locator('.aw-thinking-wheel').evaluate(el => getComputedStyle(el).animationName), 'none');
  console.log('PASS 单 Agent 也展示动画；停止后轮播和旋转均停止');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await stopped.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: screenshotDir + '/mobile.png' });
  await page.getByRole('button', { name: '关闭工作台', exact: true }).click();
  await page.getByRole('button', { name: /重新体验 AI 协作/ }).click();
  assert.equal(await page.locator('.aw-thinking-carousel').count(), 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await submit('导师'); await page.locator('.aw-thinking-carousel').waitFor();
  assert.equal(await page.locator('.aw-thinking-wheel').evaluate(el => getComputedStyle(el).animationName), 'none');
  await page.getByRole('button', { name: '停止任务', exact: true }).click();
  assert.deepEqual(errors, []); assert.deepEqual(requests, []);
  console.log('PASS 窄屏无溢出、重开清空、减少动效、零 API 和零未捕获错误');
} catch (error) { await page.screenshot({ path: screenshotDir + '/failure.png' }); throw error; }
finally { await browser.close(); }
