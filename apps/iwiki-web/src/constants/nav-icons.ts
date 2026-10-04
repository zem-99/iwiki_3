/**
 * 一级导航图标（桌面端 AppRail 与移动端 MobileTabBar 共用同一套几何）。
 *
 * 统一约定，避免多个图标并排时「粗细不一、宽窄不齐」：
 * - 24×24 视觉网格，实际渲染 20~22px；
 * - 描边 {@link NAV_ICON_STROKE_WIDTH}（20px 下等效 1.5px），圆角线帽 + 圆角连接；
 * - 各图标的视觉外延统一收敛在 3 → 21 之间，重心居中于 x = 12。
 */
export interface NavIcon {
  paths: string[];
  circles?: { cx: number; cy: number; r: number }[];
}

/** 侧栏与底部标签栏共用的描边宽度 */
export const NAV_ICON_STROKE_WIDTH = 1.8;

/** 知识库：屋顶两侧外挑（比墙体宽），墙体底部圆角收口，门洞居中且顶部圆角 */
export const NAV_ICON_SPACES: NavIcon = {
  paths: [
    'M3.4 9.9 12 3.2l8.6 6.7',
    'M5.3 8.5v10.9a1.9 1.9 0 0 0 1.9 1.9h9.6a1.9 1.9 0 0 0 1.9-1.9V8.5',
    'M9.7 21.3v-5.2a1.4 1.4 0 0 1 1.4-1.4h1.8a1.4 1.4 0 0 1 1.4 1.4v5.2',
  ],
};

/** 我的文档：折角收紧成圆角，并补两条内容线，小尺寸下也能一眼区分「文档」与「空格子」 */
export const NAV_ICON_DOCUMENTS: NavIcon = {
  paths: [
    'M13.6 3.2H7.4A2.4 2.4 0 0 0 5 5.6v12.8a2.4 2.4 0 0 0 2.4 2.4h9.2a2.4 2.4 0 0 0 2.4-2.4V8.6z',
    'M13.6 3.2v4.2a1.2 1.2 0 0 0 1.2 1.2h4.2',
    'M9 13.4h6',
    'M9 17h4',
  ],
};

/** 用户组：前排完整人形 + 后排半身；整体宽度收敛到 2.8 → 20.9，重心回到中轴 */
export const NAV_ICON_TEAMS: NavIcon = {
  paths: [
    'M9.2 4.2a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z',
    'M2.8 20.6v-1.1a4.3 4.3 0 0 1 4.3-4.3h4.2a4.3 4.3 0 0 1 4.3 4.3v1.1',
    'M15.7 4.3a3.3 3.3 0 0 1 0 6.6',
    'M17.9 15.2a4.3 4.3 0 0 1 3 4.2v1.2',
  ],
};

/** 平台设置：6 齿、宽齿窄槽，替换原先 30 多段曲线的 8 齿路径，小尺寸下不再糊成一团 */
export const NAV_ICON_SETTINGS: NavIcon = {
  paths: [
    'M10.37 6.33L10.09 3.72L13.91 3.72L13.63 6.33L16.1 7.76L18.22 6.2L20.13 9.51L17.72 10.57L17.72 13.43L20.13 14.49L18.22 17.8L16.1 16.24L13.63 17.67L13.91 20.28L10.09 20.28L10.37 17.67L7.9 16.24L5.78 17.8L3.87 14.49L6.28 13.43L6.28 10.57L3.87 9.51L5.78 6.2L7.9 7.76Z',
  ],
  circles: [{ cx: 12, cy: 12, r: 2.8 }],
};

/** 我的（移动端个人中心） */
export const NAV_ICON_PROFILE: NavIcon = {
  paths: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'],
};

/** 文档收集：抽屉柜——两层抽屉 + 把手，表意「收上来」而不限于作业 */
export const NAV_ICON_ASSIGNMENTS: NavIcon = {
  paths: [
    'M4.6 3.6h14.8a1.4 1.4 0 0 1 1.4 1.4v14a1.4 1.4 0 0 1-1.4 1.4H4.6a1.4 1.4 0 0 1-1.4-1.4V5a1.4 1.4 0 0 1 1.4-1.4z',
    'M3.2 12h17.6',
    'M9.8 7.2h4.4',
    'M9.8 16.8h4.4',
  ],
};

/** 科研空间与四个模块导航图标，沿用站内 24×24 描边几何规范。 */
export const NAV_ICON_RESEARCH: NavIcon = {
  paths: ['M12 3.5 20 7.7v8.6L12 20.5 4 16.3V7.7z', 'M4.3 7.9 12 12l7.7-4.1', 'M12 12v8.2'],
};
export const NAV_ICON_RESEARCH_PROFESSORS: NavIcon = {
  paths: ['M12 4.1a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z', 'M5.2 20v-1.1a6.8 6.8 0 0 1 13.6 0V20'],
};
export const NAV_ICON_RESEARCH_DIRECTIONS: NavIcon = {
  paths: ['M5 4.5h14v15H5z', 'M8 8h8', 'M8 12h5', 'M8 16h3'],
};
export const NAV_ICON_RESEARCH_MEETINGS: NavIcon = {
  paths: ['M4 6.5h16v13H4z', 'M8 4v5', 'M16 4v5', 'M4.5 10h15'],
};
export const NAV_ICON_RESEARCH_PROJECTS: NavIcon = {
  paths: ['M4 7h16v13H4z', 'M9 7V4h6v3', 'M4 12h16', 'M10 12v2h4v-2'],
};
