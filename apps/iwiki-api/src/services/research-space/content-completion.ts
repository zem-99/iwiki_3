import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type ActivityImage = { slot: string; caption: string; src: string | null; expectedFile: string | null };
type ActivityTrack = { title: string; description: string; requirements?: string[] };
type ActivityScheduleItem = { date: string; title: string; description: string };
type ActivityTeam = { title: string; description: string };

export type ActivityContent = {
  activityId: string;
  pageId: string;
  externalKey: string;
  title: string;
  englishTitle: string;
  subtitle: string;
  activityType: 'competition' | 'activity' | 'lecture';
  sourceName: string;
  organizer: string;
  summary: string;
  detailUrl: string;
  officialUrl: string | null;
  dataUrl?: string;
  startsAt: string | null;
  endsAt: string | null;
  deadline: string;
  period: string;
  statusLabel: string;
  tags: string[];
  facts: string[];
  audience?: string[];
  data?: string[];
  tracks?: ActivityTrack[];
  teams?: ActivityTeam[];
  schedule?: ActivityScheduleItem[];
  awards?: string[];
  registration?: string[];
  contacts?: string[];
  images?: ActivityImage[];
  pageMarkdown: string;
};

export type SmartBedContent = {
  projectId: string;
  pageId: string;
  title: string;
  summary: string;
  details: string;
  tags: string[];
  roles: Array<{ name: string; count: number }>;
  contents: Array<{ title: string; description: string }>;
  foundations: string[];
  timeline: Array<{ date: string; title: string }>;
  professor: { name: string; email: string };
  pageMarkdown: string;
};

type ContentFile = { smartBed: SmartBedContent; activities: ActivityContent[] };

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const researchDataRoot = process.env.RESEARCH_DATA_DIR?.trim()
  || path.join(repoRoot, 'docs', 'research-space', 'data');
const contentFile = path.join(researchDataRoot, 'c16-content-completion-2026-10-06', 'content.json');
let cached: ContentFile | null = null;

function content(): ContentFile {
  return cached ??= JSON.parse(fs.readFileSync(contentFile, 'utf8')) as ContentFile;
}

export function getActivityContent(externalKey: string | null | undefined): ActivityContent | null {
  if (!externalKey) return null;
  return content().activities.find((item) => item.externalKey === externalKey) ?? null;
}

export function getActivityContentByPage(pageId: string): ActivityContent | null {
  return content().activities.find((item) => item.pageId === pageId) ?? null;
}

export function getSmartBedContent(): SmartBedContent {
  return content().smartBed;
}

export function listContentTimelineNodes() {
  const silver = getActivityContent('wechat-YdwOJqsDNXLL46ZLGjKFkQ');
  const embryo = getActivityContent('c16-virtual-embryo-2026');
  return [
    silver && {
      category: '非科技类',
      competitionName: silver.title,
      previousEventDate: '2026-09-30',
      previousEventText: '报名截止',
      source: 'C16 正式活动内容',
      note: '10月上旬初赛；10月中下旬复赛；11月上旬决赛。',
      organizer: silver.organizer,
      classLevel: '',
      groupKey: silver.externalKey,
      documentUrl: `/space/space-CqdJzB6r/page/${silver.pageId}`,
    },
    embryo && {
      category: '科技类',
      competitionName: 'Virtual Embryo Challenge',
      previousEventDate: '2026-12-02',
      previousEventText: '最终提交',
      source: 'Virtual Embryo Challenge',
      note: '10月20日发布测试数据；12月4日官方评估；12月11日公布获奖。',
      organizer: embryo.organizer,
      classLevel: 'NeurIPS 2026 Competition',
      groupKey: embryo.externalKey,
      documentUrl: `/space/space-CqdJzB6r/page/${embryo.pageId}`,
    },
  ].filter(Boolean);
}
