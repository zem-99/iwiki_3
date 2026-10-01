export interface TreeContextMenuItem {
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  /** 在该项之前画一条分隔线（菜单分组，模仿系统右键菜单） */
  dividerBefore?: boolean;
}

export interface TreeContextTarget {
  kind: 'root' | 'space' | 'page';
  /** kind=root 时表示「当前所在空间」：右键空白处即在此空间内新建 */
  spaceId?: string;
  pageId?: string;
  isPersonal?: boolean;
  label?: string;
}
