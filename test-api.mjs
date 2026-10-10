import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

const root=mkdtempSync(join(tmpdir(),'iwiki-counselor-test-'));
// Importing host auth opens a database; the test explicitly keeps it isolated from runtime data.
process.env.IWIKI_DATA_DIR=root;
const { createCounselorGuideRouter }=await import('./apps/iwiki-api/dist/routes/counselor-guide.js');
const path=join(root,'guide.json');const fixture={topics:[{id:'internal'}],sources:[{body:'internal-fixture'}]};writeFileSync(path,JSON.stringify(fixture));
const auth=(req,res,next)=>{if(req.headers.authorization!=='Bearer isolated-test'){res.status(401).json({error:'未登录'});return;}req.user={id:'isolated-user',name:'test'};next();};
const app=express();app.use('/api/counselor-guide',createCounselorGuideRouter({auth,dataPath:path}));
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const url=`http://127.0.0.1:${server.address().port}/api/counselor-guide`;
try{
  for(const headers of [{},{Authorization:'Bearer invalid'}]){const res=await fetch(url,{headers});assert.equal(res.status,401);assert.equal(res.headers.get('cache-control'),'private, no-store');assert.ok(!(await res.text()).includes('internal-fixture'));}
  const allowed=await fetch(url,{headers:{Authorization:'Bearer isolated-test'}});assert.equal(allowed.status,200);assert.deepEqual(await allowed.json(),fixture);assert.equal(allowed.headers.get('x-content-type-options'),'nosniff');
  writeFileSync(path,'invalid-json');const corrupt=await fetch(url,{headers:{Authorization:'Bearer isolated-test'}});assert.equal(corrupt.status,503);assert.ok(!(await corrupt.text()).includes(root));
  console.log('PASS: anonymous and invalid credentials denied; authenticated response, cache policy, missing/corrupt data handling verified.');
}finally{await new Promise(r=>server.close(r));rmSync(root,{recursive:true,force:true});}
