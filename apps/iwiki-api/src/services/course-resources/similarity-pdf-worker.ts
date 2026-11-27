import {parentPort,workerData} from 'node:worker_threads';
import {readFile} from 'node:fs/promises';
import {documentSignature} from './similarity.js';
// Node18-compatible PDF text extraction. Disable eval, document JavaScript and rendering.
import {getDocument} from 'pdfjs-course/legacy/build/pdf.mjs';
try{
 const task=getDocument({data:new Uint8Array(await readFile(workerData.path)),isEvalSupported:false,useSystemFonts:false,disableFontFace:true,verbosity:0});
 const document=await task.promise;
 if(document.numPages>150)throw Error('limit');
 const parts:string[]=[];const pageChars:number[]=[];let length=0;
 for(let i=1;i<=document.numPages;i++){
  const page=await document.getPage(i),content=await page.getTextContent();
  const text=content.items.map((item:any)=>'str'in item?item.str:'').join(' ');length+=text.length;
  // Per-page normalized length decides scanned pages; a whole-file check would miss mixed PDFs.
  pageChars.push(text.normalize('NFKC').toLowerCase().replace(/\s+/g,'').length);
  if(length>2*1024*1024)throw Error('limit');parts.push(text);page.cleanup();
 }
 await document.destroy();
 parentPort?.postMessage({signature:documentSignature(Buffer.from(parts.join('\n')),'extracted.txt'),pageChars});
}catch{parentPort?.postMessage(null);}
