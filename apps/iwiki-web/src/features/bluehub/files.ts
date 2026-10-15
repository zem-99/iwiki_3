/** Attachment bytes stay in this browser; never call an API or place base64 in localStorage. */
const DATABASE='iwiki-bluehub-files-v1';
const OBJECT_STORE='attachments';
const MAX_SIZE=20*1024*1024;
const unavailable=()=>new Error('当前浏览器无法使用本地附件存储，请允许网站存储后重试。');
const failed=()=>new Error('附件保存或读取失败，请检查浏览器存储空间后重试。');
function openDatabase():Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    if(typeof globalThis.indexedDB==='undefined') {reject(unavailable());return;}
    let request:IDBOpenDBRequest;
    try {request=globalThis.indexedDB.open(DATABASE,1);} catch {reject(unavailable());return;}
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(OBJECT_STORE))request.result.createObjectStore(OBJECT_STORE);};
    request.onerror=()=>reject(unavailable());
    request.onblocked=()=>reject(new Error('附件存储正在其他窗口更新，请关闭其他页面后重试。'));
    request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>db.close();resolve(db);};
  });
}
async function transaction<T>(mode:IDBTransactionMode,run:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T> {
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
    let tx:IDBTransaction,result:T;
    try {tx=db.transaction(OBJECT_STORE,mode);const request=run(tx.objectStore(OBJECT_STORE));request.onsuccess=()=>{result=request.result;};request.onerror=()=>{ /* transaction abort reports failures after rollback */ };}
    catch {db.close();reject(failed());return;}
    tx.oncomplete=()=>{db.close();resolve(result);};
    tx.onerror=()=>{db.close();reject(failed());};
    tx.onabort=()=>{db.close();reject(failed());};
  });
}
export async function putLocalFile(file:File):Promise<{fileKey:string;name:string;type:string;size:number}> {
  if(!file||typeof file.name!=='string'||typeof file.size!=='number'||file.size<0||!Number.isFinite(file.size))throw new Error('请选择有效文件。');
  if(file.size>MAX_SIZE)throw new Error('单个附件不能超过 20 MB，请压缩或拆分后重试。');
  const fileKey=`file-${globalThis.crypto?.randomUUID?.()??`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`;
  await transaction('readwrite',store=>store.put(file,fileKey));
  return {fileKey,name:file.name,type:file.type||'application/octet-stream',size:file.size};
}
export async function readLocalFile(key:string):Promise<Blob|undefined> {
  const value:unknown=await transaction('readonly',store=>store.get(key));
  return value instanceof Blob?value:undefined;
}
export async function deleteLocalFile(key:string):Promise<void> { await transaction('readwrite',store=>store.delete(key)); }
