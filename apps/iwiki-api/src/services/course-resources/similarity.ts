import AdmZip from 'adm-zip';
import {createHash} from 'node:crypto';
/** Bounded, hashed character shingles: no document text is persisted in the index. */
export type DocumentSignature = Array<[string,number]>;
export function documentSignature(bytes:Buffer,name:string):DocumentSignature|null {
  try {
    let text:string;
    if (/\.(txt|md|csv|json|html?)$/i.test(name)) {
      if(bytes.length>2*1024*1024)return null;
      text=bytes.toString('utf8');
    } else if (/\.(docx|pptx)$/i.test(name)) {
      const entries=new AdmZip(bytes).getEntries();
      if(entries.length>2000)return null;
      const selected=entries.filter(e=>/^(word\/document\.xml|ppt\/slides\/slide\d+\.xml)$/.test(e.entryName));
      if(selected.reduce((n,e)=>n+e.header.size,0)>8*1024*1024)return null;
      text=selected.map(e=>e.getData().toString('utf8').replace(/<[^>]*>/g,' ')).join(' ');
    } else return null;
    const normalized=text.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
    if(normalized.length<80||normalized.length>2*1024*1024)return null;
    const counts=new Map<string,number>();
    // Sampling bounds CPU and stored index size for large documents.
    const step=Math.max(1,Math.ceil(normalized.length/20000));
    for(let i=0;i<=normalized.length-5;i+=step){const h=createHash('sha256').update(normalized.slice(i,i+5)).digest('hex').slice(0,16);counts.set(h,(counts.get(h)??0)+1);}
    return [...counts].sort(([a],[b])=>a.localeCompare(b));
  }catch{return null;}
}
export function signatureSimilarity(a:DocumentSignature,b:DocumentSignature):number {
  const right=new Map(b);let intersection=0,total=0;
  for(const [key,n]of a){const m=right.get(key)??0;intersection+=Math.min(n,m);total+=Math.max(n,m);right.delete(key);}
  for(const n of right.values())total+=n;
  return total?intersection/total:0;
}
