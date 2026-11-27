import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type WatchSource,
} from "vue";
import { getActivePinia } from "pinia";
import { useAuthStore } from "@/stores/auth";
import { getToken } from "@/services/auth-token";

/** Instance-only data; session changes invalidate both displayed data and pending responses. */
export function useHackathonResource<T>(
  load: () => Promise<T>,
  key: WatchSource<unknown> = () => "",
) {
  const auth = getActivePinia() ? useAuthStore() : undefined;
  const session = computed(
    () => `${auth?.user?.id ?? ""}:${auth?.user?.organizationId ?? ""}`,
  );
  const data = shallowRef<T>();
  const loading = ref(false);
  const error = ref("");
  const status = ref(0);
  let sequence = 0;
  let disposed = false;
  async function reload() {
    const request = ++sequence;
    const token = getToken();
    const identity = session.value;
    data.value = undefined;
    error.value = "";
    status.value = 0;
    loading.value = true;
    try {
      const result = await load();
      if (
        !disposed &&
        request === sequence &&
        token === getToken() &&
        identity === session.value
      )
        data.value = result;
    } catch (cause) {
      if (
        !disposed &&
        request === sequence &&
        token === getToken() &&
        identity === session.value
      ) {
        error.value =
          cause instanceof Error ? cause.message : "加载失败，请稍后重试";
        status.value = Number((cause as { status?: number })?.status ?? 0);
      }
    } finally {
      if (!disposed && request === sequence) loading.value = false;
    }
  }
  watch(
    [key, session],
    () => {
      void reload();
    },
    { immediate: true, flush: "sync" },
  );
  onScopeDispose(() => {
    disposed = true;
    sequence++;
  });
  return { data, loading, error, status, reload, session };
}
