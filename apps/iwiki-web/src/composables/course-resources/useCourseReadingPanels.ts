import { computed, ref, type Ref } from 'vue';

/** Course reading uses local defaults; host document preferences are not changed. */
export function useCourseReadingPanels(isCourse: Readonly<Ref<boolean>>, hostOutline: Ref<boolean>, hostComments: Ref<boolean>) {
  const courseOutline = ref(true), courseComments = ref(true);
  const outline = computed({
    get: () => isCourse.value ? courseOutline.value : hostOutline.value,
    set: value => { if (isCourse.value) courseOutline.value = value; else hostOutline.value = value; },
  });
  const comments = computed({
    get: () => isCourse.value ? courseComments.value : hostComments.value,
    set: value => { if (isCourse.value) courseComments.value = value; else hostComments.value = value; },
  });
  return { outline, comments };
}
