import assert from 'node:assert/strict';
import { test } from 'node:test';

import { firstRealDirectionText, getDirectionSupplement } from './direction-content.js';

test('direction copy skips placeholders and keeps the first real canonical paragraph', () => {
  assert.equal(
    firstRealDirectionText('该方向详细内容正在补充', '后续补充', '真实方向定义'),
    '真实方向定义',
  );
  assert.equal(
    firstRealDirectionText('动态生成', '方向资料正在整理', '真实方向介绍'),
    '真实方向介绍',
  );
});

test('every canonical direction lacking database prose has a real supplement', () => {
  const externalKeys = [
    'direction:llm-agents',
    'direction:software-code',
    'direction:blockchain-web3',
    'direction:computer-vision',
    'direction:ai-health',
    'direction:ai-optimization',
    'direction:systems-cloud-edge',
    'direction:system-security',
    'direction:algorithm-design-analysis',
    'direction:evolutionary-algorithms',
  ];

  for (const externalKey of externalKeys) {
    const supplement = getDirectionSupplement(externalKey);
    assert.ok(supplement?.definition, `${externalKey} is missing its definition`);
    assert.ok(supplement?.intro, `${externalKey} is missing its introduction`);
    assert.equal(firstRealDirectionText(supplement?.definition), supplement?.definition);
    assert.equal(firstRealDirectionText(supplement?.intro), supplement?.intro);
  }
});
