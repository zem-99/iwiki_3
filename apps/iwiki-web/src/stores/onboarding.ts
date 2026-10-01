import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { api, type OnboardingSettings } from '@/services/api';

export const ONBOARDING_STEP_COUNT = 7;
export const ONBOARDING_LAST_STEP = ONBOARDING_STEP_COUNT - 1;

function clampStep(step: number) {
  return Math.max(0, Math.min(ONBOARDING_LAST_STEP, Math.trunc(step)));
}

export const useOnboardingStore = defineStore('onboarding', () => {
  const loaded = ref(false);
  const open = ref(false);
  const completed = ref(false);
  const step = ref(0);
  const source = ref<'auto' | 'manual' | null>(null);
  const saving = ref(false);
  let autoTimer: number | null = null;
  let loadPromise: Promise<void> | null = null;

  const isLastStep = computed(() => step.value >= ONBOARDING_LAST_STEP);

  async function save(patch: Partial<OnboardingSettings>) {
    saving.value = true;
    try {
      const { settings } = await api.updateMeSettings(patch);
      completed.value = settings.onboardingCompleted;
      step.value = clampStep(settings.onboardingStep);
    } catch {
      // The local state remains usable even if a transient preference write fails.
    } finally {
      saving.value = false;
    }
  }

  async function load() {
    if (loaded.value) return;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try {
        const { settings } = await api.getMeSettings();
        completed.value = Boolean(settings.onboardingCompleted);
        step.value = clampStep(settings.onboardingStep);
        loaded.value = true;
      } catch {
        // Avoid blocking the application if settings are unavailable.
        loaded.value = true;
      } finally {
        loadPromise = null;
      }
    })();
    return loadPromise;
  }

  function clearAutoTimer() {
    if (autoTimer !== null) {
      window.clearTimeout(autoTimer);
      autoTimer = null;
    }
  }

  function openAt(nextStep: number, nextSource: 'auto' | 'manual') {
    clearAutoTimer();
    step.value = clampStep(nextStep);
    source.value = nextSource;
    open.value = true;
  }

  function maybeAutoStart(routeName: string) {
    if (routeName !== 'spaces') {
      clearAutoTimer();
      return;
    }
    if (!loaded.value || completed.value || open.value || autoTimer !== null) return;
    autoTimer = window.setTimeout(() => {
      autoTimer = null;
      if (loaded.value && !completed.value && !open.value) openAt(step.value, 'auto');
    }, 500);
  }

  async function startManual() {
    completed.value = false;
    step.value = 0;
    openAt(0, 'manual');
    await save({ onboardingCompleted: false, onboardingStep: 0 });
  }

  async function next() {
    if (!open.value) return;
    if (isLastStep.value) {
      await complete();
      return;
    }
    step.value += 1;
    await save({ onboardingStep: step.value });
  }

  async function back() {
    if (!open.value || step.value <= 0) return;
    step.value -= 1;
    await save({ onboardingStep: step.value });
  }

  async function finish() {
    clearAutoTimer();
    open.value = false;
    completed.value = true;
    source.value = null;
    await save({ onboardingCompleted: true, onboardingStep: ONBOARDING_LAST_STEP });
  }

  async function skip() {
    await finish();
  }

  async function complete() {
    await finish();
  }

  function handleEscape() {
    if (open.value) void skip();
  }

  function resetForLogout() {
    clearAutoTimer();
    loaded.value = false;
    open.value = false;
    completed.value = false;
    step.value = 0;
    source.value = null;
    saving.value = false;
    loadPromise = null;
  }

  return {
    loaded,
    open,
    completed,
    step,
    source,
    saving,
    isLastStep,
    load,
    maybeAutoStart,
    startManual,
    next,
    back,
    skip,
    complete,
    handleEscape,
    resetForLogout,
  };
});
