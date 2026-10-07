/** Offline operator intake; dry run by default. Original files live outside Git and the web root. */
import {readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const args=process.argv.slice(2);
function flag(name:string){const i=args.indexOf(name);return i<0?'':args[i+1]??'';}
const staging=resolve(flag('--staging')||'.');
const libraryId=flag('--library'),userId=flag('--actor'),datasetId=flag('--dataset')||'materials-20261008';
const manifest=JSON.parse(await readFile(join(staging,'manifest.json'),'utf8'));
if(!args.includes('--apply')){
 console.log(JSON.stringify({courses:new Set(manifest.resources.map((r:{course:string})=>r.course)).size,resources:manifest.resources.length,questions:manifest.questions.length,apply:false}));
}else{
 if(!process.env.IWIKI_DATA_DIR || !libraryId || !userId)throw new Error('Explicit IWIKI_DATA_DIR, --library and --actor are required');
 const {db,initSchema}=await import('../src/db/init.js');initSchema();
 const {importMaterialDataset}=await import('../src/services/material-intake.js');
 try{console.log(JSON.stringify(await importMaterialDataset({manifest,staging,libraryId,actor:{userId},datasetId})));}
 finally{db.close();}
}
