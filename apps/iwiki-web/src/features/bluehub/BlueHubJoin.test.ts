import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const dom=new Window();
for(const name of ['window','document','localStorage','Node','Document','Element','HTMLElement','SVGElement','Event','ShadowRoot','location','navigator','history'] as const)
  Object.defineProperty(globalThis,name,{configurable:true,value:name==='window'?dom:dom[name as keyof Window]});
const {createApp,nextTick}=await import('vue');
const {createMemoryHistory,createRouter}=await import('vue-router');
const {compileScript,parse}=await import('@vue/compiler-sfc');
const bundled=await build({stdin:{contents:"export {default as Join} from './BlueHubJoin.vue';export {heritageApi} from './api';export {useHeritageSession} from './store';",resolveDir:resolve('apps/iwiki-web/src/features/bluehub')},bundle:true,write:false,platform:'node',format:'esm',alias:{'@':resolve('apps/iwiki-web/src')},define:{'import.meta.env':'{}'},plugins:[{name:'join-components',setup(builder){
  builder.onResolve({filter:/^(vue|vue-router)$/},args=>({path:import.meta.resolve(args.path),external:true}));
  builder.onLoad({filter:/\.vue$/},args=>{const {descriptor}=parse(readFileSync(args.path,'utf8'),{filename:args.path});return {contents:compileScript(descriptor,{id:args.path,inlineTemplate:true}).content,loader:'ts',resolveDir:dirname(args.path)};});
}}]});
const {Join,heritageApi,useHeritageSession}=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const payload={user:{id:'candidate',name:'登录名'},realName:'张同学',admissionYear:2025,permissions:{isTeacher:false,isPlatformAdmin:false},memberships:[],applications:[],organizations:[{id:'classes',name:'行政班',description:''},{id:'student-union',name:'院学生会',description:''}],departments:[
  {id:'grade',organizationId:'classes',parentId:null,name:'2025级',version:1},
  {id:'class',organizationId:'classes',parentId:'grade',name:'一班',version:1},
  {id:'other-grade',organizationId:'classes',parentId:null,name:'2024级',version:1},
  {id:'other-class',organizationId:'classes',parentId:'other-grade',name:'二班',version:1},
  {id:'union-presidium',organizationId:'student-union',parentId:null,name:'主席团',version:1},
  {id:'union-3',organizationId:'student-union',parentId:'union-presidium',name:'文体部',version:1},
]};
async function mount() {
  Object.assign(useHeritageSession().state,{loaded:false,loading:false,realName:'',admissionYear:null,organizations:[],departments:[],applications:[],memberships:[]});
  heritageApi.bootstrap=async()=>payload;
  const router=createRouter({history:createMemoryHistory(),routes:[{path:'/:pathMatch(.*)*',component:{render:()=>null}}]});
  await router.push('/bluehub/join');
  const host=dom.document.createElement('div');dom.document.body.append(host);
  const app=createApp(Join);app.use(router);app.mount(host as unknown as Element);
  await new Promise(resolve=>setTimeout(resolve,0));await nextTick();
  return {host,stop(){app.unmount();host.remove();}};
}
async function select(element:any,value:string) {assert.ok(element);element.value=value;element.dispatchEvent(new dom.Event('change',{bubbles:true}));await nextTick();}
function field(host:any,label:string) {return [...host.querySelectorAll('label')].find((item:any)=>item.textContent.trim().startsWith(label)&&(label!=='班级'||!item.textContent.trim().startsWith('班级所属'))) ?.querySelector('select');}

test('every real class position chooses grade then class and submits exact class-scoped title',async()=>{
  const page=await mount();const sent:any[]=[];heritageApi.submitApplication=async(body:any)=>{sent.push(body);return {};};
  try {
    await select(field(page.host,'选择组织'),'classes');
    const position=field(page.host,'申请职务');
    assert.deepEqual([...position.options].map((option:any)=>option.textContent),['成员','班长','团支书','副班长','学习委员','组织委员','文娱委员','体育委员','生活委员']);
    for(const title of ['','班长','团支书','副班长','学习委员','组织委员','文娱委员','体育委员','生活委员']) {
      await select(position,title);
      assert.equal(field(page.host,'班级').disabled,true);
      await select(field(page.host,'班级所属年级'),'grade');
      assert.deepEqual([...field(page.host,'班级').options].map((option:any)=>option.value),['','class']);
      await select(field(page.host,'班级'),'class');
      page.host.querySelector('form')!.dispatchEvent(new dom.Event('submit',{bubbles:true,cancelable:true}));
      await new Promise(resolve=>setTimeout(resolve,0));await nextTick();
      assert.deepEqual(sent.at(-1),{organizationId:'classes',departmentId:'class',role:title?'department_leader':'member',positionTitle:title,applicantName:'张同学',admissionYear:2025});
    }
  } finally {page.stop();}
});

test('student union departments are selectable as departments without offering presidium as an ordinary department',async()=>{
  const page=await mount();
  try {
    await select(field(page.host,'选择组织'),'student-union');
    await select(field(page.host,'申请职务'),'department_leader');
    assert.deepEqual([...field(page.host,'部门').options].map((option:any)=>option.textContent),['选择部门','文体部']);
  } finally {page.stop();}
});

test('non-class applications no longer ask for a free-text position title',async()=>{
  const page=await mount();const sent:any[]=[];
  heritageApi.submitApplication=async(body:any)=>{sent.push(body);return {};};
  try {
    await select(field(page.host,'选择组织'),'student-union');
    await select(field(page.host,'申请职务'),'department_leader');
    assert.ok(![...page.host.querySelectorAll('label')].some((item:any)=>item.textContent.trim().startsWith('岗位名称')),'非班级组织不再显示岗位名称');
    await select(field(page.host,'部门'),'union-3');
    page.host.querySelector('form')!.dispatchEvent(new dom.Event('submit',{bubbles:true,cancelable:true}));
    await new Promise(resolve=>setTimeout(resolve,0));await nextTick();
    assert.equal(sent.at(-1).role,'department_leader');
    assert.equal(sent.at(-1).departmentId,'union-3');
    assert.equal(sent.at(-1).positionTitle,undefined);
  } finally {page.stop();}
});
