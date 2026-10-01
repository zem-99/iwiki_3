<script setup lang="ts">
/** 简历阅读端：一张 A4 纸，版式与导出的 PDF 完全一致 */
import { computed, ref } from 'vue';
import { parseResumeConfig } from '@/types/resume';
import ResumeContactIcon from '@/components/ResumeContactIcon.vue';
import { useResumePhotoFit } from '@/composables/useResumePhotoFit';
import '@/styles/resume-sheet.css';

const props = defineProps<{ config?: Record<string, unknown> }>();
const resume = computed(() => parseResumeConfig(props.config));

/** 照片按抬头文字高度自适应（照片底边不再比文字低出一大截） */
const head = ref<HTMLElement | null>(null);
const { headStyle, onPhotoLoad } = useResumePhotoFit(head);

const contacts = computed(() => resume.value.contacts.filter((contact) => contact.text.trim()));
</script>

<template>
  <article class="resume-sheet">
    <header
      ref="head"
      class="resume-sheet__head"
      :class="{ 'resume-sheet__head--photo': resume.profile.photoUrl }"
      :style="resume.profile.photoUrl ? headStyle : undefined"
    >
      <img
        v-if="resume.profile.photoUrl"
        class="resume-sheet__photo"
        :src="resume.profile.photoUrl"
        alt="照片"
        @load="onPhotoLoad"
      />
      <h1 class="resume-sheet__name">{{ resume.profile.name || '未命名简历' }}</h1>
      <p v-if="contacts.length" class="resume-sheet__contacts">
        <template v-for="(contact, index) in contacts" :key="contact.id">
          <a
            v-if="contact.href"
            class="resume-sheet__contact"
            :href="contact.href"
            target="_blank"
            rel="noopener noreferrer"
          >
            <ResumeContactIcon :kind="contact.kind" />
            {{ contact.text }}
          </a>
          <span v-else class="resume-sheet__contact">
            <ResumeContactIcon :kind="contact.kind" />
            {{ contact.text }}
          </span>
        </template>
      </p>
    </header>

    <div class="resume-sheet__body">
      <section v-for="section in resume.sections" :key="section.id" class="resume-sheet__section">
        <h2 class="resume-sheet__section-title">{{ section.title || '未命名分区' }}</h2>

        <template v-for="entry in section.items" :key="entry.id">
          <!-- resume_item：机构/学位 与 专业/时间 两列 -->
          <div v-if="entry.type === 'item'" class="resume-sheet__entry">
            <p class="resume-sheet__line">
              <strong>{{ entry.title }}</strong>
              <span v-if="entry.subtitle" class="resume-sheet__right">{{ entry.subtitle }}</span>
            </p>
            <p v-if="entry.detail || entry.period" class="resume-sheet__line resume-sheet__line--sub">
              <span>{{ entry.detail }}</span>
              <span v-if="entry.period" class="resume-sheet__right">{{ entry.period }}</span>
            </p>
            <p v-if="entry.text" class="resume-sheet__text">{{ entry.text }}</p>
          </div>

          <!-- resume_desc：标签加粗 + 内容 -->
          <p v-else-if="entry.type === 'desc'" class="resume-sheet__bullet">
            <strong>{{ entry.title }}</strong><template v-if="entry.title && entry.text">：</template>{{ entry.text }}
          </p>

          <!-- 自由条目 -->
          <p v-else class="resume-sheet__bullet">{{ entry.text }}</p>
        </template>
      </section>
    </div>
  </article>
</template>
