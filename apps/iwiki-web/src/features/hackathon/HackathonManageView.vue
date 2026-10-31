<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from "vue";
import { api } from "@/services/api";
import { getToken } from "@/services/auth-token";
import {
  filterProjects,
  validateProjects,
  type HackathonInput,
  type HackathonRecord,
} from "./catalog";
import { useHackathonResource } from "./useHackathonResource";
import HackathonCover from "./HackathonCover.vue";
import "./hackathon.css";

const { data, loading, error, status, reload, session } = useHackathonResource(
  async () => {
    const access = await api.getHackathonAccess();
    if (!access.canManage)
      return { projects: [] as HackathonRecord[], canManage: false };
    return api.listHackathonProjects(true);
  },
);
const q = ref("");
const records = computed(
  () =>
    filterProjects(data.value?.projects ?? [], {
      q: q.value,
    }) as HackathonRecord[],
);
const draft = ref<HackathonInput>();
const originalSlug = ref("");
const version = ref(0);
const technologies = ref("");
const sections = ref<{ title: string; text: string }[]>([]);
const screenshots = ref<{ src: string; caption: string }[]>([]);
const videos = ref<{ title: string; url: string }[]>([]);
const saving = ref(false);
const saveError = ref("");
const conflict = ref(false);
const notice = ref("");
let generation = 0;
onScopeDispose(() => {
  generation++;
});
watch(
  session,
  () => {
    generation++;
    draft.value = undefined;
    originalSlug.value = "";
    saving.value = false;
    notice.value = "";
    saveError.value = "";
    conflict.value = false;
  },
  { flush: "sync" },
);
const basics = [
  { key: "name", label: "作品名称", max: 200 },
  { key: "slug", label: "作品标识（小写英文、数字与连字符）", max: 100 },
  { key: "team", label: "创作团队", max: 200 },
  { key: "edition", label: "所属届次", max: 100 },
  { key: "category", label: "作品分类", max: 100 },
] as const;
const links = [
  { key: "cover", label: "封面图片链接" },
  { key: "demoUrl", label: "在线体验链接" },
  { key: "sourceUrl", label: "源码链接" },
  { key: "documentUrl", label: "项目文档链接" },
] as const;
const statusLabels = { draft: "草稿", published: "已发布", archived: "已归档" };
function edit(record?: HackathonRecord) {
  if (saving.value) return;
  draft.value = record
    ? JSON.parse(JSON.stringify(record))
    : {
        slug: "",
        name: "",
        summary: "",
        team: "",
        edition: "",
        category: "",
        technologies: [],
        sections: [],
        status: "draft",
        sortOrder: 0,
        featured: false,
      };
  originalSlug.value = record?.slug ?? "";
  version.value = record?.version ?? 0;
  technologies.value = record?.technologies.join("\n") ?? "";
  sections.value =
    record?.sections.map((section) => ({
      title: section.title,
      text: section.paragraphs.join("\n\n"),
    })) ?? [];
  screenshots.value = record?.screenshots?.map((shot) => ({ ...shot })) ?? [];
  videos.value = record?.videos?.map((video) => ({ ...video })) ?? [];
  saveError.value = "";
  conflict.value = false;
  notice.value = "";
}
async function reread() {
  const slug = originalSlug.value;
  draft.value = undefined;
  await reload();
  const latest = data.value?.projects.find((item) => item.slug === slug);
  if (latest) edit(latest);
}
async function save() {
  if (!draft.value || saving.value || !data.value?.canManage || conflict.value)
    return;
  saveError.value = "";
  notice.value = "";
  const current = draft.value;
  const input: HackathonInput = {
    slug: current.slug.trim(),
    name: current.name.trim(),
    summary: current.summary.trim(),
    team: current.team.trim(),
    edition: current.edition.trim(),
    category: current.category.trim(),
    technologies: technologies.value
      .split("\n")
      .map((value) => value.trim())
      .filter(Boolean),
    sections: sections.value.map((section) => ({
      title: section.title.trim(),
      paragraphs: section.text
        .split(/\n\s*\n/)
        .map((value) => value.trim())
        .filter(Boolean),
    })),
    screenshots: screenshots.value.map((shot) => ({
      src: shot.src.trim(),
      caption: shot.caption.trim(),
    })),
    videos: videos.value.map((video) => ({ title: video.title.trim(), url: video.url.trim() })),
    status: current.status,
    sortOrder: Number(current.sortOrder),
    featured: Boolean(current.featured),
  };
  for (const key of [
    "award",
    "cover",
    "demoUrl",
    "sourceUrl",
    "documentUrl",
  ] as const) {
    if (current[key]?.trim()) input[key] = current[key]!.trim();
  }
  try {
    validateProjects([input]);
    if (
      input.sections.some(
        (section) => !section.title || !section.paragraphs.length,
      )
    )
      throw new Error("请填写每个介绍章节的标题和正文，或移除空章节。");
    if (!Number.isSafeInteger(input.sortOrder))
      throw new Error("排序值须为整数。");
  } catch (cause) {
    saveError.value =
      cause instanceof Error
        ? `请检查作品信息：${cause.message}`
        : "请检查必填内容及链接";
    return;
  }
  saving.value = true;
  const request = ++generation;
  const identity = session.value;
  const token = getToken();
  try {
    const saved = originalSlug.value
      ? await api.updateHackathonProject(originalSlug.value, {
          ...input,
          expectedVersion: version.value,
        })
      : await api.createHackathonProject(input);
    if (
      request !== generation ||
      identity !== session.value ||
      token !== getToken()
    )
      return;
    if (data.value)
      data.value = {
        ...data.value,
        projects: [
          ...data.value.projects.filter((item) => item.slug !== saved.slug),
          saved,
        ].sort(
          (a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug),
        ),
      };
    saving.value = false;
    edit(saved);
    notice.value = `已保存 · ${statusLabels[saved.status]}`;
  } catch (cause) {
    if (
      request !== generation ||
      identity !== session.value ||
      token !== getToken()
    )
      return;
    const code = Number((cause as { status?: number })?.status);
    conflict.value = code === 409;
    saveError.value = conflict.value
      ? "保存遇到冲突：其他管理员可能已更新此作品，或作品标识已存在。当前填写内容已保留。请重新读取最新版本后再编辑；新作品请调整标识后重试。"
      : cause instanceof Error
        ? cause.message
        : "保存失败，请重试";
    // A duplicate slug on creation is editable; existing record conflicts require a reread.
    if (!originalSlug.value) conflict.value = false;
    if (code === 403 || code === 401) {
      draft.value = undefined;
      void reload();
    }
  } finally {
    if (request === generation) saving.value = false;
  }
}
</script>

<template>
  <div class="hackathon-page hackathon-manage">
    <header class="hackathon-heading">
      <p class="hackathon-eyebrow">iWiki / 黑客松 / 管理</p>
      <h1>维护优秀作品</h1>
      <p class="hackathon-lead">
        完善作品资料，核实内容后发布。草稿与归档作品仅管理员可见。
      </p>
    </header>
    <div v-if="loading" class="hackathon-empty" role="status">
      正在读取作品和管理权限…
    </div>
    <div v-else-if="error" class="hackathon-empty" role="alert">
      <h2>{{ status === 403 ? "没有作品管理权限" : "作品暂时无法加载" }}</h2>
      <p>{{ error }}</p>
      <button class="hackathon-button" data-retry @click="reload">重试</button>
    </div>
    <div v-else-if="!data?.canManage" class="hackathon-empty">
      <h2>没有作品管理权限</h2>
      <p>请联系当前组织管理员维护作品资料。</p>
    </div>
    <template v-else>
      <div class="hackathon-manage__toolbar">
        <label class="hackathon-search"
          ><span class="hackathon-sr-only">搜索管理作品</span
          ><input v-model="q" type="search" placeholder="搜索作品、团队或技术"
        /></label>
        <button
          class="hackathon-button hackathon-button--primary"
          type="button"
          data-new-project
          :disabled="saving"
          @click="edit()"
        >
          ＋ 新增作品
        </button>
      </div>
      <p class="hackathon-results">
        {{ records.length }} 件作品 · 排序值越小越靠前
      </p>
      <div class="hackathon-manage__layout">
        <aside class="hackathon-manage__list" aria-label="作品管理列表">
          <p v-if="!records.length" class="hackathon-manage__muted">
            {{ q ? "没有匹配的作品" : "还没有作品，点击新增开始整理。" }}
          </p>
          <button
            v-for="item in records"
            :key="item.slug"
            class="hackathon-manage__item"
            type="button"
            data-edit-project
            :aria-pressed="originalSlug === item.slug"
            :disabled="saving"
            @click="edit(item)"
          >
            <strong>{{ item.name }}</strong
            ><span>{{ item.team }} · {{ item.edition }}</span>
            <small
              >{{ statusLabels[item.status] }} · 排序 {{ item.sortOrder
              }}{{ item.featured ? " · 首页推荐" : "" }}</small
            >
          </button>
        </aside>
        <section class="hackathon-manage__editor" aria-label="作品编辑">
          <p v-if="!draft" class="hackathon-manage__muted">
            选择左侧作品编辑，或新增一件作品。
          </p>
          <form v-else @submit.prevent="save">
            <div class="hackathon-manage__editor-heading">
              <h2>{{ originalSlug ? "编辑作品" : "新增作品" }}</h2>
              <span>{{ originalSlug ? `版本 ${version}` : "尚未保存" }}</span>
            </div>
            <p v-if="notice" role="status" class="hackathon-manage__notice">
              {{ notice }}
            </p>
            <div v-if="saveError" role="alert" class="hackathon-manage__error">
              <p>{{ saveError }}</p>
              <button
                v-if="conflict"
                class="hackathon-button"
                type="button"
                data-reload-latest
                :disabled="saving"
                @click="reread"
              >
                重新读取最新版本（替换当前填写内容）
              </button>
            </div>
            <fieldset :disabled="saving">
              <legend class="hackathon-sr-only">作品信息</legend>
              <div class="hackathon-manage__fields">
                <label v-for="item in basics" :key="item.key"
                  >{{ item.label }} <span aria-hidden="true">*</span
                  ><input
                    v-model="draft[item.key]"
                    :data-field="item.key"
                    required
                    :maxlength="item.max"
                    :disabled="item.key === 'slug' && !!originalSlug"
                    :pattern="
                      item.key === 'slug' ? '[a-z0-9]+(-[a-z0-9]+)*' : undefined
                    "
                /></label>
                <label
                  >获奖信息<input
                    v-model="draft.award"
                    data-field="award"
                    maxlength="500"
                    placeholder="没有奖项可留空"
                /></label>
                <label class="hackathon-manage__wide"
                  >作品简介 *<textarea
                    v-model="draft.summary"
                    data-field="summary"
                    required
                    maxlength="4000"
                    rows="3"
                  />
                </label>
                <label class="hackathon-manage__wide"
                  >使用的技术<textarea
                    v-model="technologies"
                    data-field="technologies"
                    rows="3"
                    placeholder="每行一项，例如 Vue"
                  />
                </label>
              </div>
              <h3>封面与链接</h3>
              <p class="hackathon-manage__hint">
                可填写 HTTPS
                地址或站内路径。没有资料时留空，封面将自动使用文字占位。
              </p>
              <div class="hackathon-manage__fields">
                <label v-for="item in links" :key="item.key"
                  >{{ item.label
                  }}<input
                    v-model="draft[item.key]"
                    :data-field="item.key"
                    maxlength="2048"
                    placeholder="https://… 或 /…"
                /></label>
              </div>
              <div v-if="draft.cover" class="hackathon-manage__cover">
                <HackathonCover
                  :src="draft.cover"
                  :name="draft.name || '封面预览'"
                />
              </div>
              <h3>演示视频</h3>
              <p class="hackathon-manage__hint">支持 MP4、WebM 等视频文件直链或集市视频链接，最多 10 段。在线体验地址请填在上方。</p>
              <div v-for="(video, index) in videos" :key="index" class="hackathon-manage__group">
                <label>视频 {{ index + 1 }} 标题<input v-model="video.title" :data-field="`video-title-${index}`" maxlength="200" required /></label>
                <label>视频链接<input v-model="video.url" :data-field="`video-url-${index}`" maxlength="2048" placeholder="https://… 或 /api/uploads/files/…" required /></label>
                <button class="hackathon-button" type="button" @click="videos.splice(index, 1)">移除此视频</button>
              </div>
              <button class="hackathon-button" type="button" data-add-video :disabled="videos.length >= 10" @click="videos.push({ title: '', url: '' })">＋ 添加演示视频</button>
              <h3>详细介绍</h3>
              <p class="hackathon-manage__hint">
                按章节填写。正文用空行分段；没有内容的章节请移除。
              </p>
              <div
                v-for="(section, index) in sections"
                :key="index"
                class="hackathon-manage__group"
              >
                <label
                  >章节 {{ index + 1 }} 标题<input
                    v-model="section.title"
                    :data-field="`section-title-${index}`"
                    maxlength="200"
                    required
                /></label>
                <label
                  >正文<textarea
                    v-model="section.text"
                    :data-field="`section-paragraphs-${index}`"
                    rows="5"
                    required
                  />
                </label>
                <button
                  class="hackathon-button"
                  type="button"
                  @click="sections.splice(index, 1)"
                >
                  移除此章节
                </button>
              </div>
              <button
                class="hackathon-button"
                type="button"
                data-add-section
                :disabled="sections.length >= 30"
                @click="sections.push({ title: '', text: '' })"
              >
                ＋ 添加介绍章节
              </button>
              <h3>作品截图</h3>
              <div
                v-for="(shot, index) in screenshots"
                :key="index"
                class="hackathon-manage__group"
              >
                <label
                  >截图 {{ index + 1 }} 链接<input
                    v-model="shot.src"
                    :data-field="`screenshot-src-${index}`"
                    maxlength="2048"
                    required
                    placeholder="https://… 或 /…"
                /></label>
                <label
                  >图片说明<input
                    v-model="shot.caption"
                    :data-field="`screenshot-caption-${index}`"
                    maxlength="500"
                    required
                /></label>
                <button
                  class="hackathon-button"
                  type="button"
                  @click="screenshots.splice(index, 1)"
                >
                  移除此截图
                </button>
              </div>
              <button
                class="hackathon-button"
                type="button"
                data-add-screenshot
                :disabled="screenshots.length >= 30"
                @click="screenshots.push({ src: '', caption: '' })"
              >
                ＋ 添加截图
              </button>
              <h3>发布设置</h3>
              <div class="hackathon-manage__fields">
                <label
                  >作品状态<select v-model="draft.status" data-field="status">
                    <option value="draft">草稿 · 暂不公开</option>
                    <option value="published">发布 · 组织成员可见</option>
                    <option value="archived">归档 · 从展厅下架</option>
                  </select></label
                >
                <label
                  >排序值<input
                    v-model.number="draft.sortOrder"
                    data-field="sortOrder"
                    type="number"
                    min="-1000000"
                    max="1000000"
                    step="1"
                    required
                /></label>
                <label class="hackathon-manage__checkbox"
                  ><input
                    v-model="draft.featured"
                    data-field="featured"
                    type="checkbox"
                  />
                  首页推荐</label
                >
              </div>
              <p class="hackathon-manage__hint">
                推荐仅对已发布作品生效；多件推荐作品按排序值选取首页展示。
              </p>
              <div class="hackathon-manage__save">
                <button
                  class="hackathon-button hackathon-button--primary"
                  type="submit"
                  :disabled="saving || conflict"
                >
                  {{ saving ? "正在保存…" : "保存作品" }}</button
                ><span>必填项标注 *。保存后立即生效。</span>
              </div>
            </fieldset>
          </form>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.hackathon-manage__toolbar,
.hackathon-manage__editor-heading,
.hackathon-manage__save {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.hackathon-manage__toolbar {
  margin-top: 24px;
}
.hackathon-manage__layout {
  display: grid;
  grid-template-columns: 260px minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}
.hackathon-manage__list {
  display: grid;
  gap: 10px;
}
.hackathon-manage__item {
  text-align: left;
  display: grid;
  gap: 7px;
  width: 100%;
  padding: 16px;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-surface, #fff);
  color: var(--iwiki-fg);
  cursor: pointer;
}
.hackathon-manage__item[aria-pressed="true"] {
  border-color: var(--iwiki-primary, #2353a0);
  background: var(--iwiki-bg, #f3f7fc);
}
.hackathon-manage__item span,
.hackathon-manage__item small,
.hackathon-manage__hint,
.hackathon-manage__muted,
.hackathon-manage__editor-heading > span,
.hackathon-manage__save > span {
  font-size: 12px;
  color: var(--iwiki-text-muted, #667085);
  line-height: 1.7;
}
.hackathon-manage__editor {
  padding: 24px;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius);
  min-width: 0;
}
.hackathon-manage__editor h2 {
  font-size: 20px;
  margin: 0;
}
.hackathon-manage__editor h3 {
  font-size: 15px;
  margin: 28px 0 12px;
}
.hackathon-manage__editor fieldset {
  border: 0;
  margin: 20px 0 0;
  padding: 0;
  min-width: 0;
}
.hackathon-manage__fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.hackathon-manage__wide {
  grid-column: 1/-1;
}
.hackathon-manage__editor label {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
  min-width: 0;
}
.hackathon-manage__editor input,
.hackathon-manage__editor textarea,
.hackathon-manage__editor select {
  box-sizing: border-box;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--iwiki-border);
  border-radius: 5px;
  font: inherit;
  color: var(--iwiki-fg);
  background: var(--iwiki-surface, #fff);
  min-width: 0;
}
.hackathon-manage__editor textarea {
  resize: vertical;
  line-height: 1.7;
}
.hackathon-manage__editor input:focus-visible,
.hackathon-manage__editor textarea:focus-visible,
.hackathon-manage__editor select:focus-visible {
  outline: 2px solid var(--iwiki-primary, #2353a0);
  outline-offset: 2px;
}
.hackathon-manage__editor input:disabled {
  opacity: 0.65;
}
.hackathon-manage__editor .hackathon-manage__checkbox {
  flex-direction: row;
  align-items: center;
}
.hackathon-manage__checkbox input {
  width: 16px;
  height: 16px;
}
.hackathon-manage__group {
  display: grid;
  gap: 12px;
  border: 1px solid var(--iwiki-border);
  padding: 16px;
  border-radius: 6px;
  margin-bottom: 12px;
}
.hackathon-manage__group button {
  justify-self: start;
}
.hackathon-manage__cover {
  max-width: 240px;
  margin-top: 16px;
}
.hackathon-manage__save {
  margin-top: 24px;
  justify-content: flex-start;
}
.hackathon-manage__error {
  padding: 12px 16px;
  background: #fff2ef;
  color: #a33828;
  border-radius: 6px;
  font-size: 13px;
  line-height: 1.7;
}
.hackathon-manage__notice {
  padding: 12px 16px;
  background: #eaf6ef;
  color: #276640;
  border-radius: 6px;
  font-size: 13px;
}
.hackathon-manage button:disabled {
  cursor: default;
  opacity: 0.55;
}
@media (max-width: 900px) {
  .hackathon-manage__layout {
    grid-template-columns: 200px minmax(0, 1fr);
    gap: 16px;
  }
  .hackathon-manage__fields {
    grid-template-columns: 1fr;
  }
  .hackathon-manage__editor {
    padding: 18px;
  }
}
@media (max-width: 640px) {
  .hackathon-manage__layout {
    grid-template-columns: 1fr;
  }
  .hackathon-manage__list {
    max-height: 240px;
    overflow: auto;
  }
  .hackathon-manage__toolbar .hackathon-search {
    width: 100%;
  }
  .hackathon-manage__editor {
    padding: 16px;
  }
}
</style>
