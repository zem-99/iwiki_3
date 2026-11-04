import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../components/AiChatPanel.vue', import.meta.url), 'utf8');

test('chatting float uses the persisted resizable height instead of a fixed override', () => {
  assert.match(source, /\.ai-panel--float\.ai-panel--chatting\s*\{\s*height:\s*min\(var\(--ai-float-h,/);
  assert.doesNotMatch(source, /\.ai-panel--float\.ai-panel--chatting\s*\{\s*height:\s*min\(40rem,/);
});
