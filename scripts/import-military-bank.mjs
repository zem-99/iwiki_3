import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Scan balanced JSON, respecting quoted strings. Never execute any source JavaScript.
export function extractMilitaryData(html) {
  const match = /\bconst\s+DATA\s*=\s*/.exec(html);
  if (!match || html[match.index + match[0].length] !== '{') throw new Error('Missing DATA JSON object');
  const start = match.index + match[0].length;
  let depth = 0, quoted = false, escaped = false;
  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{' || char === '[') depth++;
    else if (char === '}' || char === ']') {
      depth--;
      if (depth === 0) return JSON.parse(html.slice(start,i+1));
    }
  }
  throw new Error('Unterminated DATA JSON');
}

export function importMilitaryBank(html) {
  const data = extractMilitaryData(html);
  const questions = data.questions.filter(q => q.qtype === 'single' || q.qtype === 'multi').map(q => ({
    id:q.qid,groupId:q.gid,type:q.qtype,number:q.num,stem:q.stem,options:[...q.options],
    answer:typeof q.answer === 'string' && q.answer.trim() ? [...q.answer] : null,
    explanation:typeof q.explain === 'string' && q.explain.trim() ? q.explain : null,
  }));
  if (new Set(questions.map(q => q.id)).size !== questions.length) throw new Error('Duplicate question IDs');
  const groups = data.groups.map(g => ({
    id:g.gid,title:g.title,category:g.cat,count:questions.filter(q => q.groupId === g.gid).length,
  })).filter(g => g.count > 0);
  if (questions.some(q => !groups.some(g => g.id === q.groupId))) throw new Error('Unknown question group');
  return {
    source:{url:'https://zhongshanjunli.netlify.app/',author:'康乐解学',importedOn:'2026-10-08',sha256:createHash('sha256').update(html,'utf8').digest('hex')},
    groups,questions,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [input,output] = process.argv.slice(2);
  if (!input || !output) {
    console.error('Usage: node scripts/import-military-bank.mjs <source.html> <bank.json>');
    process.exitCode = 1;
  } else {
    const bank = importMilitaryBank(await readFile(input,'utf8'));
    await mkdir(dirname(output),{recursive:true});
    await writeFile(output,JSON.stringify(bank,null,2)+'\n');
  }
}
