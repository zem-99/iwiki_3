<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useBlueHub } from './store';
import type { Member } from './types';
import { isPanGesture } from './library-utils';
const hub = useBlueHub();
const route = useRoute();
const canvas = ref<HTMLElement>();
const mode = ref<'organization' | 'projects'>(typeof route.query.project === 'string' ? 'projects' : 'organization');
const year = ref(2028);
const query = ref('');
const selectedMemberId = ref('lin');
const selectedProjectId = ref(typeof route.query.project === 'string' ? route.query.project : hub.state.projects[0]?.id ?? '');
const collapsed = ref<string[]>([]);
const hovered = ref('');
const view = reactive({ x: 0, y: 0, scale: 1 });
const dragging = ref(false);
let pointer: { id: number; x: number; y: number; originX: number; originY: number } | undefined;
const members = computed(() => hub.state.members.filter(member => member.years.includes(year.value)));
const shownMembers = computed(() => members.value.filter(member => [member.name, member.college, member.campus].join(' ').includes(query.value.trim())));
const departments = computed(() => hub.state.departments.filter(department => members.value.some(member => member.departmentId === department.id)));
const member = computed(() => members.value.find(item => item.id === selectedMemberId.value));
const project = computed(() => hub.state.projects.find(item => item.id === selectedProjectId.value));
const memberProjects = computed(() => hub.state.projects.filter(item => member.value?.projectIds.includes(item.id)));
const projectDocs = computed(() => hub.state.documents.filter(doc => project.value?.documentIds.includes(doc.id) && hub.canReadDocument(doc)));
const worldHeight = computed(() => mode.value === 'projects' ? 720 : Math.max(650, 330 + Math.max(0, ...departments.value.map(dept => shownMembers.value.filter(item => item.departmentId === dept.id).length)) * 76));
const departmentX = (index: number) => departments.value.length === 1 ? 550 : 105 + index * (890 / Math.max(1, departments.value.length - 1));
const projectPosition = (index: number) => ({ x: 195 + (index % 3) * 355, y: 240 + Math.floor(index / 3) * 230 });
const memberTitle = (person: Member) => person.history.find(item => item.year === year.value)?.title ?? person.title;
const departmentMembers = (id: string) => shownMembers.value.filter(item => item.departmentId === id);
const nodeDimmed = (id: string) => Boolean(hovered.value && hovered.value !== id && !departmentMembers(hovered.value).some(item => item.id === id));
function toggleDepartment(id: string) { collapsed.value = collapsed.value.includes(id) ? collapsed.value.filter(item => item !== id) : [...collapsed.value, id]; }
function reset() { const width = canvas.value?.clientWidth ?? 800; view.scale = Math.min(1, Math.max(0.55, width / 1140)); view.x = (width - 1100 * view.scale) / 2; view.y = 8; }
function zoom(delta: number) { view.scale = Math.min(1.6, Math.max(0.55, +(view.scale + delta).toFixed(2))); }
function startPan(event: PointerEvent) {
  if (event.button !== 0 || (event.target as Element).closest('button,a')) return;
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, originX: view.x, originY: view.y };
}
function pan(event: PointerEvent) {
  if (!pointer || pointer.id !== event.pointerId) return;
  const dx = event.clientX - pointer.x; const dy = event.clientY - pointer.y;
  if (!dragging.value && !isPanGesture(dx, dy)) return;
  if (!dragging.value) (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  dragging.value = true; view.x = pointer.originX + dx; view.y = pointer.originY + dy;
}
function stopPan() { pointer = undefined; dragging.value = false; }
function keyboardPan(event: KeyboardEvent) {
  if ((event.target as Element).closest('button,a,input')) return;
  const directions: Record<string, [number, number]> = { ArrowLeft: [35, 0], ArrowRight: [-35, 0], ArrowUp: [0, 35], ArrowDown: [0, -35] };
  if (directions[event.key]) { event.preventDefault(); view.x += directions[event.key][0]; view.y += directions[event.key][1]; }
  if (event.key === '+' || event.key === '=') { event.preventDefault(); zoom(0.1); }
  if (event.key === '-') { event.preventDefault(); zoom(-0.1); }
  if (event.key === '0') reset();
}
onMounted(reset);
watch(() => route.query.project, value => { if (typeof value === 'string') { mode.value = 'projects'; selectedProjectId.value = value; } });
watch(year, () => { selectedMemberId.value = members.value[0]?.id ?? ''; collapsed.value = []; reset(); });
watch(mode, () => { selectedProjectId.value ||= hub.state.projects[0]?.id ?? ''; reset(); });
</script>

<template>
  <div class="atlas-page">
    <header class="atlas-heading">
      <div><p class="bh-eyebrow">PEOPLE & CONNECTIONS</p><h1 class="bh-heading">组织图谱</h1><p class="bh-lead">每一条连接，都让下一段故事有迹可循。</p></div>
      <div class="atlas-switch" aria-label="图谱类型"><button :class="{ active: mode === 'organization' }" :aria-pressed="mode === 'organization'" @click="mode = 'organization'">组织架构</button><button :class="{ active: mode === 'projects' }" :aria-pressed="mode === 'projects'" @click="mode = 'projects'">项目生态</button></div>
    </header>
    <div class="atlas-toolbar">
      <div v-if="mode === 'organization'" class="year-tabs" aria-label="选择届别"><button v-for="value in [2026, 2027, 2028]" :key="value" :class="{ active: year === value }" :aria-pressed="year === value" @click="year = value">{{ value }} 届</button></div>
      <span v-else class="project-count">{{ hub.state.projects.length }} 个项目，连接共同的行动</span>
      <label v-if="mode === 'organization'" class="atlas-search"><span aria-hidden="true">⌕</span><input v-model="query" type="search" aria-label="搜索成员、院系或校区" placeholder="搜索成员、院系或校区"></label>
      <div class="graph-legend"><i></i>{{ mode === 'organization' ? shownMembers.length + ' 位成员' : '点击项目，探索成果' }}</div>
    </div>
    <div class="atlas-layout">
      <section class="graph-frame" aria-label="关系图">
        <div class="graph-caption"><span class="live-dot"></span>{{ mode === 'organization' ? `${year} · Blue Hub 组织架构` : 'Blue Hub · 项目协作网络' }}<small>{{ year === 2026 && mode === 'organization' ? '姓名 / 校区 / 院系' : '连接成员与共同成果' }}</small></div>
        <div ref="canvas" class="graph-canvas" :class="{ dragging }" tabindex="0" role="region" aria-label="可拖动关系图；方向键平移，加减号缩放，0复位" @pointerdown="startPan" @pointermove="pan" @pointerup="stopPan" @pointercancel="stopPan" @lostpointercapture="stopPan" @keydown="keyboardPan">
          <div class="graph-world" :style="{ height: `${worldHeight}px`, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }">
            <svg class="graph-lines" width="1100" :height="worldHeight" aria-hidden="true">
              <template v-if="mode === 'organization'">
                <template v-for="(department, index) in departments" :key="department.id">
                  <path :class="{ highlighted: hovered === department.id }" :d="`M550 96 V142 H${departmentX(index)} V185`" />
                  <template v-if="!collapsed.includes(department.id)"><path v-for="(person, memberIndex) in departmentMembers(department.id)" :key="person.id" :class="{ highlighted: hovered === department.id || hovered === person.id }" :d="`M${departmentX(index)} 231 V${298 + memberIndex * 76}`" /></template>
                </template>
              </template>
              <template v-else><path v-for="(item, index) in hub.state.projects" :key="item.id" :class="{ highlighted: hovered === item.id || selectedProjectId === item.id }" :d="`M550 96 V155 H${projectPosition(index).x} V${projectPosition(index).y}`" /></template>
            </svg>
            <div class="graph-root"><span class="root-mark">B<span>H</span></span><strong>Blue Hub</strong><small>{{ mode === 'organization' ? '组织传承 · ' + year : '让想法成为共同成果' }}</small></div>
            <template v-if="mode === 'organization'">
              <template v-for="(department, index) in departments" :key="department.id">
                <button class="department-node" :style="{ left: `${departmentX(index)}px`, '--node-color': department.color }" :aria-expanded="!collapsed.includes(department.id)" @click="toggleDepartment(department.id)" @mouseenter="hovered = department.id" @mouseleave="hovered = ''" @focus="hovered = department.id" @blur="hovered = ''"><span class="department-dot"></span>{{ department.name }}<small>{{ departmentMembers(department.id).length }}</small><span aria-hidden="true">{{ collapsed.includes(department.id) ? '+' : '−' }}</span></button>
                <template v-if="!collapsed.includes(department.id)"><button v-for="(person, memberIndex) in departmentMembers(department.id)" :key="person.id" class="member-node" :class="{ selected: member?.id === person.id, dimmed: nodeDimmed(person.id) }" :style="{ left: `${departmentX(index)}px`, top: `${298 + memberIndex * 76}px` }" :aria-pressed="member?.id === person.id" @click="selectedMemberId = person.id" @mouseenter="hovered = person.id" @mouseleave="hovered = ''" @focus="hovered = person.id" @blur="hovered = ''"><span class="member-initial" :style="{ background: person.avatarColor }">{{ person.name.slice(-2) }}</span><span><strong>{{ person.name }}</strong><small>{{ person.fictional ? memberTitle(person) : person.campus }}</small></span><span class="node-arrow" aria-hidden="true">↗</span></button></template>
              </template>
              <p v-if="!shownMembers.length" class="graph-no-results">没有找到相关成员，请换个关键词。</p>
            </template>
            <button v-for="(item, index) in mode === 'projects' ? hub.state.projects : []" :key="item.id" class="project-node" :class="{ selected: selectedProjectId === item.id }" :style="{ left: `${projectPosition(index).x}px`, top: `${projectPosition(index).y}px`, '--project-accent': item.accent }" :aria-pressed="selectedProjectId === item.id" @click="selectedProjectId = item.id" @mouseenter="hovered = item.id" @mouseleave="hovered = ''"><span class="project-domain">{{ item.domain }}</span><strong>{{ item.name }}</strong><span>{{ item.tagline }}</span><small>{{ item.memberIds.length }} 位协作者 <b>↗</b></small></button>
          </div>
        </div>
        <div class="graph-footer"><span>拖动空白区域探索 · 点击节点查看详情</span><div class="zoom-tools"><button aria-label="缩小图谱" :disabled="view.scale <= 0.55" @click="zoom(-0.1)">−</button><output aria-label="当前缩放">{{ Math.round(view.scale * 100) }}%</output><button aria-label="放大图谱" :disabled="view.scale >= 1.6" @click="zoom(0.1)">＋</button><button aria-label="复位图谱" @click="reset">复位</button></div></div>
      </section>
      <aside class="graph-inspector" aria-live="polite">
        <template v-if="mode === 'organization' && member">
          <p class="bh-eyebrow">MEMBER PROFILE</p><div class="inspector-avatar" :style="{ background: member.avatarColor }">{{ member.name.slice(-2) }}</div><h2>{{ member.name }}</h2><p class="inspector-role">{{ member.fictional ? memberTitle(member) : member.campus }}</p><span class="bh-tag">{{ hub.state.departments.find(item => item.id === member?.departmentId)?.name }}</span>
          <dl class="member-meta"><div><dt>院系</dt><dd>{{ member.college }}</dd></div><div><dt>校区</dt><dd>{{ member.campus }}</dd></div></dl>
          <template v-if="member.fictional"><p class="inspector-bio">{{ member.bio }}</p><blockquote v-if="member.quote">“{{ member.quote }}”</blockquote><h3>参与的项目</h3><RouterLink v-for="item in memberProjects" :key="item.id" class="related-project" :to="{ name: 'bluehub-library', query: { project: item.id } }"><span>{{ item.name }}</span><span aria-hidden="true">↗</span></RouterLink><p v-if="!memberProjects.length" class="inspector-bio">从一次活动开始，留下自己的组织足迹。</p><RouterLink class="bh-button is-primary inspector-cta" :to="{ name: 'bluehub-person', params: { memberId: member.id } }">查看个人足迹 <span aria-hidden="true">→</span></RouterLink></template>
          <template v-else><p class="roster-note">在这里认识 {{ year }} 届成员，继续连接不同届别的伙伴。</p><RouterLink class="bh-button is-soft inspector-cta" :to="{ name: 'bluehub-person', params: { memberId: member.id } }">查看成员资料 <span aria-hidden="true">→</span></RouterLink></template>
        </template>
        <template v-else-if="mode === 'projects' && project"><p class="bh-eyebrow">PROJECT CONNECTIONS</p><span class="project-emblem" :style="{ color: project.accent }">↗</span><span class="bh-tag">{{ project.stage }}</span><h2>{{ project.name }}</h2><p class="inspector-bio">{{ project.summary }}</p><h3>一起行动的人</h3><div class="project-people"><RouterLink v-for="id in project.memberIds" :key="id" :to="{ name: 'bluehub-person', params: { memberId: id } }"><span class="small-avatar" :style="{ background: hub.member(id)?.avatarColor }">{{ hub.member(id)?.name.slice(-1) }}</span>{{ hub.member(id)?.name }}</RouterLink></div><h3>项目里程碑</h3><ol class="milestones"><li v-for="milestone in project.milestones" :key="milestone.date + milestone.title"><time>{{ milestone.date }}</time><strong>{{ milestone.title }}</strong><p>{{ milestone.detail }}</p></li></ol><RouterLink class="bh-button is-primary inspector-cta" :to="{ name: 'bluehub-library', query: { project: project.id } }">浏览项目资料 · {{ projectDocs.length }} <span aria-hidden="true">→</span></RouterLink></template>
        <div v-else class="bh-empty"><span aria-hidden="true">↗</span><h2>从一个连接开始</h2><p>点击图中的成员或项目，查看它们的故事与成果。</p></div>
      </aside>
    </div>
    <p class="atlas-note">组织因人而生，经验因连接而延续。选择不同届别，沿着一条线认识下一位伙伴。</p>
  </div>
</template>

<style scoped>
.atlas-heading{display:flex;justify-content:space-between;align-items:end;gap:24px;margin-bottom:30px}.atlas-switch,.year-tabs{display:flex;gap:4px;padding:5px;border:1px solid var(--bh-line);border-radius:12px;background:#fff}.atlas-switch button,.year-tabs button{border:0;background:transparent;color:var(--bh-muted);padding:11px 18px;border-radius:8px;cursor:pointer;font-weight:600;white-space:nowrap}.atlas-switch button.active{background:var(--bh-ink);color:white}.year-tabs{border:0;padding:0;background:transparent}.year-tabs button.active{color:var(--bh-blue);background:#e9f1fc}.atlas-toolbar{display:flex;align-items:center;gap:20px;margin:0 0 18px}.atlas-search{display:flex;align-items:center;gap:10px;max-width:310px;flex:1;border-bottom:1px solid var(--bh-line);padding:9px 2px}.atlas-search>span{font-size:25px;color:var(--bh-muted)}.atlas-search input{background:none;border:0;outline:0;min-width:0;width:100%;color:var(--bh-ink);font:inherit;font-size:13px}.atlas-search:focus-within{border-color:var(--bh-blue)}.graph-legend{margin-left:auto;display:flex;align-items:center;gap:8px;color:var(--bh-muted);font-size:12px}.graph-legend i,.live-dot{width:6px;height:6px;border-radius:50%;background:var(--bh-teal);display:inline-block}.atlas-layout{display:grid;grid-template-columns:minmax(0,1fr) 292px;gap:20px;align-items:start}.graph-frame{position:relative;min-width:0;border:1px solid var(--bh-line);border-radius:16px;background:#f4f8fc;overflow:hidden}.graph-caption{display:flex;position:relative;z-index:2;align-items:center;gap:9px;padding:22px 24px 0;font-size:13px;font-weight:600;pointer-events:none}.graph-caption small{margin-left:auto;font-size:10px;font-weight:400;color:var(--bh-muted)}.graph-canvas{height:655px;overflow:hidden;cursor:grab;touch-action:none;background-image:radial-gradient(#bccfe0 1px,transparent 1px);background-size:20px 20px;outline-offset:-4px}.graph-canvas.dragging{cursor:grabbing;touch-action:none}.graph-world{width:1100px;position:relative;transform-origin:0 0}.graph-lines{position:absolute;pointer-events:none;overflow:visible}.graph-lines path{fill:none;stroke:#c5d5e5;stroke-width:1.5;transition:stroke .2s}.graph-lines path.highlighted{stroke:var(--bh-blue);stroke-width:2}.graph-root{position:absolute;top:32px;left:550px;transform:translateX(-50%);width:184px;min-height:80px;padding:12px;display:grid;grid-template-columns:42px 1fr;align-items:center;column-gap:10px;border:1px solid #c6d6e7;border-radius:12px;background:white;box-shadow:0 7px 20px #254f7410}.root-mark{grid-row:span 2;background:var(--bh-blue);color:white;border-radius:9px;height:42px;display:flex;align-items:center;justify-content:center;font-size:19px;font-weight:700;letter-spacing:-3px;padding-right:3px}.root-mark span{transform:translateY(4px);opacity:.75}.graph-root strong{font-size:17px}.graph-root small{font-size:9px;color:var(--bh-muted)}.department-node{position:absolute;top:185px;transform:translateX(-50%);width:202px;min-height:46px;background:white;border:1px solid var(--bh-line);border-radius:9px;display:flex;align-items:center;gap:9px;padding:11px 12px;font:inherit;font-size:13px;cursor:pointer;color:var(--bh-ink)}.department-node small{color:var(--bh-muted);margin-left:auto}.department-node>span:last-child{font-size:18px;color:var(--bh-muted)}.department-dot{width:7px;height:7px;border-radius:50%;background:var(--node-color,var(--bh-blue))}.member-node{position:absolute;transform:translateX(-50%);width:188px;min-height:58px;display:flex;align-items:center;gap:10px;text-align:left;border:1px solid var(--bh-line);border-radius:9px;background:white;padding:10px;font:inherit;cursor:pointer;color:var(--bh-ink);box-shadow:0 3px 8px #254f7405;transition:opacity .18s,border .18s}.member-node.selected{border-color:var(--bh-blue);box-shadow:0 0 0 3px #2864df0e}.member-node.dimmed{opacity:.4}.member-initial{height:32px;width:32px;flex-shrink:0;display:grid;place-items:center;border-radius:8px;color:white;font-size:10px}.member-node strong{font-size:12px;display:block}.member-node small{display:block;font-size:10px;max-width:104px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--bh-muted);margin-top:4px}.node-arrow{font-size:13px;margin-left:auto;color:#91a4b7}.graph-no-results{position:absolute;top:280px;left:390px;color:var(--bh-muted)}.project-node{position:absolute;transform:translateX(-50%);width:244px;display:flex;flex-direction:column;gap:12px;text-align:left;background:white;border:1px solid var(--bh-line);border-top:3px solid var(--project-accent);padding:20px;border-radius:10px;cursor:pointer;color:var(--bh-ink);font:inherit;box-shadow:0 5px 15px #142b4005}.project-node.selected{box-shadow:0 0 0 3px #2864df18;border-color:var(--project-accent)}.project-node strong{font-size:17px}.project-node>span:not(.project-domain){font-size:11px;color:var(--bh-muted);line-height:1.6}.project-domain{font-size:10px;color:var(--project-accent);font-weight:700;letter-spacing:1px}.project-node small{font-size:11px;border-top:1px solid #eef2f6;padding-top:13px;color:var(--bh-muted)}.project-node b{float:right;color:var(--project-accent)}.graph-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;border-top:1px solid var(--bh-line);background:white}.graph-footer>span{font-size:10px;color:var(--bh-muted)}.zoom-tools{display:flex;align-items:center;gap:5px;flex-shrink:0}.zoom-tools button{background:#f5f8fb;border:1px solid var(--bh-line);border-radius:5px;color:var(--bh-ink);font:inherit;padding:5px 8px;cursor:pointer;font-size:12px}.zoom-tools button:disabled{opacity:.4}.zoom-tools output{font-size:10px;min-width:36px;text-align:center;color:var(--bh-muted)}.graph-inspector{border:1px solid var(--bh-line);background:white;border-radius:16px;padding:26px 24px;min-height:600px}.inspector-avatar{width:74px;height:74px;display:grid;place-items:center;color:white;border-radius:20px;font-size:23px;margin:24px 0 18px}.graph-inspector h2{font-family:var(--bh-display,Georgia,'Songti SC',serif);font-size:27px;line-height:1.4;margin:12px 0 7px}.inspector-role{font-size:12px;color:var(--bh-muted);margin-bottom:16px}.member-meta{display:grid;gap:12px;margin:23px 0;padding:18px 0;border-block:1px solid #eef2f6}.member-meta div{display:flex;font-size:11px;gap:16px;justify-content:space-between}.member-meta dt{color:var(--bh-muted);flex-shrink:0}.member-meta dd{margin:0;text-align:right;line-height:1.6}.inspector-bio,.roster-note{font-size:12px;color:var(--bh-muted);line-height:1.9}.graph-inspector blockquote{margin:20px 0;padding:0 0 0 12px;border-left:2px solid #d8e5f7;font-family:'Songti SC',serif;font-size:14px;line-height:1.8;color:var(--bh-ink)}.graph-inspector h3{font-size:12px;margin-top:28px;margin-bottom:14px}.related-project{display:flex;justify-content:space-between;gap:8px;padding:12px 0;border-bottom:1px solid #eef2f6;color:var(--bh-ink);text-decoration:none;font-size:12px}.related-project span:last-child{color:var(--bh-blue)}.inspector-cta{width:100%;justify-content:space-between;margin-top:26px;font-size:12px}.project-emblem{display:block;font-size:50px;line-height:1.4;margin:16px 0}.project-people{display:flex;flex-wrap:wrap;gap:10px}.project-people a{display:flex;align-items:center;gap:6px;font-size:11px;text-decoration:none;color:var(--bh-ink)}.small-avatar{width:25px;height:25px;display:grid;place-items:center;border-radius:50%;color:white}.milestones{list-style:none;padding-left:13px;margin-left:3px;border-left:1px solid var(--bh-line)}.milestones li{position:relative;padding-bottom:20px}.milestones li::before{content:'';width:5px;height:5px;position:absolute;left:-16px;top:4px;background:var(--bh-blue);border-radius:50%}.milestones time{display:block;font-size:9px;color:var(--bh-muted);margin-bottom:6px}.milestones strong{font-size:11px}.milestones p{font-size:10px;line-height:1.8;color:var(--bh-muted)}.atlas-note{font-family:'Songti SC',serif;text-align:center;font-size:12px;color:var(--bh-muted);margin:30px 0}.project-count{color:var(--bh-muted);font-size:13px}button:focus-visible,a:focus-visible,.graph-canvas:focus-visible{outline:3px solid #2864df77;outline-offset:3px}@media(max-width:1100px){.atlas-layout{grid-template-columns:minmax(0,1fr) 260px}.graph-inspector{padding:24px 20px}.graph-caption small{display:none}}@media(max-width:760px){.atlas-heading{align-items:start;flex-direction:column;gap:20px}.atlas-switch{align-self:stretch}.atlas-switch button{flex:1}.atlas-toolbar{flex-wrap:wrap;gap:10px}.year-tabs{width:100%}.year-tabs button{flex:1}.atlas-search{max-width:none;min-width:180px}.graph-legend{font-size:10px}.atlas-layout{grid-template-columns:minmax(0,1fr)}.graph-canvas{height:490px}.graph-inspector{min-height:0}.graph-footer{align-items:start;padding:12px;gap:10px}.graph-footer>span{max-width:105px;line-height:1.7}.graph-caption{padding:18px 15px 0;font-size:11px}.atlas-note{line-height:1.8;padding:0 15px}}@media(prefers-reduced-motion:reduce){.member-node,.graph-lines path{transition:none}}
</style>
