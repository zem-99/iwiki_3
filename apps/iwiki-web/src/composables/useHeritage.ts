import { reactive } from 'vue';

export const ACTIVITY_TYPES = [
  '社会实践活动',
  '文艺演出活动',
  '体育活动',
  '技术竞赛活动',
  '讲座活动',
  '会议活动',
  '休闲娱乐活动',
  '其他活动'
];

export const DEPARTMENTS = [
  '实践部主办',
  '技术部主办',
  '学职部主办',
  '文体部主办',
  '青媒部主办',
  '其他部主办'
];

export interface HeritageState {
  expanded: {
    plans: boolean;
    methods: boolean;
    media: boolean;
  };
}

export function useHeritageSidebar() {
  const state = reactive<HeritageState>({
    expanded: { plans: true, methods: true, media: true }
  });

  const toggle = (key: keyof HeritageState['expanded']) => {
    state.expanded[key] = !state.expanded[key];
  };

  return { state, toggle, ACTIVITY_TYPES, DEPARTMENTS };
}