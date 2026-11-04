<script setup lang="ts">
import {computed,onBeforeUnmount,reactive,ref,watch} from 'vue';
import type {Course,CourseProfile,CourseProfileClient,Resource} from '@/types/course-resources';
const props=defineProps<{libraryId:string;client:CourseProfileClient}>();
const emit=defineEmits<{upload:[courseIds:string[]];openCourse:[course:Course];openResource:[resource:Resource];openPage:[pageId:string];manageCourse:[course:Course];identityChanged:[];catalogChanged:[]}>();
const profile=ref<CourseProfile|null>(null),error=ref(''),notice=ref(''),loading=ref(false),busy=ref(false);
const application=ref<'teacher'|'assistant'|null>(null),testTarget=ref('clear'),testCourseId=ref(''),addingCourse=ref(false),savedId=ref('');
const draft=reactive({realName:'',courseName:'',teacherName:'',grade:'大一',category:'专必'});
const courseAliases:Record<string,string>={'程设':'程序设计','高数':'高等数学','线代':'线性代数','数构':'数据结构','大物':'大学物理'};
const courseSuggestions=computed(()=>{const q=draft.courseName.normalize('NFKC').trim().toLocaleLowerCase();return q?(profile.value?.courses??[]).filter(c=>c.name.toLocaleLowerCase().includes(courseAliases[q]??q)).slice(0,10):[];});
const reasons=reactive<Record<string,string>>({});
const reviewError=ref('');
const teacher=computed(()=>profile.value?.identity.role==='teacher');
const assistant=computed(()=>profile.value?.identity.role==='assistant');
// 后端待审队列对非测试账号排除本人申请；这里兜底同样只滤非测试账号（测试账号一人分饰多角，2026-11 验收反馈），
// 并让审核错误就近展示而不是只在页顶横幅。
const pending=computed(()=>{const p=profile.value;if(!p)return[];return p.identity.testAccount?p.pending:p.pending.filter(a=>a.userId!==p.user.id);});
const uploadCourses=computed(()=>profile.value?.courses.filter(c=>teacher.value||profile.value?.identity.grants.some(g=>g.courseId===c.id))??[]);
const mine=computed(()=>profile.value?.courses.filter(c=>profile.value?.savedCourseIds.includes(c.id))??[]);
const label=computed(()=>teacher.value?'老师':assistant.value?'助教':'普通成员');
let generation=0,actionEpoch=0;
async function load(){
 const token=++generation,id=props.libraryId;loading.value=true;error.value='';
 try{const p=await props.client.getCourseProfile(id);if(token!==generation||id!==props.libraryId)return;profile.value=p;testTarget.value=p.identity.testTarget;testCourseId.value=p.identity.testCourseId??p.courses[0]?.id??'';}
 catch{if(token===generation)error.value='个人课程信息加载失败，请重试。';}
 finally{if(token===generation)loading.value=false;}
}
watch(()=>props.libraryId,()=>{profile.value=null;application.value=null;notice.value='';actionEpoch++;busy.value=false;void load();},{immediate:true});
onBeforeUnmount(()=>{generation++;actionEpoch++;});
async function action(fn:()=>Promise<unknown>,message:string){
 if(busy.value)return false;busy.value=true;error.value='';notice.value='';const epoch=++actionEpoch,id=props.libraryId;const current=()=>epoch===actionEpoch&&id===props.libraryId;
 try{await fn();if(!current())return false;notice.value=message;await load();return current()&&!error.value;}
 catch(e){if(current())error.value=(e as {detail?:{message?:string}}).detail?.message??'操作未完成，请刷新后重试。';return false;}
 finally{if(current())busy.value=false;}
}
async function apply(){const role=application.value;if(!role)return;const ok=await action(()=>props.client.applyCourseRole(props.libraryId,{role,realName:draft.realName,...(role==='assistant'?{courseName:draft.courseName,teacherName:draft.teacherName,grade:draft.grade,category:draft.category}:{})}),'申请已提交，可在申请记录中查看进度。');if(ok)application.value=null;}
async function review(id:string,status:'approved'|'rejected',version:number){
 reviewError.value='';
 const ok=await action(()=>props.client.reviewCourseApplication(id,{status,expectedVersion:version,...(reasons[id]?.trim()?{reason:reasons[id].trim()}:{})}),'申请已处理。');
 if(!ok){reviewError.value=error.value||'处理未完成，请刷新后重试。';error.value='';}
}
function revoke(id:string){if(window.confirm('撤销此助教的课程管理权限？已上传资料会保留。'))void action(()=>props.client.revokeCourseGrant(id),'助教权限已撤销，资料已保留。');}
async function switchRole(){const ok=await action(()=>props.client.switchCourseRole(props.libraryId,{target:testTarget.value,...(testTarget.value==='assistant'?{courseId:testCourseId.value}:{})}),'测试身份已切换。');if(ok)emit('identityChanged');}
async function removeCourse(c:Course){if(!props.client.deletePage||!window.confirm(`将课程“${c.name}”移入回收站？课程登记和资料记录会保留。`))return;const ok=await action(()=>props.client.deletePage!(c.indexPageId),'课程已移入回收站。');if(ok)emit('catalogChanged');}
function save(id:string,saved:boolean){void action(()=>props.client.saveMyCourse(id,saved),saved?'已添加到我的课程。':'已从我的课程移除。');}
function upload(){emit('upload',uploadCourses.value.map(c=>c.id));}
</script>

<template>
 <main class="course-profile" :aria-busy="loading||busy">
  <p v-if="error" role="alert" class="profile-error">{{error}} <button v-if="!profile" @click="load">重新加载</button></p>
  <p v-if="notice" role="status" class="profile-notice">{{notice}}</p>
  <p v-if="loading&&!profile" role="status">正在加载我的课程…</p>
  <template v-if="profile">
   <header class="profile-header">
    <img v-if="profile.user.avatarUrl" :src="profile.user.avatarUrl" class="profile-avatar" alt="账号头像"/><span v-else class="profile-avatar profile-avatar--fallback" aria-hidden="true">{{profile.user.name.slice(0,1)}}</span>
    <div class="profile-heading"><span class="profile-eyebrow">课程资源库 · 我的</span><h1>{{profile.user.name}} <span class="profile-role">{{label}}</span></h1><p>{{assistant?'管理任教课程，与同学分享学习资料。':teacher?'课程资料、助教授权与申请，集中在这里管理。':'收藏常学的课程，回看下载和讨论。'}}</p></div>
   </header>
   <section class="profile-actions" aria-label="我的课程事务">
    <button v-if="teacher||assistant" data-action="upload" class="profile-primary" :disabled="busy" @click="upload">＋ 上传资料</button>
    <button v-if="!teacher" @click="application=application==='assistant'?null:'assistant'">申请助教</button>
    <button v-if="!teacher" @click="application=application==='teacher'?null:'teacher'">申请老师</button>
    <span v-if="assistant" class="profile-muted">助教权限于每年 3 月 1 日、9 月 1 日到期</span>
   </section>
   <form v-if="application" class="profile-panel profile-application" @submit.prevent="apply">
    <div class="profile-section-heading"><h2>申请{{application==='teacher'?'老师':'助教'}}</h2><button type="button" @click="application=null">取消</button></div>
    <p v-if="profile.identity.testAccount" class="profile-muted">切换测试身份仍是同一账号，申请和评论记录会保留。测试账号切到老师后可直接审核自己的申请；自己的评论不会通知自己。</p><p class="profile-muted">此处填写实名用于身份审核，账号昵称保持不变。</p>
    <div class="profile-form-grid">
     <label>真实姓名<input v-model="draft.realName" name="realName" required maxlength="80" autocomplete="name" placeholder="请输入真实姓名"/></label>
     <template v-if="application==='assistant'">
      <label>课程全称<input v-model="draft.courseName" required maxlength="200" list="course-application-suggestions" placeholder="请写课程全称，实验和理论可以归为一节课"/><datalist id="course-application-suggestions"><option v-for="c in profile.courses" :key="c.id" :value="c.name">{{c.grade}} · {{c.category??'其他'}}</option></datalist><span v-if="courseSuggestions.length" aria-label="匹配的已有课程"><button v-for="c in courseSuggestions" :key="c.id" type="button" :data-course-suggestion="c.id" @click="draft.courseName=c.name;draft.grade=c.grade;draft.category=c.category??'其他'">{{c.name}} · {{c.grade}}</button></span></label>
      <label>任课老师<input v-model="draft.teacherName" required maxlength="80" placeholder="例如：王老师"/></label>
      <label>课程年级<select v-model="draft.grade"><option v-for="g in ['大一','大二','大三','大四','其他']" :key="g">{{g}}</option></select></label>
      <label>课程类别<select v-model="draft.category"><option v-for="c in ['专必','专选','公必','其他']" :key="c">{{c}}</option></select></label>
     </template>
    </div>
    <p v-if="application==='assistant'" class="profile-muted">审批通过后自动加入对应课程；已有课程会直接复用，无须重复创建。</p>
    <button class="profile-primary" type="submit" :disabled="busy">{{busy?'正在提交…':'提交申请'}}</button>
   </form>
   <section v-if="teacher" data-section="reviews" class="profile-panel">
    <div class="profile-section-heading"><h2>待处理申请 <span>{{pending.length}}</span></h2><span class="profile-muted">{{profile.courses.length}} 门课程 · {{profile.assistants.length}} 位助教</span></div>
    <p v-if="reviewError" role="alert" class="profile-error">{{reviewError}}</p>
    <p v-if="!pending.length" class="profile-muted">暂时没有待处理的身份申请。</p>
    <div v-for="a in pending" :key="a.id" class="profile-review">
     <div><strong>{{a.realName}}</strong> <span class="profile-role">{{a.role==='teacher'?'老师':'助教'}}</span><p v-if="a.role==='assistant'">{{a.courseName}} · {{a.teacherName}} · {{a.grade}} · {{a.category}}</p><small class="profile-muted">{{a.createdAt.slice(0,10)}}</small></div>
     <div class="profile-review-actions"><input v-model="reasons[a.id]" :aria-label="`${a.realName}的审核说明`" placeholder="审核说明（可选）" maxlength="1000"/><button :disabled="busy" class="profile-primary" @click="review(a.id,'approved',a.version)">通过</button><button :disabled="busy" @click="review(a.id,'rejected',a.version)">驳回</button></div>
    </div>
   </section>
   <details v-if="teacher" class="profile-panel"><summary>助教管理 <span>{{profile.assistants.length}}</span></summary><p v-if="!profile.assistants.length" class="profile-muted">还没有有效的助教任职。</p><div v-for="g in profile.assistants" :key="g.id" class="profile-list-row"><div><strong>{{g.realName}}</strong><p>{{profile.courses.find(c=>c.id===g.courseId)?.name}} · {{g.teacherName}}</p><small>到期：{{g.expiresAt?new Date(g.expiresAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}):'长期'}}</small></div><button :disabled="busy" @click="revoke(g.id)">撤销助教</button></div></details>
   <details v-if="teacher||assistant" class="profile-panel"><summary>{{teacher?'课程管理':'我负责的课程'}} <span>{{uploadCourses.length}}</span></summary><p v-if="!uploadCourses.length" class="profile-muted">暂无可管理的课程。</p><div v-for="c in uploadCourses" :key="c.id" class="profile-list-row"><div><strong>{{c.name}}</strong><small>{{c.grade}} · {{c.category??'其他'}}</small></div><div class="profile-inline-actions"><button @click="emit('openCourse',c)">资料与课时</button><button v-if="teacher" @click="emit('manageCourse',c)">编辑课程</button><button @click="emit('upload',[c.id])">上传资料</button><button v-if="teacher&&client.deletePage" :disabled="busy" @click="removeCourse(c)">移除课程</button></div></div></details>
   <section class="profile-panel">
    <div class="profile-section-heading"><h2>我的课程 <span>{{mine.length}}</span></h2><button @click="addingCourse=!addingCourse">{{addingCourse?'取消':'＋ 添加课程'}}</button></div>
    <form v-if="addingCourse" class="profile-add" @submit.prevent="savedId&&save(savedId,true)"><select v-model="savedId" aria-label="添加我的课程" required><option value="">选择一门课程</option><option v-for="c in profile.courses.filter(c=>!profile!.savedCourseIds.includes(c.id))" :value="c.id" :key="c.id">{{c.grade}} · {{c.name}}</option></select><button :disabled="busy||!savedId">添加</button></form>
    <div class="profile-course-grid"><div v-for="c in mine" :key="c.id" class="profile-course"><button @click="emit('openCourse',c)"><strong>{{c.name}}</strong><small>{{c.grade}} · {{c.category??'其他'}}</small></button><button v-if="profile.savedCourseIds.includes(c.id)" :aria-label="`移除${c.name}`" @click="save(c.id,false)">移除</button></div></div>
    <p v-if="!mine.length" class="profile-muted">添加常学的课程，下一次从这里直接进入。</p>
   </section>
   <details class="profile-panel"><summary>消息 <span>{{profile.messages.filter(m=>!m.readAt).length}} 条未读</span></summary><button v-if="profile.messages.some(m=>!m.readAt)" :disabled="busy" @click="action(()=>client.readCourseMessages(libraryId),'消息已标为已读。')">全部标为已读</button><p v-if="!profile.messages.length" class="profile-muted">申请结果和课程评论提醒将显示在这里。</p><div v-for="m in profile.messages" :key="m.id" class="profile-list-row"><button v-if="m.pageId" class="profile-text-link" @click="emit('openPage',m.pageId)">{{m.title}}</button><span v-else>{{m.title}}</span><small>{{m.createdAt.slice(0,10)}}{{m.readAt?'':' · 未读'}}</small></div></details>
   <details class="profile-panel"><summary>已下载 <span>{{profile.downloads.length}}</span></summary><p v-if="!profile.downloads.length" class="profile-muted">下载后的资料会记录在这里。</p><div v-for="r in profile.downloads" :key="r.id" class="profile-list-row"><button class="profile-text-link" @click="emit('openResource',r)">{{r.title}}</button><small>{{r.originalName}}</small></div></details>
   <details class="profile-panel"><summary>我的上传 <span>{{profile.uploads.length}}</span></summary><p v-if="!profile.uploads.length" class="profile-muted">暂无上传记录。</p><div v-for="r in profile.uploads" :key="r.id" class="profile-list-row"><button class="profile-text-link" @click="emit('openResource',r)">{{r.title}}</button><small>{{r.year}}年{{r.semester}} · {{r.createdAt.slice(0,10)}}</small></div></details>
   <details class="profile-panel"><summary>我的评论 <span>{{profile.comments.length}}</span></summary><p v-if="!profile.comments.length" class="profile-muted">暂无评论，欢迎在课程资料预览页参与讨论。</p><div v-for="c in profile.comments" :key="c.id" class="profile-list-row"><button class="profile-text-link" @click="emit('openPage',c.pageId)"><strong>{{c.title}}</strong><p>{{c.content}}</p></button><small>{{c.createdAt.slice(0,10)}}</small></div></details>
   <details class="profile-panel"><summary>申请记录 <span>{{profile.applications.length}}</span></summary><p v-if="!profile.applications.length" class="profile-muted">暂无身份申请。</p><div v-for="a in profile.applications" :key="a.id" class="profile-list-row"><div><strong>{{a.role==='teacher'?'老师':a.courseName+' · 助教'}}</strong><p v-if="a.reason">{{a.reason}}</p></div><span>{{a.status==='pending'?'待审核':a.status==='approved'?'已通过':'未通过'}}</span></div></details>
   <details v-if="profile.identity.testAccount" class="profile-panel profile-test"><summary>测试身份切换</summary><p class="profile-muted">与组织传承库共用测试账号名单；此处只切换课程库权限，可随时恢复真实身份。</p><form class="profile-add" @submit.prevent="switchRole"><select v-model="testTarget" aria-label="课程库测试身份"><option value="clear">真实身份</option><option value="teacher">老师</option><option value="assistant">助教</option><option value="member">普通成员</option></select><select v-if="testTarget==='assistant'" v-model="testCourseId" aria-label="测试助教的课程" required><option v-for="c in profile.courses" :key="c.id" :value="c.id">{{c.name}}</option></select><button :disabled="busy||(testTarget==='assistant'&&!testCourseId)">切换身份</button></form></details>
  </template>
 </main>
</template>

<style scoped>
.course-profile{max-width:1080px;margin:0 auto;padding:36px clamp(18px,4vw,54px) 64px;color:var(--course-topic-ink,#263a52);font-family:var(--course-topic-font,inherit);font-size:14px;line-height:1.6;box-sizing:border-box}.profile-header{display:flex;gap:22px;align-items:center;padding:28px 0;border-bottom:1px solid var(--course-topic-line,#e0e6ed)}.profile-avatar{width:72px;height:72px;flex:none;border-radius:50%;object-fit:cover}.profile-avatar--fallback{display:grid;place-items:center;background:#e8effb;color:#3165ad;font-size:28px}.profile-eyebrow{color:#748398;font-size:12px}.profile-heading h1{display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin:2px 0;font-size:26px;font-weight:600;color:inherit}.profile-heading p{margin:4px 0 0;color:#748398}.profile-role{display:inline-block;vertical-align:middle;padding:2px 9px;border-radius:5px;color:#3464a5;background:#edf3fc;font-size:12px;font-weight:500}.profile-actions{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:22px 0}.course-profile button,.course-profile input,.course-profile select{font:inherit;box-sizing:border-box;max-width:100%}.course-profile button{border:1px solid #dce4ed;background:#fff;color:#36597e;padding:7px 13px;border-radius:6px;cursor:pointer}.course-profile button:hover{border-color:#779aca;background:#f5f8fd}.course-profile button:disabled{opacity:.5;cursor:default}.course-profile .profile-primary{background:#326bc5;border-color:#326bc5;color:#fff}.profile-panel{margin:0 0 16px;padding:20px 22px;border:1px solid var(--course-topic-line,#e0e6ed);border-radius:10px;background:white;min-width:0}.profile-section-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.profile-panel h2,.profile-panel summary{font-size:16px;font-weight:600;margin:0}.profile-panel summary{cursor:pointer;min-height:28px;line-height:28px}.profile-panel summary>span,.profile-panel h2>span{color:#8391a3;font-weight:400;font-size:12px;margin-left:8px}.profile-panel[open] summary{margin-bottom:16px}.profile-muted,.profile-panel small{color:#7c899c;font-size:12px}.profile-panel p{margin:6px 0}.profile-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:18px 0}.profile-form-grid label{display:flex;flex-direction:column;gap:6px}.course-profile input,.course-profile select{min-width:0;border:1px solid #dce4ed;border-radius:6px;padding:9px 10px;background:white;color:inherit}.profile-list-row,.profile-review{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 0;border-top:1px solid #edf0f5;overflow-wrap:anywhere}.profile-list-row>div:first-child{min-width:0}.profile-list-row small{display:block}.profile-review:first-of-type{margin-top:14px}.profile-review-actions,.profile-inline-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.profile-review-actions input{width:180px}.profile-course-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:12px;margin-top:16px}.profile-course{border:1px solid #e7ecf4;border-radius:8px;padding:10px;display:flex;align-items:center;gap:8px}.profile-course>button:first-child{flex:1;text-align:left;border:0;padding:2px;background:transparent;color:inherit}.profile-course strong,.profile-course small{display:block}.profile-add{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0}.profile-add select{flex:1;min-width:min(100%,180px)}.course-profile .profile-text-link{text-align:left;border:0;background:none;padding:0;color:#3267b1;overflow-wrap:anywhere}.profile-notice{background:#eff7f0;padding:12px 16px;border-radius:6px;color:#367044}.profile-error{background:#fff4ef;padding:12px 16px;color:#a34c35;border-radius:6px}.course-profile :focus-visible{outline:2px solid #648bce;outline-offset:3px}@media(max-width:620px){.course-profile{padding-top:12px}.profile-header{gap:14px}.profile-avatar{width:54px;height:54px}.profile-heading h1{font-size:22px}.profile-form-grid{grid-template-columns:1fr}.profile-panel{padding:16px}.profile-review,.profile-list-row{align-items:flex-start;flex-wrap:wrap}.profile-review-actions{width:100%}.profile-review-actions input{flex:1;min-width:120px}}
</style>
