import { createTwoFilesPatch, applyPatch } from 'diff';
import { gzipText, gunzipText } from './gzip.js';

/** 生成 prev → next 的正向 unified diff 并 gzip */
export function buildForwardPatch(prevText: string, nextText: string): Buffer {
  const patch = createTwoFilesPatch('prev', 'next', prevText, nextText, 'prev', 'next', {
    context: 3,
  });
  return gzipText(patch);
}

/** 将正向 patch 应用到 base 文本 */
export function applyForwardPatch(baseText: string, patchBuf: Buffer): string {
  const patch = gunzipText(patchBuf);
  const result = applyPatch(baseText, patch);
  if (result === false) {
    throw new Error('差分补丁应用失败，基线版本可能已过期');
  }
  return result;
}

/** 设计文档 reverse_diff：存 prev←next 方向；还原时用 forward（next 从 prev 生成） */
export function buildReverseDiffPatch(prevText: string, nextText: string): Buffer {
  return buildForwardPatch(prevText, nextText);
}
