export type ConflictBlock = {
  index: number;
  startLine: number;
  oursContent: string[];
  theirsContent: string[];
};

const START = '<<<<<<<';
const SEP = '=======';
const END = '>>>>>>>';

export function hasConflictMarkers(text: string): boolean {
  return text.includes(START) || text.includes(SEP) || text.includes(END);
}

export function parseConflictBlocks(text: string): ConflictBlock[] {
  const lines = text.split('\n');
  const blocks: ConflictBlock[] = [];
  let i = 0;
  let index = 0;

  while (i < lines.length) {
    if (lines[i] !== START) {
      i += 1;
      continue;
    }
    const startLine = i + 1;
    i += 1;
    const ours: string[] = [];
    while (i < lines.length && lines[i] !== SEP) {
      ours.push(lines[i]!);
      i += 1;
    }
    if (i >= lines.length) break;
    i += 1;
    const theirs: string[] = [];
    while (i < lines.length && lines[i] !== END) {
      theirs.push(lines[i]!);
      i += 1;
    }
    if (i < lines.length) i += 1;
    blocks.push({ index, startLine, oursContent: ours, theirsContent: theirs });
    index += 1;
  }

  return blocks;
}

export type ConflictChoice = 'ours' | 'theirs' | 'both';

export function applyConflictChoice(
  text: string,
  blockIndex: number,
  choice: ConflictChoice
): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;
  let current = 0;

  while (i < lines.length) {
    if (lines[i] !== START) {
      out.push(lines[i]!);
      i += 1;
      continue;
    }
    i += 1;
    const ours: string[] = [];
    while (i < lines.length && lines[i] !== SEP) {
      ours.push(lines[i]!);
      i += 1;
    }
    if (i < lines.length) i += 1;
    const theirs: string[] = [];
    while (i < lines.length && lines[i] !== END) {
      theirs.push(lines[i]!);
      i += 1;
    }
    if (i < lines.length) i += 1;

    if (current === blockIndex) {
      if (choice === 'ours') out.push(...ours);
      else if (choice === 'theirs') out.push(...theirs);
      else out.push(...ours, ...theirs);
    } else {
      out.push(START, ...ours, SEP, ...theirs, END);
    }
    current += 1;
  }

  return out.join('\n');
}

export function countRemainingConflicts(text: string): number {
  return parseConflictBlocks(text).length;
}
