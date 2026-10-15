<script setup lang="ts">
import {computed,watch,nextTick,ref} from 'vue';
import {useRoute} from 'vue-router';
import {useBlueHub} from './store';
import type {Role} from './types';
import BlueHubIcon from './BlueHubIcon.vue';
import './bluehub.css';
const {state,setRole}=useBlueHub();
const route=useRoute();const main=ref<HTMLElement>();
const active=computed(()=>String(route.name||''));
const links=[{name:'bluehub-home',label:'概览',icon:'home'},{name:'bluehub-person',label:'个人足迹',icon:'people',params:{memberId:'lin'}},{name:'bluehub-atlas',label:'组织图谱',icon:'graph'},{name:'bluehub-library',label:'传承书房',icon:'book'}];
watch(()=>route.path,async()=>{await nextTick();main.value?.focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});});
function switchRole(e:Event){setRole((e.target as HTMLSelectElement).value as Role);}
</script>
<template>
<div class="bh-app">
 <a class="bh-skip" href="#bh-main">跳到主要内容</a>
 <header class="bh-header">
  <RouterLink class="bh-brand" :to="{name:'bluehub-home'}" aria-label="Blue Hub 组织传承空间首页"><span class="bh-brand-mark"><i/><i/><i/><i/></span><span><strong>BLUE HUB<span class="bh-brand-dot">®</span></strong><small>iWiki · 组织传承空间</small></span></RouterLink>
  <nav class="bh-nav" aria-label="传承空间导航"><RouterLink v-for="link in links" :key="link.name" :to="{name:link.name,params:link.params}" :class="{'is-active':active===link.name||(link.name==='bluehub-person'&&active==='bluehub-report')||(link.name==='bluehub-library'&&active==='bluehub-document')}" :aria-current="active===link.name?'page':undefined"><BlueHubIcon :name="link.icon" :size="17"/><span>{{link.label}}</span></RouterLink></nav>
  <div class="bh-session"><span class="bh-semester"><i/>2028 秋季</span><label class="bh-role"><span class="bh-avatar bh-avatar--small">{{state.role==='teacher'?'师':state.role==='visitor'?'访':'林'}}</span><span class="bh-sr-only">当前视角</span><select :value="state.role" @change="switchRole"><option value="student">林予安 · 成员</option><option value="teacher">指导教师</option><option value="visitor">访客浏览</option></select></label></div>
 </header>
 <p v-if="state.storageError" class="bh-storage-error" role="alert">{{state.storageError}}</p>
 <main id="bh-main" ref="main" tabindex="-1" class="bh-main"><RouterView v-slot="{Component}"><Transition name="bh-page" mode="out-in"><component :is="Component" :key="route.path"/></Transition></RouterView></main>
 <footer class="bh-footer"><span class="bh-footer-word">BLUE HUB <i>从一次相遇，到一路同行。</i></span><span>记录个人成长 · 连接创业实践 · 传承组织经验</span><RouterLink to="/home">返回 iWiki <BlueHubIcon name="arrow" :size="15"/></RouterLink></footer>
</div>
</template>
