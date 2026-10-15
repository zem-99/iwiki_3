import test from 'node:test';
import assert from 'node:assert/strict';
import { putLocalFile, readLocalFile, deleteLocalFile } from './files';
// Catches a file reaching browser storage despite exceeding the shared upload limit.
test('oversized files are rejected before opening browser storage', async()=>{
 const file=new File([new Uint8Array(20*1024*1024+1)],'large.pdf',{type:'application/pdf'});
 await assert.rejects(putLocalFile(file),/20\s*MB/);
});
// Catches misleading success when the browser cannot provide local attachment storage.
test('unavailable browser storage produces an actionable error for every operation',async()=>{
 const file=new File(['hello'],'notes.txt',{type:'text/plain'});
 await assert.rejects(putLocalFile(file),/浏览器|附件|存储/);
 await assert.rejects(readLocalFile('file-1'),/浏览器|附件|存储/);
 await assert.rejects(deleteLocalFile('file-1'),/浏览器|附件|存储/);
});
