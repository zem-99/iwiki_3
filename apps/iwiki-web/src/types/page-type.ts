import type { PageType } from '@/stores/wiki';

export const PAGE_TYPE_OPTIONS: {
  type: PageType;
  label: string;
  description: string;
  icon: string;
}[] = [
  {
    type: 'universal',
    label: '万能文档',
    description: '富内容混排：文本 + PPT / PDF / 流程图 / HTML / 附件',
    icon: '▦',
  },
  { type: 'doc', label: '富文档', description: '所见即所得排版，适合规范、方案与长文', icon: '▤' },
  { type: 'md', label: 'Markdown', description: '源码与预览并排，适合技术文档', icon: '#_' },
  { type: 'diagram', label: '流程图', description: '拖拽画流程与结构图，可导出 SVG / PNG', icon: '◇' },
  { type: 'table', label: '表格', description: '多工作表电子表格，支持筛选与排序', icon: '▦' },
  { type: 'slides', label: 'PPT', description: '16:9 分页演示稿，带演讲备注', icon: '▣' },
  { type: 'canvas', label: '图文画布', description: '自由布局图片与文字', icon: '✦' },
  { type: 'resume', label: '简历', description: '结构化履历，一键导出 A4 PDF', icon: '▥' },
];
