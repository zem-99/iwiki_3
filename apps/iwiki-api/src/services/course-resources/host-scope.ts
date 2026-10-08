import type { AccessContext } from '../permission.js';
import type { ManagedPageSnapshot } from './managed-page-policy.js';

/**
 * 一次读查询内可复用的平台侧句柄。
 *
 * 逐条鉴权会为每份资料重建访问上下文（8 次全局查询）与受管文档快照（5～6 次读库），
 * 让课程列表 / 资料广场退化成 O(资料数 × 常数) 次读库 —— 基准里 40 门课 480 份资料时
 * 广场单次要 786 ms。查询服务在入口构建一次并沿调用链传下去，判定语义不变。
 *
 * 仅类型模块：只有 `import type`，不引入任何运行时依赖，因此 contracts 仍可安全引用。
 */
export type CourseHostScope = {
  access?: AccessContext;
  managedPages?: ManagedPageSnapshot;
  /** 已确认存在的操作账号：批量路径里同一账号只查一次 users。 */
  knownActors?: Set<string>;
};
