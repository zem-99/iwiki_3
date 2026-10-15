<script setup lang="ts">
import {computed,ref} from 'vue';
import {useRoute} from 'vue-router';
import {ORGANIZATION_SECTIONS,normalizeOrganizationQuery} from '@/composables/organization-work/organization-route';
import {useOrganizationModal} from '@/composables/organization-work/useOrganizationModal';
import type {OrganizationClient} from '@/types/organization-work';
const props=defineProps<{open?:boolean;client?:OrganizationClient}>();const emit=defineEmits<{close:[]}>();
const route=useRoute();
const sidebar=ref<HTMLElement|null>(null);const modal=useOrganizationModal(()=>props.open===true,sidebar,()=>emit('close'),{dismissBackdrop:()=>document.querySelector<HTMLElement>('[data-organization-dismiss-backdrop]')});
const query=computed(()=>normalizeOrganizationQuery(route.query));
</script>
<template>
 <aside id="organization-navigation" ref="sidebar" class="organization-navigation topic-navigation" :class="{'organization-navigation--open':open,'is-open':open}" tabindex="-1" @keydown="modal.handleKeydown">
  <button class="topic-navigation__close" aria-label="关闭组织工作导航" @click="$emit('close')">×</button>
  <div class="topic-navigation__heading"><span class="topic-navigation__icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="8" cy="8" r="3"/><path d="M2 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 4 5"/></svg></span><div><strong>组织工作传承库</strong><small>学生工作知识空间</small></div></div>
  <nav aria-label="组织工作导航">
   <template v-for="section in ORGANIZATION_SECTIONS" :key="section.id">
    <RouterLink :data-section="section.id" :to="{path:'/student-work',query:{section:section.id}}" class="organization-navigation__section" :aria-current="query.section===section.id?'page':undefined" @click="$emit('close')"><svg viewBox="0 0 24 24" aria-hidden="true"><path v-if="section.id==='plans'" d="M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4"/><path v-else-if="section.id==='methods'" d="M4 5h7v15H4zM13 5h7v15h-7z"/><path v-else-if="section.id==='notices'" d="M4 4h16v13H9l-5 4zM8 8h8M8 12h5"/><path v-else d="M3 4h18v16H3zM3 16l5-5 4 4 4-6 5 7"/></svg>{{section.name}}</RouterLink>

   </template>
  </nav>
 </aside>
</template>
