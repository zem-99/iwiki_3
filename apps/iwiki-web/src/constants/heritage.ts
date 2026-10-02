export const ACTIVITY_TYPES = [
  '社会实践活动',
  '文艺演出活动',
  '体育活动',
  '技术竞赛活动',
  '讲座活动',
  '会议活动',
  '休闲娱乐活动',
  '其他活动',
] as const;

export const HOST_DEPTS = [
  '实践部主办',
  '技术部主办',
  '学职部主办',
  '文体部主办',
  '青媒部主办',
  '其他部主办',
] as const;

export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export type HostDept = (typeof HOST_DEPTS)[number];