<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import CourseBrand from '@/components/course-resources/CourseBrand.vue';
import { useOrganizationModal } from '@/composables/organization-work/useOrganizationModal';
import { MILITARY_KINDS, normalizeMilitaryQuery } from '@/composables/military/military-route';
import { militaryBank } from '@/utils/military/bank';

const props = defineProps<{open?: boolean}>();
const emit = defineEmits<{close: []}>();
const route = useRoute();
const sidebar = ref<HTMLElement|null>(null);
const mobile = ref(window.innerWidth <= 900);
const selection = computed(() => normalizeMilitaryQuery(route.query));
const categories = [ {id:'chapter',title:'章节'}, {id:'paper',title:'期末真题'}, {id:'appendix',title:'回忆卷'} ];
function resized() { mobile.value=window.innerWidth<=900; }
onMounted(() => window.addEventListener('resize',resized));
onBeforeUnmount(() => window.removeEventListener('resize',resized));
const modal = useOrganizationModal(() => props.open===true && mobile.value,sidebar,()=>emit('close'), {
  dismissBackdrop:()=>document.querySelector<HTMLElement>('[data-military-dismiss-backdrop]'),
});
</script>

<template>
  <aside id="military-navigation" ref="sidebar" class="military-navigation" :class="{'military-navigation--open':open}"
    :role="open&&mobile?'dialog':undefined" :aria-modal="open&&mobile?true:undefined" aria-label="军理导航" tabindex="-1" @keydown="modal.handleKeydown">
    <div class="military-navigation__brand"><CourseBrand/><button type="button" class="military-navigation__close" aria-label="关闭军理导航" @click="emit('close')">×</button></div>
    <div class="military-navigation__title"><strong>军理学习</strong><small>选择题与学习资料</small></div>
    <nav aria-label="军理功能">
      <RouterLink data-section="practice" class="military-navigation__section" :aria-current="selection.section==='practice'?'page':undefined"
        :to="{path:'/military',query:{section:'practice',group:selection.group,scope:'all'}}" @click="emit('close')">选择题刷题</RouterLink>
      <div v-if="selection.section==='practice'" class="military-navigation__tree">
        <RouterLink :to="{path:'/military',query:{section:'practice',group:selection.group,scope:'wrong'}}" :aria-current="selection.scope==='wrong'?'page':undefined" @click="emit('close')">错题复习 · 当前章节 / 试卷</RouterLink>
        <div v-for="category in categories" :key="category.id">
          <p>{{ category.title }}</p>
          <RouterLink v-for="group in militaryBank.groups.filter(g=>g.category===category.id)" :key="group.id"
            :to="{path:'/military',query:{section:'practice',group:group.id,scope:'all'}}" :aria-current="selection.group===group.id&&selection.scope==='all'?'page':undefined" @click="emit('close')">{{ group.title }}<small>{{ group.count }}</small></RouterLink>
        </div>
      </div>
      <RouterLink data-section="resources" class="military-navigation__section" :aria-current="selection.section==='resources'?'page':undefined" :to="{path:'/military',query:{section:'resources'}}" @click="emit('close')">资料上传</RouterLink>
      <div v-if="selection.section==='resources'" class="military-navigation__tree">
        <RouterLink :to="{path:'/military',query:{section:'resources'}}" :aria-current="!selection.kind?'page':undefined" @click="emit('close')">全部资料</RouterLink>
        <RouterLink v-for="kind in MILITARY_KINDS" :key="kind" :to="{path:'/military',query:{section:'resources',kind}}" :aria-current="selection.kind===kind?'page':undefined" @click="emit('close')">{{ kind }}</RouterLink>
      </div>
    </nav>
  </aside>
</template>

<style scoped>
.military-navigation{display:flex;flex-direction:column;flex:none;width:224px;height:100dvh;position:sticky;top:0;align-self:flex-start;box-sizing:border-box;background:#fafbfd;border-right:1px solid var(--course-topic-line);z-index:41;font-family:var(--course-topic-font);overflow:auto}
.military-navigation__brand{display:flex;align-items:center;flex:none;height:62px;padding:0 25px;border-bottom:1px solid var(--course-topic-line);background:#fff}
.military-navigation__title{padding:27px 25px 22px}.military-navigation__title strong{display:block;color:var(--course-topic-ink);font-size:13px}.military-navigation__title small{display:block;color:var(--course-topic-muted);font-size:10px;margin-top:5px}
nav{padding:0 17px 24px}.military-navigation a{display:block;padding:10px;border-radius:6px;color:#6c7d94;text-decoration:none;font-size:12px;line-height:1.7;overflow-wrap:anywhere}.military-navigation a:hover{background:#edf2fa}.military-navigation a[aria-current=page]{color:var(--course-topic-blue);background:var(--course-topic-soft)}
.military-navigation__section{font-weight:600;margin:5px 0}.military-navigation__tree{padding:0 0 10px 9px}.military-navigation__tree a{padding:7px 9px;font-size:11px}.military-navigation__tree p{font-size:10px;color:var(--course-topic-muted);margin:15px 9px 4px}.military-navigation__tree small{float:right;margin-left:5px;color:var(--course-topic-muted)}
.military-navigation__close{display:none}.military-navigation :focus-visible{outline:2px solid var(--course-topic-blue);outline-offset:2px}
@media(max-width:900px){.military-navigation{display:none;position:fixed;inset:0 auto 0 0;width:min(260px,85vw);z-index:50;box-shadow:10px 0 35px #243b5917}.military-navigation--open{display:flex}.military-navigation__brand{height:53px;padding:0 17px}.military-navigation__close{display:block;margin-left:auto;border:0;background:none;font-size:24px;color:var(--course-topic-muted);cursor:pointer}}
</style>
