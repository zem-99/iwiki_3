export const COURSE_SELECTION_LIMIT = 20;
export type SelectionState = { courseId: string | null; selectedIds: string[]; notice: string | null };
export type SelectionEvent =
  | { type: 'course-changed'; courseId: string | null }
  | { type: 'library-changed' }
  | { type: 'filters-changed' }
  | { type: 'resources-reconciled'; eligibleIds: readonly string[] }
  | { type: 'resource-toggled'; id: string; eligibleIds: readonly string[] }
  | { type: 'cleared' };
export function createSelectionState(): SelectionState { return { courseId: null, selectedIds: [], notice: null }; }
export function reduceSelection(state: SelectionState, event: SelectionEvent): SelectionState {
  if (event.type === 'course-changed' || event.type === 'library-changed' || event.type === 'filters-changed' || event.type === 'cleared') {
    const descriptions = { 'course-changed': '课程已切换', 'library-changed': '资料库已切换', 'filters-changed': '筛选已变更', cleared: '选择已清空' };
    return { courseId: event.type === 'course-changed' ? event.courseId : event.type === 'library-changed' ? null : state.courseId,
      selectedIds: [], notice: state.selectedIds.length ? `${descriptions[event.type]}，已清空所选资料。` : null };
  }
  const eligible = new Set(event.eligibleIds);
  const selectedIds = [...new Set(state.selectedIds)].filter(id => eligible.has(id)).slice(0, COURSE_SELECTION_LIMIT);
  const reconciled = selectedIds.length !== state.selectedIds.length;
  if (event.type === 'resources-reconciled') return { ...state, selectedIds, notice: reconciled ? '已移除不可见或不可下载的所选资料。' : state.notice };
  if (!state.courseId || !eligible.has(event.id)) return { ...state, selectedIds, notice: '该资料当前不可下载，未加入选择。' };
  if (selectedIds.includes(event.id)) return { ...state, selectedIds: selectedIds.filter(id => id !== event.id), notice: null };
  if (selectedIds.length >= COURSE_SELECTION_LIMIT) return { ...state, selectedIds, notice: `每批最多选择 ${COURSE_SELECTION_LIMIT} 项资料，已保留之前的选择。` };
  return { ...state, selectedIds: [...selectedIds,event.id], notice: null };
}
