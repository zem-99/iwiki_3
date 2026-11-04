import {Worker} from 'node:worker_threads';
import {readFile} from 'node:fs/promises';
import {documentSignature,type DocumentSignature} from './similarity.js';
/** Text-layer extraction result; pageChars is PDF-only and drives OCR routing. */
export type FileExtraction={signature:DocumentSignature|null;pageChars:number[]|null};
export async function fileSignature(path:string,name:string):Promise<FileExtraction|null>{
 if(!/\.pdf$/i.test(name))return {signature:documentSignature(await readFile(path),name),pageChars:null};
 const entry=new URL(import.meta.url.endsWith('.ts')?'./similarity-pdf-worker.ts':'./similarity-pdf-worker.js',import.meta.url);
 return new Promise(resolve=>{
  const options={workerData:{path},resourceLimits:{maxOldGenerationSizeMb:128},stdout:true,stderr:true};
  const worker=entry.pathname.endsWith('.ts')?new Worker(`(async()=>{const {register}=await import('tsx/esm/api');register();await import(${JSON.stringify(entry.href)});})().catch(()=>process.exit(1));`,{...options,eval:true}):new Worker(entry,options);
  let settled=false;
  const finish=(value:FileExtraction|null)=>{if(settled)return;settled=true;clearTimeout(timeout);void worker.terminate();resolve(value);};
  const timeout=setTimeout(()=>finish(null),8000);
  worker.once('message',(value:FileExtraction|null)=>finish(value));
  worker.once('error',()=>finish(null));worker.once('exit',()=>finish(null));
 });
}
