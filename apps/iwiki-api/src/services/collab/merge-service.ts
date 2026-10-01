import { diff3Merge } from 'node-diff3';
import type { ConflictItem, MergeResult } from './types.js';

const CONFLICT_START = '<<<<<<<';
const CONFLICT_BASE = '|||||||';
const CONFLICT_SEP = '=======';
const CONFLICT_END = '>>>>>>>';

function splitLines(text: string): string[] {
  if (!text) return [''];
  return text.split('\n');
}

function joinLines(lines: string[]): string {
  return lines.join('\n');
}

/** 三路合并：base=打开时基线, ours=用户草稿, theirs=线上最新 */
export function threeWayMerge(base: string, ours: string, theirs: string): MergeResult {
  const baseLines = splitLines(base);
  const oursLines = splitLines(ours);
  const theirsLines = splitLines(theirs);

  const chunks = diff3Merge(oursLines, baseLines, theirsLines);

  const mergedLines: string[] = [];
  const conflictList: ConflictItem[] = [];
  let lineNo = 1;

  for (const chunk of chunks) {
    if ('ok' in chunk && chunk.ok) {
      mergedLines.push(...chunk.ok);
      lineNo += chunk.ok.length;
      continue;
    }
    if ('conflict' in chunk && chunk.conflict) {
      const { a, b } = chunk.conflict;
      const startLine = lineNo;
      mergedLines.push(CONFLICT_START);
      mergedLines.push(...a);
      mergedLines.push(CONFLICT_SEP);
      mergedLines.push(...b);
      mergedLines.push(CONFLICT_END);
      const blockLen = 1 + a.length + 1 + b.length + 1;
      conflictList.push({
        startLine,
        endLine: startLine + blockLen - 1,
        oursContent: [...a],
        theirsContent: [...b],
      });
      lineNo += blockLen;
    }
  }

  return {
    hasConflict: conflictList.length > 0,
    mergedText: joinLines(mergedLines),
    conflictList,
  };
}

export function hasConflictMarkers(text: string): boolean {
  return (
    text.includes(CONFLICT_START) ||
    text.includes(CONFLICT_SEP) ||
    text.includes(CONFLICT_END) ||
    text.includes(CONFLICT_BASE)
  );
}

export { CONFLICT_START, CONFLICT_SEP, CONFLICT_END };
