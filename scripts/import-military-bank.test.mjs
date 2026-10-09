import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { importMilitaryBank } from './import-military-bank.mjs';

const sourcePath = '.superpowers/sdd/2026-10-08-military-study/source.html';
test('snapshot retains exact source content only for choice questions', {skip: !existsSync(sourcePath)}, async () => {
  const html = await readFile(sourcePath, 'utf8');
  const source = JSON.parse(html.match(/const DATA = (.*);/)[1]);
  const bank = importMilitaryBank(html);
  assert.equal(bank.questions.length, 578);
  assert.equal(bank.questions.filter(q => q.type === 'single').length, 387);
  assert.equal(bank.questions.filter(q => q.type === 'multi').length, 191);
  assert.equal(bank.groups.length, 13);
  assert.equal(bank.questions.filter(q => q.answer === null).length, 17);
  assert.equal(bank.questions.filter(q => q.options.length === 0).length, 12);
  assert.equal(bank.questions.filter(q => q.explanation === null).length, 79);
  assert.deepEqual(bank.source, {url:'https://zhongshanjunli.netlify.app/',author:'康乐解学',importedOn:'2026-10-08',sha256:'5d3ae495ab2c68426c1c3197426f36c0d019d24cf8d01deb382adc7fb23f23e2'});
  assert.deepEqual(bank.questions, source.questions.filter(q => ['single','multi'].includes(q.qtype)).map(q => ({
    id:q.qid,groupId:q.gid,type:q.qtype,number:q.num,stem:q.stem,options:q.options,
    answer:q.answer ? [...q.answer] : null, explanation:q.explain || null,
  })));
  assert.equal(new Set(bank.questions.map(q => q.id)).size, 578);
  for (const group of bank.groups) {
    const original = source.groups.find(g => g.gid === group.id);
    assert.deepEqual(group, {id:original.gid,title:original.title,category:original.cat,count:bank.questions.filter(q => q.groupId === group.id).length});
  }
});

test('extracts DATA JSON without running source script or trailing assignments', () => {
  const data = {groups:[{gid:'x',title:'X',cat:'paper'}],questions:[
    {qid:'x-single-1',gid:'x',qtype:'single',num:1,stem:'a }; const DATA = {} <b>',options:['one'],answer:'A',explain:''},
    {qid:'x-judge-1',gid:'x',qtype:'judge',num:1,stem:'skip',options:[],answer:null,explain:null},
  ]};
  const html = '<script>throw new Error("must never execute"); const DATA = '+JSON.stringify(data)+'; globalThis.compromised=true;</script>';
  const bank = importMilitaryBank(html);
  assert.equal(bank.questions.length, 1);
  assert.equal(bank.questions[0].stem, 'a }; const DATA = {} <b>');
  assert.equal(bank.questions[0].explanation, null);
  assert.equal(globalThis.compromised, undefined);
  assert.throws(() => importMilitaryBank('const DATA = ({groups:[],questions:[]});'), /JSON|DATA/);
});

test('CLI produces reproducible bank JSON from input and output arguments', {skip: !existsSync(sourcePath)}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'military-import-'));
  try {
    const output = join(dir, 'bank.json');
    const result = spawnSync(process.execPath, ['scripts/import-military-bank.mjs',sourcePath,output], {encoding:'utf8'});
    assert.equal(result.status, 0, result.stderr);
    const generated = await readFile(output,'utf8');
    const committed = await readFile('apps/iwiki-web/src/data/military-bank.json','utf8');
    assert.equal(generated, committed);
  } finally { await rm(dir, {recursive:true,force:true}); }
});

test('CLI accepts standalone JSON fixture without private source checkout', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'military-import-fixture-'));
  try {
    const input = join(dir,'source.html'), output = join(dir,'bank.json');
    await writeFile(input,'<script>const DATA = {"groups":[{"gid":"g","title":"Paper","cat":"paper"}],"questions":[{"qid":"g-single-1","gid":"g","qtype":"single","num":1,"stem":"Question","options":["Option"],"answer":"A","explain":null}]};</script>');
    const result = spawnSync(process.execPath,['scripts/import-military-bank.mjs',input,output],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    const bank = JSON.parse(await readFile(output,'utf8'));
    assert.deepEqual(bank.groups,[{id:'g',title:'Paper',category:'paper',count:1}]);
    assert.deepEqual(bank.questions,[{id:'g-single-1',groupId:'g',type:'single',number:1,stem:'Question',options:['Option'],answer:['A'],explanation:null}]);
    const usage = spawnSync(process.execPath,['scripts/import-military-bank.mjs'],{encoding:'utf8'});
    assert.equal(usage.status,1);
    assert.match(usage.stderr,/Usage:/);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
