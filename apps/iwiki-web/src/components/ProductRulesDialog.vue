<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import rules from '@/data/product-rules.json';
import { useProductRules } from '@/composables/useProductRules';

const { open, closeRules } = useProductRules();
const panel = ref<HTMLElement>(), content = ref<HTMLElement>(), closeButton = ref<HTMLButtonElement>();
let locked = false, previousFocus: HTMLElement | null = null;
let previousBodyOverflow = '', previousHtmlOverflow = '', previousAppInert = false;
let appRoot: HTMLElement | null = null;

function unlock() {
  if (!locked) return;
  document.body.style.overflow = previousBodyOverflow;
  document.documentElement.style.overflow = previousHtmlOverflow;
  if (appRoot) appRoot.inert = previousAppInert;
  locked = false;
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
}
watch(open, async visible => {
  if (!visible) { unlock(); return; }
  if (!locked) {
    previousFocus = document.activeElement as HTMLElement | null;
    previousBodyOverflow = document.body.style.overflow;
    previousHtmlOverflow = document.documentElement.style.overflow;
    appRoot = document.getElementById('app');
    previousAppInert = appRoot?.inert ?? false;
    if (appRoot) appRoot.inert = true;
    document.body.style.overflow = document.documentElement.style.overflow = 'hidden';
    locked = true;
  }
  await nextTick();
  if (open.value) { if (content.value) content.value.scrollTop = 0; closeButton.value?.focus({ preventScroll: true }); }
}, { immediate: true });
onBeforeUnmount(unlock);

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRules(); return; }
  if (event.key !== 'Tab') return;
  const buttons = Array.from(panel.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
  const first = buttons[0], last = buttons.at(-1);
  if (!first) { event.preventDefault(); panel.value?.focus(); return; }
  if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.value)) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}
function jumpTo(id: string) {
  content.value?.querySelector<HTMLElement>(`#${id}`)?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="product-rules-overlay" data-product-rules-overlay @click.self="closeRules" @keydown="onKeydown">
      <section ref="panel" class="product-rules-dialog" role="dialog" aria-modal="true" aria-labelledby="product-rules-title" tabindex="-1">
        <header class="product-rules-dialog__header">
          <span><span class="product-rules-dialog__dot" aria-hidden="true" />学院开发产品守则</span>
          <button ref="closeButton" type="button" class="product-rules-dialog__close" aria-label="关闭守则" @click="closeRules">关闭 <span aria-hidden="true">×</span></button>
        </header>
        <div ref="content" class="product-rules-dialog__scroll">
          <article class="product-rules-document">
            <div class="product-rules-document__title">
              <p class="product-rules-document__eyebrow">共同建设 · 友善交流</p>
              <h1 id="product-rules-title">{{ rules.title }}</h1>
              <p class="product-rules-document__date">{{ rules.signature.date }}</p>
            </div>
            <div class="product-rules-document__intro">
              <p class="product-rules-document__salutation">{{ rules.salutation }}</p>
              <p v-for="paragraph in rules.introduction" :key="paragraph">{{ paragraph }}</p>
            </div>
            <nav class="product-rules-document__navigation" aria-label="守则快速定位">
              <button v-for="section in rules.sections" :key="section.id" type="button" @click="jumpTo(section.id)">{{ section.heading.split('、')[1]?.split('，')[0] }}</button>
            </nav>
            <section v-for="(section, index) in rules.sections" :id="section.id" :key="section.id" class="product-rules-document__section" :aria-labelledby="`${section.id}-title`">
              <div class="product-rules-document__section-heading"><span aria-hidden="true">{{ String(index + 1).padStart(2, '0') }}</span><h2 :id="`${section.id}-title`">{{ section.heading }}</h2></div>
              <p v-for="paragraph in section.paragraphs" :key="paragraph">{{ paragraph }}</p>
            </section>
            <section class="product-rules-document__conclusion" aria-labelledby="product-rules-conclusion-title">
              <h2 id="product-rules-conclusion-title">{{ rules.conclusion.heading }}</h2>
              <p v-for="paragraph in rules.conclusion.paragraphs" :key="paragraph">{{ paragraph }}</p>
            </section>
            <footer class="product-rules-document__signature"><p>{{ rules.signature.author }}</p><p>{{ rules.signature.date }}</p></footer>
          </article>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.product-rules-overlay{position:fixed;inset:0;z-index:1600;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:rgb(15 23 42 / 42%);backdrop-filter:blur(5px);overscroll-behavior:contain}
.product-rules-dialog{width:100%;max-width:860px;max-height:calc(100vh - 48px);max-height:min(900px,calc(100dvh - 48px));display:flex;flex-direction:column;min-height:0;background:#fff;border:1px solid #e2e8f0;border-radius:18px;box-shadow:0 24px 80px #0f172a30;color:#334155;font-family:var(--iwiki-font);outline:none}
.product-rules-dialog__header{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:60px;padding:6px 20px;box-sizing:border-box;border-bottom:1px solid #edf1f6;background:#fff;border-radius:18px 18px 0 0}.product-rules-dialog__header>span{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600;color:#71809a}.product-rules-dialog__dot{width:6px;height:6px;border-radius:50%;background:#3370ff}.product-rules-dialog__close{display:flex;align-items:center;justify-content:center;gap:10px;flex:none;min-width:78px;min-height:44px;padding:4px 12px;border:0;border-radius:8px;background:#f2f5fa;color:#475569;font:inherit;font-size:13px;cursor:pointer}.product-rules-dialog__close span{font-size:24px;line-height:1}.product-rules-dialog__close:hover{background:#e9eef8}.product-rules-dialog button:focus-visible{outline:2px solid #3370ff;outline-offset:2px}
.product-rules-dialog__scroll{min-height:0;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;border-radius:0 0 18px 18px;scrollbar-gutter:stable}
.product-rules-document{max-width:704px;margin:0 auto;padding:36px 32px 40px;box-sizing:border-box;font-size:15px;line-height:1.95;overflow-wrap:anywhere}.product-rules-document p{margin:0 0 14px}.product-rules-document__title{margin-bottom:28px}.product-rules-document__eyebrow{font-size:11px;font-weight:600;letter-spacing:.14em;color:#3370ff}.product-rules-document h1{font-size:30px;line-height:1.45;letter-spacing:-.03em;font-weight:750;color:#172943;margin:8px 0 12px;text-wrap:balance}.product-rules-document__date{font-size:12px;color:#93a0b2}.product-rules-document__intro{padding:20px 22px 6px;background:#f6f8fc;border:1px solid #e9eef7;border-radius:12px;color:#59687e;font-size:14px}.product-rules-document__salutation{font-weight:600;color:#354c70}
.product-rules-document__navigation{display:flex;gap:8px;flex-wrap:wrap;margin:24px 0 32px}.product-rules-document__navigation button{min-height:44px;padding:6px 11px;border:1px solid #e4eaf5;border-radius:7px;background:#fff;color:#536d97;font:inherit;font-size:12px;cursor:pointer}.product-rules-document__navigation button:hover{border-color:#b9ccef;background:#f5f8ff}
.product-rules-document__section{scroll-margin-top:24px;padding-bottom:20px;margin-bottom:24px;border-bottom:1px solid #edf1f7}.product-rules-document__section-heading{display:flex;align-items:flex-start;gap:12px;margin:0 0 14px}.product-rules-document__section-heading>span{display:grid;place-items:center;flex:none;width:30px;height:30px;border-radius:8px;background:#edf3ff;color:#3370ff;font-size:11px;font-weight:700;margin-top:2px}.product-rules-document h2{margin:0;font-size:18px;line-height:1.8;font-weight:650;color:#243b60}.product-rules-document__section p:last-child{margin-bottom:0}.product-rules-document__conclusion{padding-top:4px}.product-rules-document__conclusion h2{margin-bottom:16px}.product-rules-document__signature{text-align:right;margin-top:28px;padding-top:16px;color:#71809a;font-size:13px}.product-rules-document__signature p{margin:0}
@media(max-width:640px){.product-rules-overlay{padding:0;align-items:stretch}.product-rules-dialog{max-width:none;height:100vh;height:100dvh;max-height:100vh;max-height:100dvh;border:0;border-radius:0}.product-rules-dialog__header{border-radius:0;min-height:calc(60px + env(safe-area-inset-top));padding:calc(6px + env(safe-area-inset-top)) 14px 6px}.product-rules-dialog__header>span{font-size:11px}.product-rules-dialog__scroll{border-radius:0;scrollbar-gutter:auto}.product-rules-document{padding:26px 20px calc(32px + env(safe-area-inset-bottom));font-size:15px;line-height:1.95}.product-rules-document h1{font-size:25px;margin-top:10px}.product-rules-document__title{margin-bottom:22px}.product-rules-document__intro{padding:16px 16px 2px;font-size:14px}.product-rules-document__navigation{gap:6px;margin:20px 0 28px}.product-rules-document__navigation button{padding:6px 9px}.product-rules-document h2{font-size:17px;line-height:1.75}.product-rules-document__section-heading{gap:10px}.product-rules-document__section-heading>span{width:26px;height:26px;margin-top:2px}.product-rules-document__section{scroll-margin-top:18px}}
</style>
