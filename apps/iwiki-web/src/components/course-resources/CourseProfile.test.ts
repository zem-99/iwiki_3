import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {parse,compileScript} from '@vue/compiler-sfc';
import {Window} from 'happy-dom';
const window=new Window();for(const name of ['window','document','navigator','Node','Element','HTMLElement','SVGElement','Document','ShadowRoot'] as const)Object.defineProperty(globalThis,name,{value:name==='window'?window:window[name as keyof Window],configurable:true});
const {createApp,h,nextTick}=await import('vue');const require=createRequire(import.meta.url);
const bundled=await build({stdin:{contents:"export {default} from './CourseProfile.vue'",resolveDir:resolve('apps/iwiki-web/src/components/course-resources')},bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'profile',setup(b){b.onResolve({filter:/^vue$/},a=>({path:pathToFileURL(require.resolve(a.path)).href,external:true}));b.onLoad({filter:/\.vue$/},a=>{const {descriptor}=parse(readFileSync(a.path,'utf8'),{filename:a.path});return {contents:compileScript(descriptor,{id:a.path,inlineTemplate:true}).content,loader:'ts',resolveDir:dirname(a.path)};});}}],logLevel:'silent'}).catch(()=>null);
const Profile=bundled?(await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'))).default:null;
const base={identity:{role:'member',grants:[],testAccount:false,testTarget:'clear',testCourseId:null},user:{id:'u',name:'普通昵称',avatarUrl:null},courses:[],savedCourseIds:[],applications:[],pending:[],assistants:[],uploads:[],downloads:[],comments:[],messages:[]};
const flush=async()=>{await new Promise(r=>setImmediate(r));await nextTick();};
test('ordinary members keep their nickname and see applications but no privileged upload or review controls',async()=>{
 assert.ok(Profile,'个人课程中心必须实现');const el=document.createElement('div');document.body.append(el);
 const app=createApp({render:()=>h(Profile,{libraryId:'lib',client:{getCourseProfile:async()=>base}})});
 try{app.mount(el);await flush();assert.match(el.textContent!,/普通昵称/);assert.match(el.textContent!,/申请助教/);assert.equal(el.querySelector('[data-action="upload"]'),null);assert.equal(el.querySelector('[data-section="reviews"]'),null);assert.equal(el.querySelectorAll('details').length>=4,true);assert.equal(el.querySelector('input[name="realName"]'),null);}finally{app.unmount();el.remove();}
});
test('teachers have review and upload actions while assistant upload context is limited to their granted course',async()=>{
 assert.ok(Profile,'个人课程中心必须实现');const el=document.createElement('div');document.body.append(el);let profile:any={...base,identity:{...base.identity,role:'teacher'}};const emitted:string[][]=[];
 const app=createApp({render:()=>h(Profile,{libraryId:'lib',client:{getCourseProfile:async()=>profile},onUpload:(ids:string[])=>emitted.push(ids)})});
 try{app.mount(el);await flush();assert.ok(el.querySelector('[data-action="upload"]'));assert.ok(el.querySelector('[data-section="reviews"]'));(el.querySelector('[data-action="upload"]') as HTMLElement).click();await flush();assert.equal(emitted.length,1);}finally{app.unmount();el.remove();}
});

test('assistants upload only to their granted course and can remove it from personal favorites without losing their role',async()=>{
 const el=document.createElement('div');document.body.append(el);const own={id:'own',name:'数据结构',grade:'大一',category:'专必'},other={id:'other',name:'操作系统',grade:'大二'};let profile:any={...base,identity:{...base.identity,role:'assistant',grants:[{courseId:'own'}]},courses:[own,other],savedCourseIds:['own']};const uploads:string[][]=[];
 const client={getCourseProfile:async()=>profile,saveMyCourse:async(id:string,saved:boolean)=>{assert.equal(id,'own');assert.equal(saved,false);profile={...profile,savedCourseIds:[]};return {saved:false};}};
 const app=createApp({render:()=>h(Profile,{libraryId:'lib',client,onUpload:(ids:string[])=>uploads.push(ids)})});try{app.mount(el);await flush();assert.equal(el.querySelector('[data-section="reviews"]'),null);(el.querySelector('[data-action="upload"]')as HTMLElement).click();await flush();assert.deepEqual(uploads,[['own']]);(el.querySelector('[aria-label="移除数据结构"]')as HTMLElement).click();await flush();assert.equal(el.querySelectorAll('.profile-course-grid .profile-course').length,0);assert.match(el.textContent!,/助教/);}finally{app.unmount();el.remove();}
});
test('assistant course application suggests full course names for 程设',async()=>{
 const el=document.createElement('div');document.body.append(el);
 const courses=[{id:'java',name:'Java程序设计',grade:'大二'},{id:'math',name:'高等数学',grade:'大一'}];
 const app=createApp({render:()=>h(Profile,{libraryId:'lib',client:{getCourseProfile:async()=>({...base,courses})}})});
 try{app.mount(el);await flush();[...el.querySelectorAll('button')].find(b=>b.textContent==='申请助教')!.click();await flush();const input=el.querySelector('[list="course-application-suggestions"]') as HTMLInputElement;input.value='程设';input.dispatchEvent(new window.Event('input',{bubbles:true})as unknown as Event);await flush();const option=el.querySelector('[data-course-suggestion="java"]') as HTMLButtonElement;assert.ok(option);assert.equal(el.querySelector('[data-course-suggestion="math"]'),null);option.click();await flush();assert.equal(input.value,'Java程序设计');}finally{app.unmount();el.remove();}
});
