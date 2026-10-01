import { computed, ref } from 'vue';
import { api } from '@/services/api';
import type { AuditActionOption, AuditLog, AuditUserOption } from '@/types/audit';

const PAGE_SIZE = 20;

/** datetime-local（本地时间，无时区）→ ISO，避免服务端按 UTC 解释导致时间偏移 */
function toIso(value: string): string | undefined {
  return value ? new Date(value).toISOString() : undefined;
}

/** 操作审计日志：筛选、分页与展示格式化 */
export function useAuditLogs() {
  const logs = ref<AuditLog[]>([]);
  const total = ref(0);
  const page = ref(1);
  const pageSize = ref(PAGE_SIZE);
  const loading = ref(false);
  const error = ref<string | null>(null);
  const actionOptions = ref<AuditActionOption[]>([]);
  const userOptions = ref<AuditUserOption[]>([]);

  // 筛选条件
  const filterUserId = ref('');
  const filterAction = ref('');
  const query = ref('');
  const filterFrom = ref('');
  const filterTo = ref('');

  const hasFilters = computed(() =>
    Boolean(filterUserId.value || filterAction.value || query.value.trim() || filterFrom.value || filterTo.value)
  );

  async function load(targetPage = 1) {
    loading.value = true;
    error.value = null;
    try {
      const data = await api.getAuditLogs({
        userId: filterUserId.value || undefined,
        action: filterAction.value || undefined,
        q: query.value.trim() || undefined,
        from: toIso(filterFrom.value),
        to: toIso(filterTo.value),
        page: targetPage,
        pageSize: PAGE_SIZE,
      });
      logs.value = data.logs;
      total.value = data.total;
      page.value = data.page;
      pageSize.value = data.pageSize;
      actionOptions.value = data.actions ?? [];
      userOptions.value = data.users ?? [];
    } catch (e) {
      error.value = e instanceof Error ? e.message : '加载审计日志失败';
      logs.value = [];
      total.value = 0;
    } finally {
      loading.value = false;
    }
  }

  function resetFilters() {
    filterUserId.value = '';
    filterAction.value = '';
    query.value = '';
    filterFrom.value = '';
    filterTo.value = '';
    void load(1);
  }

  /** ISO → 本地「YYYY-MM-DD HH:mm:ss」，日志阅读以本地时间为准 */
  function formatTime(iso: string) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
      d.getMinutes()
    )}:${pad(d.getSeconds())}`;
  }

  /** 结果列：2xx 成功、401/403 无权限、其余失败 */
  function statusLabel(status: number) {
    if (status >= 200 && status < 300) return '成功';
    if (status === 401) return '未登录';
    if (status === 403) return '无权限';
    if (status >= 500) return '服务异常';
    return '失败';
  }

  function statusTone(status: number) {
    if (status >= 200 && status < 300) return 'ok';
    if (status === 401 || status === 403) return 'warn';
    return 'bad';
  }

  return {
    logs,
    total,
    page,
    pageSize,
    loading,
    error,
    actionOptions,
    userOptions,
    filterUserId,
    filterAction,
    query,
    filterFrom,
    filterTo,
    hasFilters,
    load,
    resetFilters,
    formatTime,
    statusLabel,
    statusTone,
  };
}
