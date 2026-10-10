import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window } from 'happy-dom';
import { createResearchPortalBridge, researchPortalMethods } from './research-portal-bridge';

const source = { postMessage() {} };
test('named bridge preserves DTO arrays and positional arguments', async () => {
  const calls: unknown[][] = [], posted: any[] = [];
  const bridge = createResearchPortalBridge({
    createTeamPost: async (...args: unknown[]) => { calls.push(args); return { id: 'team' }; },
    updateMeeting: async (...args: unknown[]) => { calls.push(args); return { id: 'meeting' }; },
    getCapabilities: async (...args: unknown[]) => { calls.push(args); return {}; },
  } as never, (_, message) => posted.push(message));
  const payload = { title: '组队', neededRoles: [{ key: 'dev', label: '开发' }] };
  await bridge({ source, data: { type: 'iwiki-research-request', requestId: 'a', method: 'createTeamPost', args: [payload] } });
  await bridge({ source, data: { type: 'iwiki-research-request', requestId: 'b', method: 'updateMeeting', args: ['meeting', { expectedVersion: 2 }] } });
  await bridge({ source, data: { type: 'iwiki-research-request', requestId: 'c', method: 'getCapabilities', args: [] } });
  assert.deepEqual(calls, [[payload], ['meeting', { expectedVersion: 2 }], []]);
  assert.deepEqual(posted.map(x => x.requestId), ['a', 'b', 'c']);
});

test('bridge replies with errors for every rejected named request without invoking API', async () => {
  let called = 0; const responses: any[] = [];
  const bridge = createResearchPortalBridge({ createTeamPost: async () => { called++; } } as never, (_, m) => responses.push(m));
  const cases = [
    { method: 'constructor', args: [] }, { method: 'fetch /api/users', args: [] },
    { method: 'createTeamPost', args: [{ neededRoles: JSON.parse('{"__proto__":{}}') }] },
    { method: 'createTeamPost', args: [{ value: Infinity }] },
    { method: 'createTeamPost', args: [{ value: 'x'.repeat(260000) }] },
    { method: 'createTeamPost', args: [{ a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }] },
    { method: 42, args: [] }, { method: 'createTeamPost', args: 'bad' },
  ];
  for (const [i, entry] of cases.entries()) await bridge({ source, data: { type: 'iwiki-research-request', requestId: `bad-${i}`, ...entry } });
  assert.equal(called, 0); assert.equal(responses.length, cases.length);
  assert.ok(responses.every(r => r.type === 'iwiki-research-response' && r.error));
  assert.ok(!researchPortalMethods().includes('constructor'));
});

test('classic embedded iframe RPC round-trip uses the host bridge and keeps all arguments', async () => {
  const w = new Window({ url: 'https://iwiki.example/knowledge/research/index.html', settings: { disableJavaScriptEvaluation: false } });
  const calls: unknown[][] = [];
  const host: any = { postMessage(message: unknown) { void bridge({ source: host, data: structuredClone(message) }); } };
  const bridge = createResearchPortalBridge({
    updateMeeting: async (...args: unknown[]) => { calls.push(args); return { id: 'm1', version: 3 }; },
    createTeamPost: async (...args: unknown[]) => { calls.push(args); return { id: 't1' }; },
  } as never, (_, message) => w.dispatchEvent(new w.MessageEvent('message', { source: host, origin: 'https://iwiki.example', data: message })));
  Object.defineProperty(w, 'parent', { value: host });
  try {
    w.eval(readFileSync(new URL('../../public/knowledge/embedded.js', import.meta.url), 'utf8'));
    const result = await (w as any).iwikiResearch.updateMeeting('m1', { expectedVersion: 2 });
    assert.equal(result.version, 3);
    const roles = [{ key: 'dev', label: '开发' }];
    await (w as any).iwikiResearch.createTeamPost({ title: '组队', neededRoles: roles });
    assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['m1', { expectedVersion: 2 }], [{ title: '组队', neededRoles: roles }]]);
    assert.equal(Object.hasOwn((w as any).iwikiResearch, 'constructor'), false);
    assert.equal((w as any).iwikiResearch.fetch, undefined);
  } finally { await w.happyDOM.abort(); }
});

for (const key of ['project', 'recruitment']) {
  test(`real embedded bridge preserves ${key} startup, share and host-driven navigation`, async () => {
    const initial=`#/projects?${key}=first-id`,next=`#/projects?${key}=next-id`;
    const w=new Window({url:`https://iwiki.example/knowledge/research/index.html${initial}`,settings:{disableJavaScriptEvaluation:false}});
    const sent: Array<{type:string;hash:string}>=[],host={postMessage:(message:any)=>sent.push(message)};
    Object.defineProperty(w,'parent',{value:host});
    try {
      w.document.body.innerHTML='<button data-action="share">分享</button>';
      w.eval(readFileSync(new URL('../../public/knowledge/embedded.js',import.meta.url),'utf8'));
      assert.equal(sent.find(m=>m.type==='iwiki-topic-hash')?.hash,initial);
      (w.document.querySelector('[data-action="share"]') as any).click();
      assert.equal(sent.find(m=>m.type==='iwiki-topic-share')?.hash,initial);
      const navigate=(hash:string,origin='https://iwiki.example',source:any=host)=>w.dispatchEvent(new w.MessageEvent('message',{origin,source,data:{type:'iwiki-topic-navigate',hash}}));
      navigate(next,'https://evil.example');assert.equal(w.location.hash,initial);
      navigate(next,'https://iwiki.example',{});assert.equal(w.location.hash,initial);
      navigate('#/projects?project=javascript:alert(1)');assert.equal(w.location.hash,initial);
      navigate(next);assert.equal(w.location.hash,next);
      w.dispatchEvent(new w.Event('hashchange'));
      assert.equal(sent.filter(m=>m.type==='iwiki-topic-hash').at(-1)?.hash,next);
      (w.document.querySelector('[data-action="share"]') as any).click();
      assert.equal(sent.filter(m=>m.type==='iwiki-topic-share').at(-1)?.hash,next);
    } finally {await w.happyDOM.abort();}
  });
}
