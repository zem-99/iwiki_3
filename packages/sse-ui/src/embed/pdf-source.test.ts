import test from 'node:test';
import assert from 'node:assert/strict';
const module=await import('./pdf-source').catch(()=>null);
test('native PDF viewer accepts only same-origin Blob URLs while preserving existing HTTP and relative sources',()=>{
  assert.ok(module,'Native PDF source validation supports private object URLs');
  const origin='https://iwiki.example';
  for(const url of ['/api/uploads/files/doc.pdf','https://other.example/doc.pdf','//host/doc.pdf','blob:https://iwiki.example/private-id'])assert.equal(module.isPdfPreviewUrl(url,origin),true,url);
  for(const url of ['','javascript:alert(1)','data:text/html,x','blob:https://other.example/private-id','blob:null/id'])assert.equal(module.isPdfPreviewUrl(url,origin),false,url);
});
